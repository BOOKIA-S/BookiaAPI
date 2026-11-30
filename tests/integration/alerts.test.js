// Integration tests for /api/alerts: auth, roles and routing, with Mongoose models mocked.
jest.mock('../../models/User', () => ({ findById: jest.fn() }));
jest.mock('../../models/Alert', () => ({
  find: jest.fn(),
  findOne: jest.fn(),
  countDocuments: jest.fn(),
  create: jest.fn(),
  deleteOne: jest.fn(),
}));
jest.mock('../../models/Book', () => ({ exists: jest.fn() }));

const request = require('supertest');
const jwt = require('jsonwebtoken');
const app = require('../../app');
const User = require('../../models/User');
const Alert = require('../../models/Alert');
const Book = require('../../models/Book');
const { mockQuery, ID_A, ID_B, ID_C } = require('../helpers/mocks');

const READER = { _id: ID_B, email: 'reader@test.dev', role: 'reader' };
const OWNER = { _id: ID_C, email: 'owner@test.dev', role: 'store_owner', store_id: ID_A };
const bearer = (sub) => `Bearer ${jwt.sign({ sub }, process.env.JWT_SECRET)}`;

beforeEach(() => {
  jest.clearAllMocks();
  User.findById.mockReturnValue(mockQuery(READER));
});

describe('/api/alerts', () => {
  it('requires a session', async () => {
    const res = await request(app).get('/api/alerts');
    expect(res.status).toBe(401);
  });

  it('lists the reader alerts', async () => {
    Alert.find.mockReturnValue(mockQuery([]));
    const res = await request(app).get('/api/alerts').set('Authorization', bearer(ID_B));
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ items: [] });
  });

  it('creates an alert (201)', async () => {
    Book.exists.mockResolvedValue(true);
    Alert.findOne.mockReturnValue(mockQuery(null));
    Alert.countDocuments.mockResolvedValue(0);
    Alert.create.mockResolvedValue({ toObject: () => ({ _id: ID_C, book_id: ID_A }) });
    const res = await request(app)
      .post('/api/alerts')
      .set('Authorization', bearer(ID_B))
      .send({ book_id: ID_A });
    expect(res.status).toBe(201);
    expect(res.body.alert.book_id).toBe(ID_A);
  });

  it('deletes an alert (204) and validates the id', async () => {
    Alert.deleteOne.mockResolvedValue({});
    const ok = await request(app).delete(`/api/alerts/${ID_A}`).set('Authorization', bearer(ID_B));
    expect(ok.status).toBe(204);
    const bad = await request(app).delete('/api/alerts/nope').set('Authorization', bearer(ID_B));
    expect(bad.status).toBe(400);
  });

  it('forbids store owners from creating alerts', async () => {
    User.findById.mockReturnValue(mockQuery(OWNER));
    const res = await request(app)
      .post('/api/alerts')
      .set('Authorization', bearer(ID_C))
      .send({ book_id: ID_A });
    expect(res.status).toBe(403);
  });

  it('lets store owners count the readers waiting for a book, but not readers', async () => {
    Alert.countDocuments.mockResolvedValue(2);
    User.findById.mockReturnValue(mockQuery(OWNER));
    const owner = await request(app)
      .get(`/api/alerts/count?book_id=${ID_A}`)
      .set('Authorization', bearer(ID_C));
    expect(owner.status).toBe(200);
    expect(owner.body).toEqual({ book_id: ID_A, count: 2 });

    User.findById.mockReturnValue(mockQuery(READER));
    const reader = await request(app)
      .get(`/api/alerts/count?book_id=${ID_A}`)
      .set('Authorization', bearer(ID_B));
    expect(reader.status).toBe(403);
  });
});
