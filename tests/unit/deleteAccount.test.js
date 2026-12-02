// DELETE /api/auth/me: a reader deletes their own account and everything tied to it.
jest.mock('../../models/User', () => ({
  findById: jest.fn(),
  deleteOne: jest.fn(),
}));
jest.mock('../../models/Reservation', () => ({ deleteMany: jest.fn() }));
jest.mock('../../models/Alert', () => ({ deleteMany: jest.fn() }));
jest.mock('../../models/Device', () => ({ deleteMany: jest.fn() }));
jest.mock('../../controllers/reservationController', () => ({ cancelActiveForUser: jest.fn() }));
jest.mock('bcrypt', () => ({ compare: jest.fn(), hash: jest.fn() }));

const bcrypt = require('bcrypt');
const User = require('../../models/User');
const Reservation = require('../../models/Reservation');
const Alert = require('../../models/Alert');
const Device = require('../../models/Device');
const { cancelActiveForUser } = require('../../controllers/reservationController');
const { deleteMe } = require('../../controllers/authController');
const { mockQuery, mockRequest, mockResponse, ID_A } = require('../helpers/mocks');

const READER = { _id: ID_A, email: 'reader@test.dev', role: 'reader' };

beforeEach(() => {
  jest.clearAllMocks();
  User.findById.mockReturnValue(mockQuery({ ...READER, password_hash: 'hash' }));
  bcrypt.compare.mockResolvedValue(true);
});

describe('deleteMe', () => {
  it('cancels active reservations, deletes the reader data and clears the cookie', async () => {
    const res = mockResponse();
    await deleteMe(mockRequest({ user: READER, body: { password: 'secret123' } }), res);

    expect(cancelActiveForUser).toHaveBeenCalledWith(ID_A);
    for (const model of [Reservation, Alert, Device]) {
      expect(model.deleteMany).toHaveBeenCalledWith({ user_id: ID_A });
    }
    expect(User.deleteOne).toHaveBeenCalledWith({ _id: ID_A });
    expect(res.clearCookie).toHaveBeenCalledWith('token', expect.objectContaining({ path: '/' }));
    expect(res.status).toHaveBeenCalledWith(204);
  });

  it('cancels reservations before deleting them', async () => {
    const order = [];
    cancelActiveForUser.mockImplementation(async () => order.push('cancel'));
    Reservation.deleteMany.mockImplementation(async () => order.push('delete'));
    await deleteMe(mockRequest({ user: READER, body: { password: 'secret123' } }), mockResponse());
    expect(order).toEqual(['cancel', 'delete']);
  });

  it('rejects a wrong password without deleting anything', async () => {
    bcrypt.compare.mockResolvedValue(false);
    await expect(
      deleteMe(mockRequest({ user: READER, body: { password: 'wrong' } }), mockResponse())
    ).rejects.toMatchObject({ status: 400, message: 'Password is incorrect' });
    expect(User.deleteOne).not.toHaveBeenCalled();
    expect(cancelActiveForUser).not.toHaveBeenCalled();
  });

  it.each([undefined, '', 42, 'x'.repeat(201)])('requires a password (%p)', async (password) => {
    await expect(
      deleteMe(mockRequest({ user: READER, body: { password } }), mockResponse())
    ).rejects.toMatchObject({ status: 400, message: 'Password is required' });
  });

  it.each(['admin', 'store_owner'])('refuses to delete a %s account', async (role) => {
    await expect(
      deleteMe(mockRequest({ user: { ...READER, role }, body: { password: 'x' } }), mockResponse())
    ).rejects.toMatchObject({ status: 403 });
    expect(User.findById).not.toHaveBeenCalled();
  });

  it('answers 401 when the account no longer exists', async () => {
    User.findById.mockReturnValue(mockQuery(null));
    await expect(
      deleteMe(mockRequest({ user: READER, body: { password: 'secret123' } }), mockResponse())
    ).rejects.toMatchObject({ status: 401 });
  });
});
