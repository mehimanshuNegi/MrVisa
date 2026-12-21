import { Router } from 'express';
import authRoutes from './auth.routes.js';
import countryRoutes from './country.routes.js';
import visaRoutes from './visa.routes.js';
import applicationRoutes from './application.routes.js';
import documentRoutes from './document.routes.js';
import paymentRoutes from './payment.routes.js';
import adminRoutes from './admin.routes.js';
import documentationRoutes from './documentation.routes.js';
import dummyTicketRoutes from './dummyTicket.routes.js';
import hotelRoutes from './hotel.routes.js';
import contactRoutes from './contact.routes.js';
import settingsRoutes from './settings.routes.js';
import notificationRoutes from './notification.routes.js';
import { getHealth, getOcrDiagnostics } from '../controllers/health.controller.js';
import { servePublicMedia } from '../controllers/media.controller.js';
import { authenticate, authorize } from '../middleware/auth.middleware.js';
import { ROLES } from '../constants/roles.js';

const apiV1Router = Router();

// Public Health Check & Admin-Protected OCR Diagnostics
apiV1Router.get('/health', getHealth);
apiV1Router.get('/health/ocr-diagnostics', authenticate, authorize(ROLES.ADMIN), getOcrDiagnostics);

// Public Media Stream Route
apiV1Router.get('/media/*', servePublicMedia);

// Core Resource Routes
apiV1Router.use('/auth', authRoutes);
apiV1Router.use('/user', authRoutes); // User profile compatibility alias
apiV1Router.use('/countries', countryRoutes);
apiV1Router.use('/visas', visaRoutes);
apiV1Router.use('/applications', applicationRoutes);
apiV1Router.use('/documents', documentRoutes);
apiV1Router.use('/payments', paymentRoutes);
apiV1Router.use('/admin', adminRoutes);

// Documentation, Flight, Hotel & Support Resource Routes
apiV1Router.use('/documentation-services', documentationRoutes);
apiV1Router.use('/dummy-ticket-services', dummyTicketRoutes);
apiV1Router.use('/dummy-tickets', dummyTicketRoutes); // Alias for clean URL access
apiV1Router.use('/hotel-services', hotelRoutes);
apiV1Router.use('/support', contactRoutes);
apiV1Router.use('/settings', settingsRoutes);
apiV1Router.use('/admin/notifications', notificationRoutes);

export default apiV1Router;
