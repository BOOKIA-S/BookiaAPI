jest.mock('../../models/Book', () => ({ find: jest.fn() }));
jest.mock('../../models/Offer', () => ({ find: jest.fn() }));
jest.mock('../../models/Reservation', () => ({ aggregate: jest.fn() }));

const Book = require('../../models/Book');
const Offer = require('../../models/Offer');
const Reservation = require('../../models/Reservation');
const controller = require('../../controllers/showcaseController');
const { mockQuery, mockRequest, mockResponse, ID_A, ID_B, ID_C } = require('../helpers/mocks');

beforeEach(() => jest.clearAllMocks());

describe('listPicks', () => {
  it('returns in-stock featured offers with their book, store and note', async () => {
    const query = mockQuery([
      {
        _id: 'o1',
        price: 129,
        stock: 2,
        featured_note: 'Corto y perfecto para empezar a Fuentes',
        book_id: { _id: ID_A, title: 'Aura' },
        store_id: { _id: ID_B, name: 'Azalea' },
      },
      {
        _id: 'o2',
        price: 10,
        stock: 1,
        featured_note: 'x',
        book_id: null,
        store_id: { _id: ID_B },
      },
    ]);
    Offer.find.mockReturnValue(query);
    const res = mockResponse();
    await controller.listPicks(mockRequest({ query: { limit: '50' } }), res);

    expect(Offer.find).toHaveBeenCalledWith({
      featured_note: { $nin: ['', null] },
      stock: { $gt: 0 },
    });
    expect(query.limit).toHaveBeenCalledWith(20);
    expect(res.json).toHaveBeenCalledWith({
      items: [
        {
          _id: 'o1',
          note: 'Corto y perfecto para empezar a Fuentes',
          price: 129,
          stock: 2,
          is_available: true,
          store: { _id: ID_B, name: 'Azalea' },
          book: { _id: ID_A, title: 'Aura' },
        },
      ],
    });
  });
});

describe('topBooks', () => {
  it('ranks books by copies reserved in the period, ignoring cancelled ones', async () => {
    Reservation.aggregate.mockResolvedValue([
      { _id: ID_B, reserved_count: 7 },
      { _id: ID_A, reserved_count: 3 },
      { _id: ID_C, reserved_count: 1 },
    ]);
    Book.find.mockReturnValue(
      mockQuery([
        { _id: ID_A, title: 'Aura' },
        { _id: ID_B, title: 'Álgebra' },
      ])
    );
    Offer.find.mockReturnValue(
      mockQuery([
        { _id: 'o1', book_id: ID_B, price: 400, stock: 3, store_id: { _id: 's1', name: 'Necaxa' } },
        { _id: 'o2', book_id: ID_A, price: 129, stock: 0, store_id: null },
      ])
    );
    const res = mockResponse();
    const before = Date.now();
    await controller.topBooks(mockRequest({ query: { days: '7', limit: '3' } }), res);

    const [match, , , limit] = Reservation.aggregate.mock.calls[0][0];
    expect(match.$match.status).toEqual({ $ne: 'cancelada' });
    const since = match.$match.created_at.$gte.getTime();
    expect(before - since).toBeGreaterThanOrEqual(7 * 24 * 3600 * 1000 - 1000);
    expect(limit).toEqual({ $limit: 3 });

    const body = res.json.mock.calls[0][0];
    expect(body.days).toBe(7);
    // Book C was deleted: skipped. Order follows the ranking.
    expect(body.items.map((book) => book.title)).toEqual(['Álgebra', 'Aura']);
    expect(body.items[0]).toMatchObject({
      reserved_count: 7,
      min_price: 400,
      total_stock: 3,
      offers: [
        {
          _id: 'o1',
          price: 400,
          stock: 3,
          is_available: true,
          store: { _id: 's1', name: 'Necaxa' },
        },
      ],
    });
    expect(body.items[1]).toMatchObject({ min_price: null, total_stock: 0 });
  });

  it('answers an empty list without querying books when nothing was reserved', async () => {
    Reservation.aggregate.mockResolvedValue([]);
    const res = mockResponse();
    await controller.topBooks(mockRequest(), res);
    expect(Book.find).not.toHaveBeenCalled();
    expect(res.json).toHaveBeenCalledWith({ items: [], days: 30 });
  });
});
