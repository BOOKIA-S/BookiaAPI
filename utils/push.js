// Push notifications through Firebase Cloud Messaging (FCM).
// Disabled (every call is a no-op) until FIREBASE_SERVICE_ACCOUNT holds the service account
// JSON of the Firebase project, raw or base64. A push never fails the request that caused it.
const Device = require('../models/Device');
const Alert = require('../models/Alert');
const Book = require('../models/Book');
const Store = require('../models/Store');
const { RESERVATION_STATUSES } = require('./reservationRules');

// FCM error codes that mean the token will never work again.
const DEAD_TOKEN_CODES = new Set([
  'messaging/registration-token-not-registered',
  'messaging/invalid-registration-token',
]);
const FCM_BATCH = 500;

const RESERVATION_MESSAGES = {
  [RESERVATION_STATUSES.CONFIRMED]: {
    title: 'Tu libro está apartado',
    body: (book, store) => `${book} te espera en ${store}. Pasa a recogerlo.`,
  },
  [RESERVATION_STATUSES.DELIVERED]: {
    title: 'Reserva entregada',
    body: (book) => `Gracias por recoger ${book}.`,
  },
  [RESERVATION_STATUSES.CANCELLED]: {
    title: 'Reserva cancelada',
    body: (book, store) => `${store} canceló tu reserva de ${book}.`,
  },
  [RESERVATION_STATUSES.EXPIRED]: {
    title: 'Tu reserva venció',
    body: (book) => `La reserva de ${book} venció y los ejemplares regresaron a la tienda.`,
  },
};

let messaging;

/** Reads the service account from the environment; null when missing or unreadable. */
function readServiceAccount(raw = process.env.FIREBASE_SERVICE_ACCOUNT) {
  if (!raw) return null;
  const text = raw.trim().startsWith('{') ? raw : Buffer.from(raw, 'base64').toString('utf8');
  try {
    return JSON.parse(text);
  } catch {
    console.error('FIREBASE_SERVICE_ACCOUNT is not valid JSON; push notifications disabled');
    return null;
  }
}

/** Lazily creates the FCM client (Singleton). Null while push is not configured. */
function getMessaging() {
  if (messaging !== undefined) return messaging;
  const account = readServiceAccount();
  if (!account) {
    messaging = null;
    return messaging;
  }
  const { initializeApp, cert } = require('firebase-admin/app');
  const { getMessaging: firebaseMessaging } = require('firebase-admin/messaging');
  messaging = firebaseMessaging(initializeApp({ credential: cert(account) }, 'bookia-push'));
  return messaging;
}

/** Test seam: replaces the FCM client (undefined resets it to the environment). */
function setMessaging(client) {
  messaging = client;
}

/** Sends one notification to every device of the given users; removes dead tokens. */
async function notifyUsers(userIds, { title, body, data = {} }) {
  const client = getMessaging();
  if (!client || userIds.length === 0) return 0;
  const devices = await Device.find({ user_id: { $in: userIds } }, 'token').lean();
  const tokens = devices.map((device) => device.token);
  let sent = 0;
  for (let start = 0; start < tokens.length; start += FCM_BATCH) {
    const batch = tokens.slice(start, start + FCM_BATCH);
    const result = await client.sendEachForMulticast({
      tokens: batch,
      notification: { title, body },
      data,
      android: { priority: 'high' },
    });
    sent += result.successCount;
    const dead = batch.filter((_, i) => DEAD_TOKEN_CODES.has(result.responses[i]?.error?.code));
    if (dead.length > 0) await Device.deleteMany({ token: { $in: dead } });
  }
  return sent;
}

/** Runs a push in the background: logs failures, never throws into the request. */
function fireAndForget(promise) {
  return promise.catch((error) => {
    console.error('Push notification failed:', error.message);
    return 0;
  });
}

async function titles(bookId, storeId) {
  const [book, store] = await Promise.all([
    Book.findById(bookId, 'title').lean(),
    storeId ? Store.findById(storeId, 'name').lean() : null,
  ]);
  return { book: book?.title ?? 'tu libro', store: store?.name ?? 'la librería' };
}

/** Tells the reader that a store (or the expiry sweep) changed their reservation. */
function notifyReservation(reservation) {
  const message = RESERVATION_MESSAGES[reservation?.status];
  if (!message || !getMessaging()) return Promise.resolve(0);
  return fireAndForget(
    (async () => {
      const names = await titles(reservation.book_id, reservation.store_id);
      return notifyUsers([reservation.user_id], {
        title: message.title,
        body: message.body(names.book, names.store),
        data: {
          type: 'reservation',
          reservation_id: String(reservation._id),
          status: reservation.status,
        },
      });
    })()
  );
}

/** "¡Ya llegó!": notifies the readers waiting for a book that has copies again. */
function notifyRestock(bookId, storeId) {
  if (!bookId || !getMessaging()) return Promise.resolve(0);
  return fireAndForget(
    (async () => {
      const alerts = await Alert.find({ book_id: bookId }, 'user_id').lean();
      if (alerts.length === 0) return 0;
      const names = await titles(bookId, storeId);
      const sent = await notifyUsers(
        alerts.map((alert) => alert.user_id),
        {
          title: '¡Ya llegó!',
          body: `${names.book} ya está disponible en ${names.store}.`,
          data: { type: 'alert', book_id: String(bookId) },
        }
      );
      await Alert.deleteMany({ _id: { $in: alerts.map((alert) => alert._id) } });
      return sent;
    })()
  );
}

module.exports = {
  readServiceAccount,
  getMessaging,
  setMessaging,
  notifyUsers,
  notifyReservation,
  notifyRestock,
};
