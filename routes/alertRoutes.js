const express = require('express');
const alertController = require('../controllers/alertController');
const { requireAuth, requireRole } = require('../middlewares/auth');
const { validateObjectId } = require('../middlewares/validation');
const { ROLES } = require('../config/constants');

const router = express.Router();
const readers = requireRole(ROLES.READER, ROLES.ADMIN);

router.use(requireAuth);
// Store desks see how many readers wait for a book ("N lectores pidieron aviso").
router.get('/count', requireRole(ROLES.ADMIN, ROLES.STORE_OWNER), alertController.countAlerts);
router.get('/', readers, alertController.listAlerts);
router.post('/', readers, alertController.createAlert);
router.delete('/:bookId', readers, validateObjectId('bookId'), alertController.deleteAlert);

module.exports = router;
