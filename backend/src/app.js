import express from 'express';
import morgan from 'morgan';
import cookieParser from 'cookie-parser';
import {
  configureSecurity,
  sanitizeDangerousKeysMiddleware,
  requireCsrfProtection,
  noStoreSensitiveResponses,
  gzipResponseMiddleware
} from './middleware/security.middleware.js';
import { requestMetricsMiddleware } from './utils/metrics.js';
import { standardLimiter } from './middleware/rateLimiter.middleware.js';
import { errorHandler, notFoundHandler } from './middleware/error.middleware.js';
import apiV1Router from './routes/index.js';
import { env } from './config/environment.js';

export function createApp() {
  const app = express();

  // Configure reverse proxy trust for accurate client IP resolution behind Cloudflare/Render/Nginx
  if (env.NODE_ENV === 'production' || process.env.TRUST_PROXY === 'true' || process.env.TRUST_PROXY === '1') {
    app.set('trust proxy', 1);
  }

  // 0. Request correlation ID & lightweight bounded metrics
  app.use(requestMetricsMiddleware);

  // 1. Structured HTTP logging
  if (env.NODE_ENV !== 'test') {
    app.use(morgan(env.NODE_ENV === 'production' ? 'combined' : 'dev'));
  }

  // 2. Security Middleware (Helmet + CORS + No-Store sensitive caching headers + JSON gzip)
  configureSecurity(app);
  app.use(noStoreSensitiveResponses);
  app.use(gzipResponseMiddleware);

  // 2.1 Cookie Parser (HttpOnly refresh token parsing)
  app.use(cookieParser());

  // 3. Body Parsers with Raw Body Capture for Payment Webhooks
  app.use(
    express.json({
      limit: '10mb',
      verify: (req, _, buf) => {
        req.rawBody = buf.toString('utf8');
      }
    })
  );
  app.use(express.urlencoded({ extended: true, limit: '10mb' }));

  // 3.1 Prototype Pollution & NoSQL Operator Sanitization + CSRF Protection
  app.use(sanitizeDangerousKeysMiddleware);
  app.use(requireCsrfProtection);

  // 4. Rate Limiting (exempt cryptographic signed Razorpay webhook delivery)
  app.use('/api', (req, res, next) => {
    if (req.originalUrl?.startsWith('/api/v1/payments/webhook')) {
      return next();
    }
    return standardLimiter(req, res, next);
  });

  // 5. Versioned API Routes
  app.use('/api/v1', apiV1Router);

  // Root redirect/status
  app.get('/', (req, res) => {
    res.json({
      name: 'Nimufly Visa Platform API',
      status: 'ONLINE',
      version: '1.0.0',
      docs: '/api/v1/health'
    });
  });

  // 6. Centralized Error Handling
  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

export default createApp;
