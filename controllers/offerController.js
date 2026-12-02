// Business logic for offers (price, stock and featured note of a book in a store).
const Offer = require('../models/Offer');
const Book = require('../models/Book');
const Store = require('../models/Store');
const { HttpError } = require('../utils/httpError');
const { logAudit } = require('../utils/auditLogger');
const { isValidObjectId, pickFields } = require('../utils/sanitize');
const { parseStock, withAvailability } = require('../utils/offerView');
const { AUDIT_ACTIONS, AUDIT_ENTITIES, MAX_FEATURED_PER_STORE } = require('../config/constants');
const { notifyRestock } = require('../utils/push');

// `is_available` is derived from stock and therefore never accepted from the client.
const OFFER_FIELDS = ['book_id', 'store_id', 'price', 'stock', 'featured_note'];
const UPDATE_OPTIONS = { returnDocument: 'after', runValidators: true };

/** Tells the readers waiting for the book ("Avisarme") when the offer has copies. */
function announceStock(offer) {
  if (offer.stock > 0) void notifyRestock(offer.book_id, offer.store_id);
}

/** Ensures referenced book/store ids are well formed and exist. */
async function assertReferencesExist(data) {
  if (data.book_id !== undefined) {
    if (!isValidObjectId(data.book_id)) throw new HttpError(400, 'Invalid book_id');
    if (!(await Book.exists({ _id: data.book_id })))
      throw new HttpError(400, 'Book does not exist');
  }
  if (data.store_id !== undefined) {
    if (!isValidObjectId(data.store_id)) throw new HttpError(400, 'Invalid store_id');
    if (!(await Store.exists({ _id: data.store_id }))) {
      throw new HttpError(400, 'Store does not exist');
    }
  }
}

/** 409 when the store already features MAX_FEATURED_PER_STORE other books. */
async function assertFeaturedRoom(data, storeId, offerId) {
  if (typeof data.featured_note !== 'string' || !data.featured_note.trim()) return;
  const filter = { store_id: storeId, featured_note: { $nin: ['', null] } };
  if (offerId) filter._id = { $ne: offerId };
  if ((await Offer.countDocuments(filter)) >= MAX_FEATURED_PER_STORE) {
    throw new HttpError(409, `A store can feature at most ${MAX_FEATURED_PER_STORE} books`);
  }
}

/** Whitelists the body fields and normalizes/validates stock when present. */
function readOfferBody(body) {
  const data = pickFields(body, OFFER_FIELDS);
  if (data.stock !== undefined) data.stock = parseStock(data.stock);
  if (data.featured_note !== undefined && data.featured_note !== null) {
    if (typeof data.featured_note !== 'string') throw new HttpError(400, 'Invalid featured_note');
  }
  if (data.featured_note === null) data.featured_note = '';
  return data;
}

/** POST /api/offers */
async function createOffer(req, res) {
  const data = readOfferBody(req.body);
  await assertReferencesExist(data);
  await assertFeaturedRoom(data, data.store_id);
  const offer = await Offer.create(data);
  await logAudit(req.user, AUDIT_ACTIONS.CREATE, AUDIT_ENTITIES.OFFER, offer._id);
  announceStock(offer);
  res.status(201).json(withAvailability(offer));
}

/** PUT /api/offers/:id */
async function updateOffer(req, res) {
  const data = readOfferBody(req.body);
  await assertReferencesExist(data);
  if (data.featured_note) {
    const current = await Offer.findById(req.params.id).lean();
    if (!current) throw new HttpError(404, 'Offer not found');
    await assertFeaturedRoom(data, data.store_id ?? current.store_id, req.params.id);
  }
  const offer = await Offer.findByIdAndUpdate(req.params.id, data, UPDATE_OPTIONS);
  if (!offer) throw new HttpError(404, 'Offer not found');
  await logAudit(req.user, AUDIT_ACTIONS.UPDATE, AUDIT_ENTITIES.OFFER, offer._id);
  announceStock(offer);
  res.json(withAvailability(offer));
}

/** DELETE /api/offers/:id */
async function deleteOffer(req, res) {
  const offer = await Offer.findByIdAndDelete(req.params.id);
  if (!offer) throw new HttpError(404, 'Offer not found');
  await logAudit(req.user, AUDIT_ACTIONS.DELETE, AUDIT_ENTITIES.OFFER, offer._id);
  res.status(204).end();
}

module.exports = { createOffer, updateOffer, deleteOffer };
