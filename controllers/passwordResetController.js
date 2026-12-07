// "Olvidé mi contraseña": request a reset link by email and set a new password with it.
// The token is 32 random bytes sent only in the email; the database keeps its SHA-256, so a
// leaked database cannot be used to reset accounts. A link works once and for 30 minutes.
const crypto = require('crypto');
const bcrypt = require('bcrypt');
const User = require('../models/User');
const { HttpError } = require('../utils/httpError');
const { toCleanString } = require('../utils/sanitize');
const { sendMail } = require('../utils/mailer');
const {
  MIN_PASSWORD_LENGTH,
  MAX_PASSWORD_LENGTH,
  PASSWORD_RESET_TTL_MS,
  PASSWORD_RESET_COOLDOWN_MS,
} = require('../config/constants');
const { BCRYPT_SALT_ROUNDS, PASSWORD_RESET_URL } = require('../config/env');

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const TOKEN_PATTERN = /^[a-f0-9]{64}$/;
const TOKEN_BYTES = 32;
// Same answer whether or not the email has an account, so nobody can probe for accounts.
const GENERIC_MESSAGE = 'If the email is registered, a link to reset the password was sent';
const RESET_FIELDS = {
  password_reset_token_hash: 1,
  password_reset_expires_at: 1,
  password_reset_requested_at: 1,
};

function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function escapeHtml(value) {
  return String(value).replace(
    /[&<>"']/g,
    (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]
  );
}

/** Builds the Spanish email with the one-time link. */
function buildResetEmail(user, link) {
  const minutes = Math.round(PASSWORD_RESET_TTL_MS / 60000);
  const greeting = user.name ? `Hola, ${user.name}:` : 'Hola:';
  const text = [
    greeting,
    '',
    'Recibimos una solicitud para restablecer la contraseña de tu cuenta de BOOKIA.',
    `Abre este enlace para elegir una nueva (vence en ${minutes} minutos y sirve una sola vez):`,
    '',
    link,
    '',
    'Si no fuiste tú, ignora este correo: tu contraseña no cambia.',
  ].join('\n');
  const html = `<p>${escapeHtml(greeting)}</p>
<p>Recibimos una solicitud para restablecer la contraseña de tu cuenta de BOOKIA.</p>
<p><a href="${escapeHtml(link)}">Elegir una nueva contraseña</a></p>
<p>El enlace vence en ${minutes} minutos y sirve una sola vez.</p>
<p>Si no fuiste tú, ignora este correo: tu contraseña no cambia.</p>`;
  return { to: user.email, subject: 'Restablece tu contraseña de BOOKIA', text, html };
}

/**
 * POST /api/auth/forgot-password body { email } -> 202 { message } always (also for unknown
 * emails). A known account gets a new one-time link by email, unless one was sent in the last
 * minute. The email goes out after the answer, so the response time does not reveal accounts.
 */
async function requestPasswordReset(req, res) {
  const email = toCleanString(req.body?.email, 254)?.toLowerCase();
  if (!email || !EMAIL_PATTERN.test(email)) throw new HttpError(400, 'A valid email is required');

  const user = await User.findOne({ email })
    .select('email name password_reset_requested_at')
    .lean();
  const now = Date.now();
  const requestedAt = user?.password_reset_requested_at?.getTime?.() ?? 0;
  let message;
  if (user && now - requestedAt >= PASSWORD_RESET_COOLDOWN_MS) {
    const token = crypto.randomBytes(TOKEN_BYTES).toString('hex');
    await User.updateOne(
      { _id: user._id },
      {
        $set: {
          password_reset_token_hash: hashToken(token),
          password_reset_expires_at: new Date(now + PASSWORD_RESET_TTL_MS),
          password_reset_requested_at: new Date(now),
        },
      }
    );
    message = buildResetEmail(user, `${PASSWORD_RESET_URL}?token=${token}`);
  }

  res.status(202).json({ message: GENERIC_MESSAGE });

  if (message) {
    await sendMail(message).catch((error) =>
      console.error('Password reset email failed:', error.message)
    );
  }
}

/**
 * POST /api/auth/reset-password body { token, new_password } -> { message }. Sets the new
 * password, clears `must_change_password` and burns the token in one atomic update.
 * 400 when the link is malformed, already used or expired, or the password is too short.
 */
async function resetPassword(req, res) {
  const token = req.body?.token;
  const newPassword = req.body?.new_password;
  if (typeof token !== 'string' || !TOKEN_PATTERN.test(token)) {
    throw new HttpError(400, 'Invalid or expired reset link');
  }
  if (
    typeof newPassword !== 'string' ||
    newPassword.length < MIN_PASSWORD_LENGTH ||
    newPassword.length > MAX_PASSWORD_LENGTH
  ) {
    throw new HttpError(400, `Password must have at least ${MIN_PASSWORD_LENGTH} characters`);
  }

  const password_hash = await bcrypt.hash(newPassword, BCRYPT_SALT_ROUNDS);
  const user = await User.findOneAndUpdate(
    { password_reset_token_hash: hashToken(token), password_reset_expires_at: { $gt: new Date() } },
    { $set: { password_hash, must_change_password: false }, $unset: RESET_FIELDS },
    { new: true, projection: '_id' }
  ).lean();
  if (!user) throw new HttpError(400, 'Invalid or expired reset link');

  res.json({ message: 'Password updated' });
}

module.exports = {
  requestPasswordReset,
  resetPassword,
  hashToken,
  buildResetEmail,
  GENERIC_MESSAGE,
  RESET_FIELDS,
};
