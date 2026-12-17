import { Router } from 'express';
import Joi from 'joi';
import {
  getAllHotelServices,
  getHotelServiceById,
  createHotelService,
  updateHotelService,
  deleteHotelService,
  quoteHotelRequest,
  createHotelRequest,
  getMyHotelRequests,
  getAllHotelRequests
} from '../controllers/hotel.controller.js';
import { authenticate, authorize } from '../middleware/auth.middleware.js';
import { requireHostedTestAccessIfEnabled } from '../middleware/hostedTesting.middleware.js';
import { validate } from '../middleware/validate.middleware.js';
import { ROLES } from '../constants/roles.js';

const router = Router();

const hotelServiceWriteSchema = Joi.object({
  title: Joi.string().trim().min(2).max(150).optional(),
  slug: Joi.string().trim().lowercase().allow('').optional(),
  shortDescription: Joi.string().trim().max(300).allow('').optional(),
  description: Joi.string().trim().max(2000).allow('').optional(),
  price: Joi.alternatives().try(Joi.number().min(0), Joi.string().allow('')).optional(),
  additionalCharges: Joi.number().min(0).optional(),
  pricingUnit: Joi.string().valid('', 'PER_BOOKING', 'PER_GUEST', 'PER_NIGHT', 'PER_ROOM').optional(),
  maxGuests: Joi.number().integer().min(1).max(20).optional(),
  maxRooms: Joi.number().integer().min(1).max(10).optional(),
  maxNights: Joi.number().integer().min(1).max(90).optional(),
  currency: Joi.string().trim().uppercase().optional(),
  processingTime: Joi.string().trim().max(100).allow('').optional(),
  limitations: Joi.string().trim().max(500).allow('').optional(),
  features: Joi.array().items(Joi.string().trim()).optional(),
  displayOrder: Joi.number().integer().optional(),
  isConfigured: Joi.boolean().optional(),
  status: Joi.string().valid('ACTIVE', 'INACTIVE').optional(),
  isActive: Joi.boolean().optional()
}).options({ stripUnknown: true });

router.post('/requests/quote', quoteHotelRequest);
router.post('/requests', authenticate, requireHostedTestAccessIfEnabled, createHotelRequest);
router.get('/requests/my', authenticate, getMyHotelRequests);
router.get('/requests', authenticate, authorize(ROLES.ADMIN), getAllHotelRequests);

router.get('/', getAllHotelServices);
router.get('/:idOrSlug', getHotelServiceById);
router.post('/', authenticate, authorize(ROLES.ADMIN), validate(hotelServiceWriteSchema), createHotelService);
router.put('/:id', authenticate, authorize(ROLES.ADMIN), validate(hotelServiceWriteSchema), updateHotelService);
router.delete('/:id', authenticate, authorize(ROLES.ADMIN), deleteHotelService);

export default router;
