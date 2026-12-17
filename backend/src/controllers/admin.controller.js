import { Application } from '../models/Application.js';
import { Visa } from '../models/Visa.js';
import { Country } from '../models/Country.js';
import { User } from '../models/User.js';
import { DocumentationRequest } from '../models/DocumentationRequest.js';
import { DummyTicketRequest } from '../models/DummyTicketRequest.js';
import { ContactRequest } from '../models/ContactRequest.js';
import { auditService } from '../services/audit.service.js';
import { storageService } from '../services/storage.service.js';
import { metricsCollector } from '../utils/metrics.js';
import { publicCache } from '../utils/publicCache.js';
import { passportOcrService } from '../services/passportOcr.service.js';
import { isDatabaseConnected } from '../config/database.js';
import { ApiResponse } from '../utils/apiResponse.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { ApiError } from '../utils/apiError.js';

export const getDashboardStats = asyncHandler(async (req, res) => {
  const [
    totalApplications,
    pendingReviewApplications,
    approvedApplications,
    totalVisas,
    totalCountries,
    totalUsers,
    totalDocumentationRequests,
    pendingDocumentationRequests,
    totalFlightRequests,
    pendingFlightRequests,
    openSupportRequests
  ] = await Promise.all([
    Application.countDocuments({ isDeleted: false }),
    Application.countDocuments({
      status: { $in: ['APPLICATION_RECEIVED', 'DOCUMENTS_UNDER_REVIEW', 'PROCESSING', 'ADDITIONAL_INFORMATION_REQUIRED'] },
      $or: [
        { governmentPaymentStatus: { $in: ['SUCCESS', 'NO_PAYMENT_REQUIRED'] } },
        { paymentStatus: { $in: ['SUCCESS', 'NO_PAYMENT_REQUIRED'] } }
      ],
      isDeleted: false
    }),
    Application.countDocuments({ status: { $in: ['APPROVED', 'VISA_ISSUED'] }, isDeleted: false }),
    Visa.countDocuments({ isDeleted: false }),
    Country.countDocuments({ isDeleted: false }),
    User.countDocuments(),
    DocumentationRequest.countDocuments({ isDeleted: false }),
    DocumentationRequest.countDocuments({ status: { $in: ['IN_REVIEW', 'PROCESSING', 'ACTION_REQUIRED', 'PENDING'] }, isDeleted: false }),
    DummyTicketRequest.countDocuments({ isDeleted: false }),
    DummyTicketRequest.countDocuments({ status: { $in: ['In Progress', 'Under Review', 'Processing', 'ACTION_REQUIRED', 'New'] }, isDeleted: false }),
    ContactRequest.countDocuments({ status: { $in: ['NEW', 'IN_PROGRESS'] }, isDeleted: false })
  ]);

  const stats = {
    applications: {
      total: totalApplications,
      pending: pendingReviewApplications,
      approved: approvedApplications
    },
    documentation: {
      total: totalDocumentationRequests,
      pending: pendingDocumentationRequests
    },
    flights: {
      total: totalFlightRequests,
      pending: pendingFlightRequests
    },
    support: {
      open: openSupportRequests
    },
    visas: { total: totalVisas },
    countries: { total: totalCountries },
    users: { total: totalUsers }
  };

  return ApiResponse.success(res, stats, 'Dashboard statistics retrieved');
});

export const getAuditLogs = asyncHandler(async (req, res) => {
  const { entity, entityId, limit } = req.query;
  const logs = await auditService.getAuditTrail({ entity, entityId, limit: parseInt(limit, 10) || 50 });
  return ApiResponse.success(res, logs, 'Audit logs retrieved');
});

export const getSystemMetrics = asyncHandler(async (req, res) => {
  const snapshot = metricsCollector.getSnapshot({
    cacheStats: publicCache.getStats(),
    ocrQueue: passportOcrService.getQueueStats(),
    dbConnected: isDatabaseConnected()
  });
  return ApiResponse.success(res, snapshot, 'Operational metrics retrieved');
});

export const uploadAdminImage = asyncHandler(async (req, res) => {
  if (!req.file) {
    throw ApiError.badRequest('No image file provided');
  }

  const allowedTypes = ['image/jpeg', 'image/png', 'image/webp'];
  if (!allowedTypes.includes(req.file.mimetype)) {
    throw ApiError.badRequest('Invalid image format. Supported formats: JPEG, PNG, WEBP.');
  }

  const uploaded = await storageService.uploadFile({
    buffer: req.file.buffer,
    originalFilename: req.file.originalname,
    mimeType: req.file.mimetype,
    folder: 'images'
  });

  const url = `/api/v1/media/${uploaded.storageKey}`;

  return ApiResponse.created(
    res,
    {
      url,
      storageKey: uploaded.storageKey,
      mimeType: uploaded.mimeType,
      fileSize: uploaded.fileSize
    },
    'Image uploaded successfully'
  );
});

export default {
  getDashboardStats,
  getAuditLogs,
  getSystemMetrics,
  uploadAdminImage
};

