jest.mock('../../models/Offer', () => ({
  create: jest.fn(),
  findById: jest.fn(),
  findByIdAndUpdate: jest.fn(),
  countDocuments: jest.fn(),
}));
jest.mock('../../models/Book', () => ({ exists: jest.fn() }));
jest.mock('../../models/Store', () => ({ exists: jest.fn() }));
jest.mock('../../utils/auditLogger', () => ({ logAudit: jest.fn() }));

const Offer = require('../../models/Offer');
const Book = require('../../models/Book');
const Store = require('../../models/Store');
const controller = require('../../controllers/offerController');
const { mockQuery, mockRequest, mockResponse, ID_A, ID_B, ID_C } = require('../helpers/mocks');

const body = { book_id: ID_A, store_id: ID_B, price: 120, stock: 5 };

beforeEach(() => {
  jest.clearAllMocks();
  Book.exists.mockResolvedValue({ _id: ID_A });
  Store.exists.mockResolvedValue({ _id: ID_B });
});

describe('featured_note ("Selección del librero")', () => {
  it('saves a note when the store has room for another pick', async () => {
    Offer.countDocuments.mockResolvedValue(4);
    Offer.create.mockResolvedValue({ _id: ID_C, ...body, featured_note: 'Para leer de un tirón' });
    const res = mockResponse();
    await controller.createOffer(
      mockRequest({ body: { ...body, featured_note: 'Para leer de un tirón' } }),
      res
    );
    expect(Offer.countDocuments).toHaveBeenCalledWith({
      store_id: ID_B,
      featured_note: { $nin: ['', null] },
    });
    expect(Offer.create).toHaveBeenCalledWith({ ...body, featured_note: 'Para leer de un tirón' });
    expect(res.status).toHaveBeenCalledWith(201);
  });

  it('refuses a sixth pick for the same store with 409', async () => {
    Offer.countDocuments.mockResolvedValue(5);
    await expect(
      controller.createOffer(
        mockRequest({ body: { ...body, featured_note: 'Otro' } }),
        mockResponse()
      )
    ).rejects.toMatchObject({ status: 409, message: 'A store can feature at most 5 books' });
    expect(Offer.create).not.toHaveBeenCalled();
  });

  it('on update counts the other offers of the offer own store', async () => {
    Offer.findById.mockReturnValue(mockQuery({ _id: ID_C, store_id: ID_B }));
    Offer.countDocuments.mockResolvedValue(0);
    Offer.findByIdAndUpdate.mockResolvedValue({ _id: ID_C, ...body, featured_note: 'Nota' });
    await controller.updateOffer(
      mockRequest({ params: { id: ID_C }, body: { featured_note: 'Nota' } }),
      mockResponse()
    );
    expect(Offer.countDocuments).toHaveBeenCalledWith({
      store_id: ID_B,
      featured_note: { $nin: ['', null] },
      _id: { $ne: ID_C },
    });
  });

  it('returns 404 when featuring an offer that does not exist', async () => {
    Offer.findById.mockReturnValue(mockQuery(null));
    await expect(
      controller.updateOffer(
        mockRequest({ params: { id: ID_C }, body: { featured_note: 'Nota' } }),
        mockResponse()
      )
    ).rejects.toMatchObject({ status: 404 });
  });

  it('clears a pick with an empty string or null without counting', async () => {
    Offer.findByIdAndUpdate.mockResolvedValue({ _id: ID_C, ...body, featured_note: '' });
    for (const featured_note of ['', null]) {
      await controller.updateOffer(
        mockRequest({ params: { id: ID_C }, body: { featured_note } }),
        mockResponse()
      );
    }
    expect(Offer.countDocuments).not.toHaveBeenCalled();
    expect(Offer.findByIdAndUpdate).toHaveBeenLastCalledWith(
      ID_C,
      { featured_note: '' },
      expect.any(Object)
    );
  });

  it('rejects a note that is not text', async () => {
    await expect(
      controller.createOffer(
        mockRequest({ body: { ...body, featured_note: { $gt: '' } } }),
        mockResponse()
      )
    ).rejects.toMatchObject({ status: 400, message: 'Invalid featured_note' });
  });
});
