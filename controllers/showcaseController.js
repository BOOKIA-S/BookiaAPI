// Public home-page showcases: the stores' own picks and the most reserved books.
const Book = require('../models/Book');
const Offer = require('../models/Offer');
const Reservation = require('../models/Reservation');
const { computeMinPrice, computeTotalStock, withAvailability } = require('../utils/offerView');
const { RESERVATION_STATUSES } = require('../utils/reservationRules');
const { toPositiveInt } = require('../utils/sanitize');

const MAX_SHOWCASE = 20;
const DAY_MS = 24 * 60 * 60 * 1000;

function storeView(store) {
  return store ? { _id: store._id, name: store.name } : null;
}

/**
 * GET /api/books/picks?limit=12 -> { items: [ { _id, note, price, stock, is_available,
 * store: { _id, name }, book: Book } ] }. In-stock offers with a featured note, newest first.
 */
async function listPicks(req, res) {
  const limit = toPositiveInt(req.query.limit, 12, MAX_SHOWCASE);
  const offers = await Offer.find({ featured_note: { $nin: ['', null] }, stock: { $gt: 0 } })
    .sort({ updated_at: -1 })
    .limit(limit)
    .populate('book_id')
    .populate('store_id', 'name')
    .lean();
  const items = offers
    .filter((offer) => offer.book_id && offer.store_id)
    .map((offer) => {
      const { _id, price, stock, is_available } = withAvailability(offer);
      return {
        _id,
        note: offer.featured_note,
        price,
        stock,
        is_available,
        store: storeView(offer.store_id),
        book: offer.book_id,
      };
    });
  res.json({ items });
}

/**
 * GET /api/books/top?days=30&limit=10 -> { items: [ { ...Book, offers, min_price, total_stock,
 * reserved_count } ], days }. Books with the most copies reserved in the last `days` days
 * (cancelled reservations do not count). Only aggregates are exposed, never who reserved.
 */
async function topBooks(req, res) {
  const days = toPositiveInt(req.query.days, 30, 365);
  const limit = toPositiveInt(req.query.limit, 10, MAX_SHOWCASE);
  const since = new Date(Date.now() - days * DAY_MS);

  const ranking = await Reservation.aggregate([
    {
      $match: { created_at: { $gte: since }, status: { $ne: RESERVATION_STATUSES.CANCELLED } },
    },
    { $group: { _id: '$book_id', reserved_count: { $sum: '$quantity' } } },
    { $sort: { reserved_count: -1, _id: 1 } },
    { $limit: limit },
  ]);
  const ids = ranking.map((row) => row._id);
  if (ids.length === 0) {
    res.json({ items: [], days });
    return;
  }

  const [books, offers] = await Promise.all([
    Book.find({ _id: { $in: ids } }).lean(),
    Offer.find({ book_id: { $in: ids } })
      .populate('store_id', 'name')
      .sort({ price: 1 })
      .lean(),
  ]);
  const booksById = new Map(books.map((book) => [String(book._id), book]));
  const items = ranking
    .filter((row) => booksById.has(String(row._id)))
    .map((row) => {
      const bookOffers = offers
        .filter((offer) => String(offer.book_id) === String(row._id))
        .map((offer) => {
          const { _id, price, stock, is_available } = withAvailability(offer);
          return { _id, price, stock, is_available, store: storeView(offer.store_id) };
        });
      return {
        ...booksById.get(String(row._id)),
        offers: bookOffers,
        min_price: computeMinPrice(bookOffers),
        total_stock: computeTotalStock(bookOffers),
        reserved_count: row.reserved_count,
      };
    });
  res.json({ items, days });
}

module.exports = { listPicks, topBooks };
