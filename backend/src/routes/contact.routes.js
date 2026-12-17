import { Router } from 'express';
import Joi from 'joi';
import {
  submitContactRequest,
  getAllContactRequests,
  updateContactRequest
} from '../controllers/contact.controller.js';
import { authenticate, optionalAuthenticate, authorize } from '../middleware/auth.middleware.js';
import { validate } from '../middleware/validate.middleware.js';
import { standardLimiter } from '../middleware/rateLimiter.middleware.js';
import { ROLES } from '../constants/roles.js';
import { CONTACT_STATUS } from '../constants/statuses.js';

const router = Router();

const createContactSchema = Joi.object({
  name: Joi.string().trim().min(2).max(120).required(),
  email: Joi.string().trim().email().required(),
  phone: Joi.string().trim().allow('').optional(),
  category: Joi.string().valid('VISA_INQUIRY', 'APPLICATION_HELP', 'DOCUMENTATION', 'FLIGHT_RESERVATION', 'PAYMENT_ISSUE', 'PARTNERSHIP', 'GENERAL_INQUIRY').default('GENERAL_INQUIRY'),
  subject: Joi.string().trim().max(200).allow('').optional(),
  applicationRef: Joi.string().trim().max(60).allow('').optional(),
  message: Joi.string().trim().min(10).max(4000).required()
}).options({ stripUnknown: true });

const updateContactSchema = Joi.object({
  status: Joi.string().valid(...Object.values(CONTACT_STATUS)).optional(),
  adminNotes: Joi.string().trim().max(2000).allow('').optional()
}).options({ stripUnknown: true });

router.post('/requests', standardLimiter, optionalAuthenticate, validate(createContactSchema), submitContactRequest);
router.get('/requests', authenticate, authorize(ROLES.ADMIN), getAllContactRequests);
router.patch('/requests/:id', authenticate, authorize(ROLES.ADMIN), validate(updateContactSchema), updateContactRequest);

export default router;
