const express = require('express');
const rateLimit = require('express-rate-limit');
const authController = require('../controllers/authController');
const passwordResetController = require('../controllers/passwordResetController');
const { requireAuth, requireSession } = require('../middlewares/auth');

const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const LOGIN_MAX_ATTEMPTS = 20;
// Each request may send an email, so asking for reset links is limited much harder.
const FORGOT_WINDOW_MS = 15 * 60 * 1000;
const FORGOT_MAX_REQUESTS = 5;

const router = express.Router();
const loginLimiter = rateLimit({
  windowMs: LOGIN_WINDOW_MS,
  limit: LOGIN_MAX_ATTEMPTS,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { message: 'Too many login attempts, please try again later' },
});
const forgotPasswordLimiter = rateLimit({
  windowMs: FORGOT_WINDOW_MS,
  limit: FORGOT_MAX_REQUESTS,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { message: 'Too many password reset requests, please try again later' },
});

router.post('/register', loginLimiter, authController.register);
router.post('/login', loginLimiter, authController.login);
router.post('/logout', authController.logout);
router.get('/me', requireSession, authController.me);
router.patch('/me', requireAuth, authController.updateMe);
router.delete('/me', loginLimiter, requireAuth, authController.deleteMe);
router.patch('/password', loginLimiter, requireSession, authController.changePassword);
router.post(
  '/forgot-password',
  forgotPasswordLimiter,
  passwordResetController.requestPasswordReset
);
router.post('/reset-password', loginLimiter, passwordResetController.resetPassword);

module.exports = router;
