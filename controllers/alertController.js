// "Avisarme" alerts: a reader asks to be notified when a sold-out book is back in stock.
const Alert = require('../models/Alert');
const Book = require('../models/Book');
const { HttpError } = require('../utils/httpError');
const { isValidObjectId } = require('../utils/sanitize');
const { MAX_ALERTS } = require('../config/constants');

const BOOK_SUMMARY = { path: 'book_id', select: 'title author genre publisher cover_url' };

/** Moves the populated book to `book` and keeps `book_id` as a plain id. */
function toView(alert) {
  const book = alert.book_id && alert.book_id._id ? alert.book_id : null;
  return { ...alert, book_id: book ? book._id : alert.book_id, book };
}

/** GET /api/alerts -> { items: [ { _id, book_id, book, created_at } ] } most recent first */
async function listAlerts(req, res) {
  const alerts = await Alert.find({ user_id: req.user._id })
    .sort({ created_at: -1 })
    .limit(MAX_ALERTS)
    .populate(BOOK_SUMMARY)
    .lean();
  res.json({ items: alerts.map(toView).filter((alert) => alert.book) });
}

/**
 * POST /api/alerts body { book_id } -> 201 { alert } (200 when it already existed).
 * Idempotent: asking twice for the same book keeps one alert.
 */
async function createAlert(req, res) {
  const bookId = req.body?.book_id;
  if (!isValidObjectId(bookId)) throw new HttpError(400, 'Invalid book_id');
  if (!(await Book.exists({ _id: bookId }))) throw new HttpError(404, 'Book not found');

  const filter = { user_id: req.user._id, book_id: bookId };
  const existing = await Alert.findOne(filter).lean();
  if (existing) return res.json({ alert: existing });

  if ((await Alert.countDocuments({ user_id: req.user._id })) >= MAX_ALERTS) {
    throw new HttpError(400, `You can have up to ${MAX_ALERTS} alerts`);
  }
  const alert = await Alert.create(filter);
  return res.status(201).json({ alert: alert.toObject() });
}

/** DELETE /api/alerts/:bookId -> 204 (also when there was no alert) */
async function deleteAlert(req, res) {
  await Alert.deleteOne({ user_id: req.user._id, book_id: req.params.bookId });
  res.status(204).end();
}

/** GET /api/alerts/count?book_id= -> { book_id, count } readers waiting for that book */
async function countAlerts(req, res) {
  const bookId = req.query.book_id;
  if (!isValidObjectId(bookId)) throw new HttpError(400, 'Invalid book_id');
  const count = await Alert.countDocuments({ book_id: bookId });
  res.json({ book_id: bookId, count });
}

module.exports = { listAlerts, createAlert, deleteAlert, countAlerts };
