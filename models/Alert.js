const mongoose = require('mongoose');

// "Avisarme": a reader asks to be told when a sold-out book has copies again.
// One alert per reader and book; it is removed once the reader has been notified.
const alertSchema = new mongoose.Schema(
  {
    user_id: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: [true, 'user_id is required'],
    },
    book_id: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Book',
      required: [true, 'book_id is required'],
    },
  },
  { timestamps: { createdAt: 'created_at', updatedAt: 'updated_at' }, versionKey: false }
);

alertSchema.index({ user_id: 1, book_id: 1 }, { unique: true });
alertSchema.index({ book_id: 1 });

module.exports = mongoose.model('Alert', alertSchema);
