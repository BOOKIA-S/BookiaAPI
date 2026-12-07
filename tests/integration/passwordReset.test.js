// Integration tests for "olvidé mi contraseña" through the full Express chain (own file, so
// the rate limiter starts empty).
jest.mock('../../models/User', () => ({
  findOne: jest.fn(),
  updateOne: jest.fn(),
  findOneAndUpdate: jest.fn(),
}));

const request = require('supertest');
const app = require('../../app');
const User = require('../../models/User');
const { hashToken } = require('../../controllers/passwordResetController');
const { mockQuery, ID_A } = require('../helpers/mocks');

const GENERIC = { message: 'If the email is registered, a link to reset the password was sent' };

let log;
beforeEach(() => {
  jest.clearAllMocks();
  log = jest.spyOn(console, 'log').mockImplementation(() => {});
  User.updateOne.mockResolvedValue({ modifiedCount: 1 });
});
afterEach(() => log.mockRestore());

describe('password reset flow', () => {
  it('emails a link whose token resets the password once', async () => {
    User.findOne.mockReturnValue(mockQuery({ _id: ID_A, email: 'lector@test.dev', name: 'Eva' }));
    const asked = await request(app)
      .post('/api/auth/forgot-password')
      .send({ email: 'lector@test.dev' });
    expect(asked.status).toBe(202);
    expect(asked.body).toEqual(GENERIC);

    // Without email configured, development prints the message with the link.
    const printed = log.mock.calls.map((call) => call[0]).join('\n');
    const token = /restablecer-contrasena\?token=([a-f0-9]{64})/.exec(printed)[1];
    expect(User.updateOne.mock.calls[0][1].$set.password_reset_token_hash).toBe(hashToken(token));

    User.findOneAndUpdate.mockReturnValueOnce(mockQuery({ _id: ID_A }));
    const reset = await request(app)
      .post('/api/auth/reset-password')
      .send({ token, new_password: 'nueva-segura-1' });
    expect(reset.status).toBe(200);
    expect(reset.body).toEqual({ message: 'Password updated' });

    User.findOneAndUpdate.mockReturnValueOnce(mockQuery(null));
    const again = await request(app)
      .post('/api/auth/reset-password')
      .send({ token, new_password: 'otra-segura-2' });
    expect(again.status).toBe(400);
    expect(again.body.message).toBe('Invalid or expired reset link');
  });

  it('answers an unknown email exactly like a known one', async () => {
    User.findOne.mockReturnValue(mockQuery(null));
    const res = await request(app)
      .post('/api/auth/forgot-password')
      .send({ email: 'nadie@test.dev' });
    expect(res.status).toBe(202);
    expect(res.body).toEqual(GENERIC);
    expect(log).not.toHaveBeenCalled();
  });

  it('limits reset link requests to 5 per 15 minutes per IP', async () => {
    User.findOne.mockReturnValue(mockQuery(null));
    // Two requests were already spent by the tests above.
    const statuses = [];
    for (let i = 0; i < 4; i += 1) {
      const res = await request(app).post('/api/auth/forgot-password').send({ email: 'x@y.z' });
      statuses.push(res.status);
    }
    expect(statuses).toEqual([202, 202, 202, 429]);
  });
});
