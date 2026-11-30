jest.mock('../../models/Device', () => ({ find: jest.fn(), deleteMany: jest.fn() }));
jest.mock('../../models/Alert', () => ({ find: jest.fn(), deleteMany: jest.fn() }));
jest.mock('../../models/Book', () => ({ findById: jest.fn() }));
jest.mock('../../models/Store', () => ({ findById: jest.fn() }));
jest.mock('firebase-admin/app', () => ({
  initializeApp: jest.fn(() => ({ name: 'bookia-push' })),
  cert: jest.fn((account) => account),
}));
jest.mock('firebase-admin/messaging', () => ({ getMessaging: jest.fn(() => ({ fake: true })) }));

const Device = require('../../models/Device');
const Alert = require('../../models/Alert');
const Book = require('../../models/Book');
const Store = require('../../models/Store');
const firebaseApp = require('firebase-admin/app');
const push = require('../../utils/push');
const { mockQuery, ID_A, ID_B, ID_C } = require('../helpers/mocks');

const client = { sendEachForMulticast: jest.fn() };
const ok = (n) => ({ successCount: n, responses: Array.from({ length: n }, () => ({})) });

beforeEach(() => {
  jest.clearAllMocks();
  push.setMessaging(client);
  Book.findById.mockReturnValue(mockQuery({ title: 'Rayuela' }));
  Store.findById.mockReturnValue(mockQuery({ name: 'Librería Centro' }));
});
afterAll(() => push.setMessaging(undefined));

describe('readServiceAccount', () => {
  const account = { project_id: 'bookia', client_email: 'x@y.z' };

  it('reads raw JSON and base64 JSON', () => {
    expect(push.readServiceAccount(JSON.stringify(account))).toEqual(account);
    const encoded = Buffer.from(JSON.stringify(account)).toString('base64');
    expect(push.readServiceAccount(encoded)).toEqual(account);
  });

  it('returns null when missing or invalid', () => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    expect(push.readServiceAccount('')).toBeNull();
    expect(push.readServiceAccount('{not json')).toBeNull();
    console.error.mockRestore();
  });
});

describe('getMessaging', () => {
  const saved = process.env.FIREBASE_SERVICE_ACCOUNT;
  afterEach(() => {
    process.env.FIREBASE_SERVICE_ACCOUNT = saved ?? '';
    push.setMessaging(client);
  });

  it('is disabled without credentials', () => {
    process.env.FIREBASE_SERVICE_ACCOUNT = '';
    push.setMessaging(undefined);
    expect(push.getMessaging()).toBeNull();
  });

  it('initializes Firebase once from the environment', () => {
    process.env.FIREBASE_SERVICE_ACCOUNT = JSON.stringify({ project_id: 'bookia' });
    push.setMessaging(undefined);
    expect(push.getMessaging()).toEqual({ fake: true });
    push.getMessaging();
    expect(firebaseApp.initializeApp).toHaveBeenCalledTimes(1);
  });
});

describe('notifyUsers', () => {
  it('sends to every device of the users and removes dead tokens', async () => {
    Device.find.mockReturnValue(mockQuery([{ token: 'a' }, { token: 'b' }]));
    client.sendEachForMulticast.mockResolvedValue({
      successCount: 1,
      responses: [{}, { error: { code: 'messaging/registration-token-not-registered' } }],
    });
    const sent = await push.notifyUsers([ID_A], { title: 'T', body: 'B', data: { x: '1' } });
    expect(sent).toBe(1);
    expect(client.sendEachForMulticast).toHaveBeenCalledWith(
      expect.objectContaining({ tokens: ['a', 'b'], notification: { title: 'T', body: 'B' } })
    );
    expect(Device.deleteMany).toHaveBeenCalledWith({ token: { $in: ['b'] } });
  });

  it('does nothing when push is disabled or there are no users', async () => {
    expect(await push.notifyUsers([], { title: 'T', body: 'B' })).toBe(0);
    push.setMessaging(null);
    expect(await push.notifyUsers([ID_A], { title: 'T', body: 'B' })).toBe(0);
    expect(Device.find).not.toHaveBeenCalled();
  });
});

describe('notifyReservation', () => {
  it('tells the reader that the store confirmed the reservation', async () => {
    Device.find.mockReturnValue(mockQuery([{ token: 'a' }]));
    client.sendEachForMulticast.mockResolvedValue(ok(1));
    const sent = await push.notifyReservation({
      _id: ID_C,
      user_id: ID_A,
      book_id: ID_B,
      store_id: ID_B,
      status: 'confirmada',
    });
    expect(sent).toBe(1);
    const message = client.sendEachForMulticast.mock.calls[0][0];
    expect(message.notification.body).toBe(
      'Rayuela te espera en Librería Centro. Pasa a recogerlo.'
    );
    expect(message.data).toEqual({
      type: 'reservation',
      reservation_id: ID_C,
      status: 'confirmada',
    });
  });

  it.each(['entregada', 'cancelada', 'vencida'])('has a message for %s', async (status) => {
    Device.find.mockReturnValue(mockQuery([{ token: 'a' }]));
    client.sendEachForMulticast.mockResolvedValue(ok(1));
    Book.findById.mockReturnValue(mockQuery(null));
    Store.findById.mockReturnValue(mockQuery(null));
    await push.notifyReservation({ _id: ID_C, user_id: ID_A, book_id: ID_B, status });
    expect(client.sendEachForMulticast.mock.calls[0][0].notification.body).toContain('tu libro');
  });

  it('ignores statuses without a message and never throws', async () => {
    expect(await push.notifyReservation({ status: 'pendiente' })).toBe(0);
    jest.spyOn(console, 'error').mockImplementation(() => {});
    Device.find.mockImplementation(() => {
      throw new Error('db down');
    });
    const sent = await push.notifyReservation({ _id: ID_C, user_id: ID_A, status: 'vencida' });
    expect(sent).toBe(0);
    expect(console.error).toHaveBeenCalled();
    console.error.mockRestore();
  });
});

describe('notifyRestock', () => {
  it('notifies the readers waiting for the book and removes their alerts', async () => {
    Alert.find.mockReturnValue(mockQuery([{ _id: ID_C, user_id: ID_A }]));
    Device.find.mockReturnValue(mockQuery([{ token: 'a' }]));
    client.sendEachForMulticast.mockResolvedValue(ok(1));
    const sent = await push.notifyRestock(ID_B, ID_B);
    expect(sent).toBe(1);
    const message = client.sendEachForMulticast.mock.calls[0][0];
    expect(message.notification.title).toBe('¡Ya llegó!');
    expect(message.data).toEqual({ type: 'alert', book_id: ID_B });
    expect(Alert.deleteMany).toHaveBeenCalledWith({ _id: { $in: [ID_C] } });
  });

  it('does nothing without alerts, book or push', async () => {
    Alert.find.mockReturnValue(mockQuery([]));
    expect(await push.notifyRestock(ID_B)).toBe(0);
    expect(await push.notifyRestock(undefined)).toBe(0);
    push.setMessaging(null);
    expect(await push.notifyRestock(ID_B)).toBe(0);
    expect(Alert.deleteMany).not.toHaveBeenCalled();
  });
});
