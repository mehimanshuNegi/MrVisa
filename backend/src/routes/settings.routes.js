import { Router } from 'express';
import {
  getPublicSiteSettings,
  getAdminSiteSettings,
  updateAdminBusinessInfo,
  updateAdminLegalPolicy
} from '../controllers/siteSettings.controller.js';
import { authenticate, authorize } from '../middleware/auth.middleware.js';
import { ROLES } from '../constants/roles.js';
import { validate } from '../middleware/validate.middleware.js';
import {
  updateBusinessInfoSchema,
  updateLegalPolicySchema
} from '../validators/siteSettings.validator.js';

const router = Router();

// Public safe read-only business info & published legal policy view
router.get('/public', getPublicSiteSettings);

// Admin-only management endpoints
router.get('/admin', authenticate, authorize(ROLES.ADMIN), getAdminSiteSettings);
router.put(
  '/admin/business-info',
  authenticate,
  authorize(ROLES.ADMIN),
  validate(updateBusinessInfoSchema),
  updateAdminBusinessInfo
);
router.put(
  '/admin/policies/:policyKey',
  authenticate,
  authorize(ROLES.ADMIN),
  validate(updateLegalPolicySchema),
  updateAdminLegalPolicy
);

export default router;
