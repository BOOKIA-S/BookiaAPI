const mongoose = require('mongoose');
const { ROLES } = require('../config/constants');

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const userSchema = new mongoose.Schema(
  {
    email: {
      type: String,
      required: [true, 'email is required'],
      unique: true,
      lowercase: true,
      trim: true,
      maxlength: 254,
      match: [EMAIL_PATTERN, 'email is invalid'],
    },
    name: { type: String, trim: true, maxlength: 80 },
    password_hash: { type: String, required: true, select: false },
    role: { type: String, enum: Object.values(ROLES), default: ROLES.READER },
    // The only store a store owner may manage. Required for that role, absent for the others.
    store_id: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Store',
      default: null,
      required: [
        function storeIdRequired() {
          return this.role === ROLES.STORE_OWNER;
        },
        'store_id is required for store owners',
      ],
    },
    // Set when an admin creates the account; the user must pick a new password before anything else.
    must_change_password: { type: Boolean, default: false },
    // "Olvidé mi contraseña": only the SHA-256 of the emailed token is stored, never the token.
    // The three fields are removed once the link is used or the password changes.
    password_reset_token_hash: { type: String, select: false },
    password_reset_expires_at: { type: Date, select: false },
    password_reset_requested_at: { type: Date, select: false },
    favorite_book_ids: {
      type: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Book' }],
      default: [],
    },
  },
  { timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' }, versionKey: false }
);

userSchema.index({ store_id: 1 });
userSchema.index({ password_reset_token_hash: 1 }, { sparse: true });

module.exports = mongoose.model('User', userSchema);
