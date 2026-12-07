jest.mock('../../models/User', () => ({
  findOne: jest.fn(),
  updateOne: jest.fn(),
  findOneAndUpdate: jest.fn(),
}));
jest.mock('bcrypt', () => ({ hash: jest.fn() }));
jest.mock('../../utils/mailer', () => ({ sendMail: jest.fn() }));

const bcrypt = require('bcrypt');
const User = require('../../models/User');
const { sendMail } = require('../../utils/mailer');
const controller = require('../../controllers/passwordResetController');
const { mockQuery, mockRequest, mockResponse, ID_A } = require('../helpers/mocks');

const TOKEN = 'a'.repeat(64);
const reader = { _id: ID_A, email: 'lector@test.dev', name: 'Azalea' };

beforeEach(() => {
  jest.clearAllMocks();
  User.updateOne.mockResolvedValue({ modifiedCount: 1 });
  sendMail.mockResolvedValue('console');
  bcrypt.hash.mockResolvedValue('new-hash');
});

describe('requestPasswordReset', () => {
  it('stores only the hash of a fresh token and emails the link to the account', async () => {
    User.findOne.mockReturnValue(mockQuery(reader));
    const res = mockResponse();
    await controller.requestPasswordReset(
      mockRequest({ body: { email: ' Lector@Test.dev ' } }),
      res
    );

    expect(User.findOne).toHaveBeenCalledWith({ email: 'lector@test.dev' });
    expect(res.status).toHaveBeenCalledWith(202);
    expect(res.json).toHaveBeenCalledWith({ message: controller.GENERIC_MESSAGE });

    const [filter, update] = User.updateOne.mock.calls[0];
    expect(filter).toEqual({ _id: ID_A });
    const { password_reset_token_hash, password_reset_expires_at } = update.$set;
    const ttl = password_reset_expires_at.getTime() - Date.now();
    expect(ttl).toBeGreaterThan(29 * 60 * 1000);
    expect(ttl).toBeLessThanOrEqual(30 * 60 * 1000);

    const email = sendMail.mock.calls[0][0];
    expect(email.to).toBe('lector@test.dev');
    expect(email.subject).toMatch(/Restablece/);
    const token = /token=([a-f0-9]{64})/.exec(email.text)[1];
    expect(email.text).toContain(`http://localhost:5173/restablecer-contrasena?token=${token}`);
    expect(controller.hashToken(token)).toBe(password_reset_token_hash);
    expect(email.text).not.toContain(password_reset_token_hash);
    expect(email.html).toContain('Hola, Azalea:');
  });

  it('answers the same for an unknown email and sends nothing', async () => {
    User.findOne.mockReturnValue(mockQuery(null));
    const res = mockResponse();
    await controller.requestPasswordReset(mockRequest({ body: { email: 'nadie@test.dev' } }), res);
    expect(res.status).toHaveBeenCalledWith(202);
    expect(res.json).toHaveBeenCalledWith({ message: controller.GENERIC_MESSAGE });
    expect(User.updateOne).not.toHaveBeenCalled();
    expect(sendMail).not.toHaveBeenCalled();
  });

  it('does not email a new link within a minute of the previous one', async () => {
    User.findOne.mockReturnValue(
      mockQuery({ ...reader, password_reset_requested_at: new Date(Date.now() - 10 * 1000) })
    );
    const res = mockResponse();
    await controller.requestPasswordReset(mockRequest({ body: { email: reader.email } }), res);
    expect(res.status).toHaveBeenCalledWith(202);
    expect(User.updateOne).not.toHaveBeenCalled();
    expect(sendMail).not.toHaveBeenCalled();
  });

  it('sends again once the cooldown has passed', async () => {
    User.findOne.mockReturnValue(
      mockQuery({ ...reader, password_reset_requested_at: new Date(Date.now() - 61 * 1000) })
    );
    await controller.requestPasswordReset(
      mockRequest({ body: { email: reader.email } }),
      mockResponse()
    );
    expect(sendMail).toHaveBeenCalledTimes(1);
  });

  it('still answers 202 when the email provider fails', async () => {
    const spy = jest.spyOn(console, 'error').mockImplementation(() => {});
    User.findOne.mockReturnValue(mockQuery(reader));
    sendMail.mockRejectedValue(new Error('SMTP down'));
    const res = mockResponse();
    await controller.requestPasswordReset(mockRequest({ body: { email: reader.email } }), res);
    expect(res.status).toHaveBeenCalledWith(202);
    expect(spy).toHaveBeenCalledWith('Password reset email failed:', 'SMTP down');
    spy.mockRestore();
  });

  it.each([{}, { email: 'no-es-correo' }, { email: { $ne: '' } }])(
    'rejects %p with 400',
    async (body) => {
      await expect(
        controller.requestPasswordReset(mockRequest({ body }), mockResponse())
      ).rejects.toMatchObject({ status: 400 });
      expect(User.findOne).not.toHaveBeenCalled();
    }
  );
});

describe('resetPassword', () => {
  it('sets the new password and burns the token in one atomic update', async () => {
    User.findOneAndUpdate.mockReturnValue(mockQuery({ _id: ID_A }));
    const res = mockResponse();
    await controller.resetPassword(
      mockRequest({ body: { token: TOKEN, new_password: 'nueva-clave-123' } }),
      res
    );

    expect(bcrypt.hash).toHaveBeenCalledWith('nueva-clave-123', expect.any(Number));
    const [filter, update] = User.findOneAndUpdate.mock.calls[0];
    expect(filter.password_reset_token_hash).toBe(controller.hashToken(TOKEN));
    expect(filter.password_reset_expires_at.$gt).toBeInstanceOf(Date);
    expect(update.$set).toEqual({ password_hash: 'new-hash', must_change_password: false });
    expect(update.$unset).toEqual(controller.RESET_FIELDS);
    expect(res.json).toHaveBeenCalledWith({ message: 'Password updated' });
  });

  it('rejects a used, expired or unknown token with 400', async () => {
    User.findOneAndUpdate.mockReturnValue(mockQuery(null));
    await expect(
      controller.resetPassword(
        mockRequest({ body: { token: TOKEN, new_password: 'nueva-clave-123' } }),
        mockResponse()
      )
    ).rejects.toMatchObject({ status: 400, message: 'Invalid or expired reset link' });
  });

  it.each([
    [{ new_password: 'nueva-clave-123' }, 'Invalid or expired reset link'],
    [{ token: 'abc', new_password: 'nueva-clave-123' }, 'Invalid or expired reset link'],
    [{ token: { $ne: '' }, new_password: 'nueva-clave-123' }, 'Invalid or expired reset link'],
    [{ token: TOKEN, new_password: 'corta' }, 'Password must have at least 8 characters'],
    [{ token: TOKEN, new_password: 'x'.repeat(201) }, 'Password must have at least 8 characters'],
  ])('rejects %p with 400', async (body, message) => {
    await expect(
      controller.resetPassword(mockRequest({ body }), mockResponse())
    ).rejects.toMatchObject({ status: 400, message });
    expect(User.findOneAndUpdate).not.toHaveBeenCalled();
  });
});

describe('buildResetEmail', () => {
  it('escapes the name in the HTML body and greets without a name', () => {
    const withName = controller.buildResetEmail(
      { email: 'a@b.c', name: '<b>Eva</b>' },
      'https://x.dev/r?token=1'
    );
    expect(withName.html).toContain('&lt;b&gt;Eva&lt;/b&gt;');
    const noName = controller.buildResetEmail({ email: 'a@b.c' }, 'https://x.dev/r?token=1');
    expect(noName.text.startsWith('Hola:')).toBe(true);
  });
});
