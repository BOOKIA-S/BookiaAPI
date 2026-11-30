jest.mock('../../models/Alert', () => ({
  find: jest.fn(),
  findOne: jest.fn(),
  countDocuments: jest.fn(),
  create: jest.fn(),
  deleteOne: jest.fn(),
}));
jest.mock('../../models/Book', () => ({ exists: jest.fn() }));

const Alert = require('../../models/Alert');
const Book = require('../../models/Book');
const controller = require('../../controllers/alertController');
const { mockQuery, mockRequest, mockResponse, ID_A, ID_B } = require('../helpers/mocks');

beforeEach(() => jest.clearAllMocks());

describe('listAlerts', () => {
  it('returns the reader alerts with the book summary and drops deleted books', async () => {
    const book = { _id: ID_B, title: 'Rayuela', author: 'Cortázar' };
    Alert.find.mockReturnValue(
      mockQuery([
        { _id: ID_A, book_id: book },
        { _id: 'gone', book_id: null },
      ])
    );
    const req = mockRequest();
    const res = mockResponse();
    await controller.listAlerts(req, res);
    expect(Alert.find).toHaveBeenCalledWith({ user_id: req.user._id });
    expect(res.json).toHaveBeenCalledWith({ items: [{ _id: ID_A, book_id: ID_B, book }] });
  });
});

describe('createAlert', () => {
  it('creates the alert (201)', async () => {
    Book.exists.mockResolvedValue(true);
    Alert.findOne.mockReturnValue(mockQuery(null));
    Alert.countDocuments.mockResolvedValue(0);
    const alert = { _id: ID_A, book_id: ID_B };
    Alert.create.mockResolvedValue({ toObject: () => alert });
    const req = mockRequest({ body: { book_id: ID_B } });
    const res = mockResponse();
    await controller.createAlert(req, res);
    expect(Alert.create).toHaveBeenCalledWith({ user_id: req.user._id, book_id: ID_B });
    expect(res.status).toHaveBeenCalledWith(201);
    expect(res.json).toHaveBeenCalledWith({ alert });
  });

  it('is idempotent: returns the existing alert with 200', async () => {
    Book.exists.mockResolvedValue(true);
    const alert = { _id: ID_A, book_id: ID_B };
    Alert.findOne.mockReturnValue(mockQuery(alert));
    const res = mockResponse();
    await controller.createAlert(mockRequest({ body: { book_id: ID_B } }), res);
    expect(Alert.create).not.toHaveBeenCalled();
    expect(res.status).not.toHaveBeenCalled();
    expect(res.json).toHaveBeenCalledWith({ alert });
  });

  it('rejects an invalid book_id (400)', async () => {
    await expect(
      controller.createAlert(mockRequest({ body: { book_id: 'x' } }), mockResponse())
    ).rejects.toMatchObject({ status: 400, message: 'Invalid book_id' });
  });

  it('returns 404 for an unknown book', async () => {
    Book.exists.mockResolvedValue(false);
    await expect(
      controller.createAlert(mockRequest({ body: { book_id: ID_B } }), mockResponse())
    ).rejects.toMatchObject({ status: 404 });
  });

  it('caps the alerts of a reader', async () => {
    Book.exists.mockResolvedValue(true);
    Alert.findOne.mockReturnValue(mockQuery(null));
    Alert.countDocuments.mockResolvedValue(200);
    await expect(
      controller.createAlert(mockRequest({ body: { book_id: ID_B } }), mockResponse())
    ).rejects.toMatchObject({ status: 400, message: 'You can have up to 200 alerts' });
  });

  it('rejects a missing body', async () => {
    await expect(
      controller.createAlert(mockRequest({ body: undefined }), mockResponse())
    ).rejects.toMatchObject({ status: 400 });
  });
});

describe('deleteAlert', () => {
  it('removes only the reader alert and answers 204', async () => {
    Alert.deleteOne.mockResolvedValue({ deletedCount: 0 });
    const req = mockRequest({ params: { bookId: ID_B } });
    const res = mockResponse();
    await controller.deleteAlert(req, res);
    expect(Alert.deleteOne).toHaveBeenCalledWith({ user_id: req.user._id, book_id: ID_B });
    expect(res.status).toHaveBeenCalledWith(204);
  });
});

describe('countAlerts', () => {
  it('counts the readers waiting for a book', async () => {
    Alert.countDocuments.mockResolvedValue(3);
    const res = mockResponse();
    await controller.countAlerts(mockRequest({ query: { book_id: ID_B } }), res);
    expect(Alert.countDocuments).toHaveBeenCalledWith({ book_id: ID_B });
    expect(res.json).toHaveBeenCalledWith({ book_id: ID_B, count: 3 });
  });

  it('rejects an invalid book_id', async () => {
    await expect(
      controller.countAlerts(mockRequest({ query: {} }), mockResponse())
    ).rejects.toMatchObject({ status: 400 });
  });
});
