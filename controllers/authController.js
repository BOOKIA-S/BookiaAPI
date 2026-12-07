// Register/login/logout/session endpoints. The web app gets the JWT in an httpOnly cookie;
// the mobile app asks for it in the body (`client: "mobile"`) and sends it as a Bearer token.
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const User = require('../models/User');
const Reservation = require('../models/Reservation');
const Alert = require('../models/Alert');
const Device = require('../models/Device');
const { cancelActiveForUser } = require('./reservationController');
const { HttpError } = require('../utils/httpError');
const { toCleanString } = require('../utils/sanitize');
const {
  AUTH_COOKIE_NAME,
  ROLES,
  MIN_PASSWORD_LENGTH,
  MAX_PASSWORD_LENGTH,
} = require('../config/constants');
const {
  IS_PRODUCTION,
  JWT_SECRET,
  JWT_EXPIRES_IN_SECONDS,
  BCRYPT_SALT_ROUNDS,
} = require('../config/env');

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_NAME_LENGTH = 80;
const ADMIN_PORTAL = 'admin';
const ADMIN_PORTAL_ROLES = [ROLES.ADMIN, ROLES.STORE_OWNER];
const MOBILE_CLIENT = 'mobile';

function cookieOptions() {
  return { httpOnly: true, secure: IS_PRODUCTION, sameSite: 'strict', path: '/' };
}

function toPublicUser(user) {
  return {
    _id: user._id,
    email: user.email,
    name: user.name ?? '',
    role: user.role,
    store_id: user.store_id ?? null,
    must_change_password: Boolean(user.must_change_password),
    created_at: user.created_at,
  };
}

/**
 * Signs the session JWT. Browsers get it only as an httpOnly cookie (never readable by
 * scripts); a mobile client (`client: "mobile"` in the body) gets it in the response body
 * instead, to store securely and send back as `Authorization: Bearer <token>`.
 * Returns the extra response fields: `{ token, expires_in }` for mobile, `{}` otherwise.
 */
function startSession(req, res, user) {
  const token = jwt.sign({ sub: String(user._id), role: user.role }, JWT_SECRET, {
    expiresIn: JWT_EXPIRES_IN_SECONDS,
  });
  if (req.body?.client === MOBILE_CLIENT) {
    return { token, expires_in: JWT_EXPIRES_IN_SECONDS };
  }
  res.cookie(AUTH_COOKIE_NAME, token, {
    ...cookieOptions(),
    maxAge: JWT_EXPIRES_IN_SECONDS * 1000,
  });
  return {};
}

/** POST /api/auth/register: creates a reader account and starts its session. */
async function register(req, res) {
  const name = toCleanString(req.body?.name, MAX_NAME_LENGTH);
  const email = toCleanString(req.body?.email, 254)?.toLowerCase();
  const password = req.body?.password;
  if (!name) throw new HttpError(400, 'Name is required');
  if (!email || !EMAIL_PATTERN.test(email)) throw new HttpError(400, 'A valid email is required');
  if (
    typeof password !== 'string' ||
    password.length < MIN_PASSWORD_LENGTH ||
    password.length > MAX_PASSWORD_LENGTH
  ) {
    throw new HttpError(400, `Password must have at least ${MIN_PASSWORD_LENGTH} characters`);
  }

  if (await User.exists({ email })) throw new HttpError(409, 'Email is already registered');

  const password_hash = await bcrypt.hash(password, BCRYPT_SALT_ROUNDS);
  let user;
  try {
    user = await User.create({ name, email, password_hash, role: ROLES.READER });
  } catch (error) {
    if (error?.code === 11000) throw new HttpError(409, 'Email is already registered');
    throw error;
  }

  const session = startSession(req, res, user);
  res.status(201).json({ user: toPublicUser(user), ...session });
}

/**
 * POST /api/auth/login. With `portal: "admin"` only administrators and store owners
 * may sign in, so the admin access screen never opens a reader session.
 */
async function login(req, res) {
  const email = toCleanString(req.body?.email, 254)?.toLowerCase();
  const password = req.body?.password;
  if (
    !email ||
    typeof password !== 'string' ||
    !password ||
    password.length > MAX_PASSWORD_LENGTH
  ) {
    throw new HttpError(400, 'Email and password are required');
  }

  const user = await User.findOne({ email }).select('+password_hash');
  const isValid = user ? await bcrypt.compare(password, user.password_hash) : false;
  if (!isValid) throw new HttpError(401, 'Invalid email or password');
  if (req.body?.portal === ADMIN_PORTAL && !ADMIN_PORTAL_ROLES.includes(user.role)) {
    throw new HttpError(403, 'This account is not an administrator or store owner');
  }

  const session = startSession(req, res, user);
  res.json({ user: toPublicUser(user), ...session });
}

/** POST /api/auth/logout (a mobile client just discards its Bearer token) */
function logout(req, res) {
  res.clearCookie(AUTH_COOKIE_NAME, cookieOptions());
  res.status(204).end();
}

/** GET /api/auth/me (requireSession runs first, so it works while a password change is pending) */
function me(req, res) {
  res.json({ user: toPublicUser(req.user) });
}

/** PATCH /api/auth/me (requireAuth runs first): lets the signed-in user rename themselves. */
async function updateMe(req, res) {
  const name = toCleanString(req.body?.name, MAX_NAME_LENGTH);
  if (!name) throw new HttpError(400, 'Name is required');

  const user = await User.findByIdAndUpdate(
    req.user._id,
    { name },
    {
      new: true,
      runValidators: true,
      projection: 'email name role store_id must_change_password created_at',
    }
  ).lean();
  if (!user) throw new HttpError(401, 'Invalid or expired session');
  res.json({ user: toPublicUser(user) });
}

/**
 * PATCH /api/auth/password body { current_password, new_password } (requireSession runs first).
 * Clears `must_change_password`, so a store owner can leave the forced-change screen.
 */
async function changePassword(req, res) {
  const currentPassword = req.body?.current_password;
  const newPassword = req.body?.new_password;
  if (
    typeof currentPassword !== 'string' ||
    !currentPassword ||
    currentPassword.length > MAX_PASSWORD_LENGTH
  ) {
    throw new HttpError(400, 'Current password is required');
  }
  if (
    typeof newPassword !== 'string' ||
    newPassword.length < MIN_PASSWORD_LENGTH ||
    newPassword.length > MAX_PASSWORD_LENGTH
  ) {
    throw new HttpError(400, `Password must have at least ${MIN_PASSWORD_LENGTH} characters`);
  }
  if (newPassword === currentPassword) {
    throw new HttpError(400, 'New password must be different from the current one');
  }

  const user = await User.findById(req.user._id).select('+password_hash');
  if (!user) throw new HttpError(401, 'Invalid or expired session');
  if (!(await bcrypt.compare(currentPassword, user.password_hash))) {
    throw new HttpError(400, 'Current password is incorrect');
  }

  user.password_hash = await bcrypt.hash(newPassword, BCRYPT_SALT_ROUNDS);
  user.must_change_password = false;
  // A pending "olvidé mi contraseña" link must not outlive the password it was meant to replace.
  user.password_reset_token_hash = undefined;
  user.password_reset_expires_at = undefined;
  user.password_reset_requested_at = undefined;
  await user.save();
  res.json({ user: toPublicUser(user) });
}

/**
 * DELETE /api/auth/me body { password } (requireAuth runs first): a reader deletes their own
 * account (ARCO cancellation). Active reservations are cancelled so the copies go back to
 * stock, then the reader's reservations, stock alerts, push devices and account are deleted.
 * Admin and store owner accounts are removed by an administrator instead (403).
 */
async function deleteMe(req, res) {
  if (req.user.role !== ROLES.READER) {
    throw new HttpError(403, 'Staff accounts are removed by an administrator');
  }
  const password = req.body?.password;
  if (typeof password !== 'string' || !password || password.length > MAX_PASSWORD_LENGTH) {
    throw new HttpError(400, 'Password is required');
  }

  const user = await User.findById(req.user._id).select('+password_hash');
  if (!user) throw new HttpError(401, 'Invalid or expired session');
  if (!(await bcrypt.compare(password, user.password_hash))) {
    throw new HttpError(400, 'Password is incorrect');
  }

  const filter = { user_id: user._id };
  await cancelActiveForUser(user._id);
  await Promise.all([
    Reservation.deleteMany(filter),
    Alert.deleteMany(filter),
    Device.deleteMany(filter),
  ]);
  await User.deleteOne({ _id: user._id });
  res.clearCookie(AUTH_COOKIE_NAME, cookieOptions());
  res.status(204).end();
}

module.exports = { register, login, logout, me, updateMe, changePassword, deleteMe };
