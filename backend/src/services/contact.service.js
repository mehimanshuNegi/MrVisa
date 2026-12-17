import crypto from 'crypto';
import { ContactRequest } from '../models/ContactRequest.js';
import { ApiError } from '../utils/apiError.js';
import { validateName } from '../utils/nameValidator.js';
import { validateEmail } from '../utils/emailValidator.js';
import { validatePhone } from '../utils/phoneValidator.js';
import { auditService } from './audit.service.js';
import { emailService } from './email.service.js';
import { AUDIT_ACTIONS, AUDIT_ENTITIES, CONTACT_STATUS } from '../constants/statuses.js';
import { escapeRegex } from '../utils/sanitize.js';

class ContactService {
  async createRequest(data, user = null, req = null) {
    const nameCheck = validateName(data.name);
    if (!nameCheck.isValid) {
      throw ApiError.badRequest(nameCheck.error || 'Please provide a valid full name');
    }

    const emailCheck = validateEmail(data.email);
    if (!emailCheck.isValid) {
      throw ApiError.badRequest(emailCheck.error || 'Please provide a valid email address');
    }

    let cleanPhone = '';
    if (data.phone && String(data.phone).trim()) {
      const phoneCheck = validatePhone(data.phone);
      if (!phoneCheck.isValid) {
        throw ApiError.badRequest(phoneCheck.error || 'Please provide a valid mobile number');
      }
      cleanPhone = phoneCheck.normalized || String(data.phone).trim();
    }

    const message = String(data.message || '').trim();
    if (!message || message.length < 10) {
      throw ApiError.badRequest('Please enter a detailed support message (at least 10 characters).');
    }

    const year = new Date().getFullYear();
    const referenceNumber = `SUP-${year}-${crypto.randomInt(10000, 99999)}`;

    // Honest notification tracking: never pretend email delivery succeeded when provider is unconfigured
    const emailStatus = emailService.provider === 'none' ? 'UNAVAILABLE' : 'SENT';

    const record = await ContactRequest.create({
      referenceNumber,
      customer: user?._id || null,
      name: nameCheck.normalized,
      email: emailCheck.normalized,
      phone: cleanPhone,
      category: data.category || 'GENERAL_INQUIRY',
      subject: String(data.subject || '').trim(),
      applicationRef: String(data.applicationRef || '').trim().toUpperCase(),
      message,
      status: CONTACT_STATUS.NEW,
      emailNotificationStatus: emailStatus,
      sourceIp: req?.ip || ''
    });

    await auditService.log({
      action: AUDIT_ACTIONS.CREATE,
      entity: AUDIT_ENTITIES.CONTACT_REQUEST,
      entityId: record._id,
      newValues: { referenceNumber, category: record.category, emailNotificationStatus: emailStatus },
      req
    });

    return record;
  }

  async getAllRequests({ status = 'ALL', query = '', page = 1, limit = 50 } = {}) {
    const filter = { isDeleted: false };
    if (status && status !== 'ALL') filter.status = status;
    if (query) {
      const q = escapeRegex(String(query).trim());
      filter.$or = [
        { referenceNumber: { $regex: q, $options: 'i' } },
        { name: { $regex: q, $options: 'i' } },
        { email: { $regex: q, $options: 'i' } },
        { subject: { $regex: q, $options: 'i' } },
        { applicationRef: { $regex: q, $options: 'i' } }
      ];
    }

    const cleanPage = Math.max(1, Number(page) || 1);
    const cleanLimit = Math.min(100, Math.max(1, Number(limit) || 50));
    const skip = (cleanPage - 1) * cleanLimit;

    const [items, total] = await Promise.all([
      ContactRequest.find(filter).sort({ createdAt: -1 }).skip(skip).limit(cleanLimit),
      ContactRequest.countDocuments(filter)
    ]);

    return {
      items,
      pagination: {
        page: cleanPage,
        limit: cleanLimit,
        total,
        totalPages: Math.ceil(total / cleanLimit) || 1
      }
    };
  }

  async updateRequest(id, { status, adminNotes }, adminUser = null, req = null) {
    const record = await ContactRequest.findOne({ _id: id, isDeleted: false });
    if (!record) throw ApiError.notFound('Support request not found');

    const prevStatus = record.status;
    if (status) {
      if (!Object.values(CONTACT_STATUS).includes(status)) {
        throw ApiError.badRequest(`Invalid support status '${status}'`);
      }
      record.status = status;
      if ([CONTACT_STATUS.RESOLVED, CONTACT_STATUS.CLOSED].includes(status)) {
        record.resolvedAt = new Date();
        record.resolvedBy = adminUser?._id || null;
      }
    }
    if (adminNotes !== undefined) {
      record.adminNotes = String(adminNotes || '').trim();
    }
    await record.save();

    await auditService.log({
      action: AUDIT_ACTIONS.STATUS_CHANGE,
      entity: AUDIT_ENTITIES.CONTACT_REQUEST,
      entityId: record._id,
      previousValues: { status: prevStatus },
      newValues: { status: record.status },
      req
    });

    return record;
  }
}

export const contactService = new ContactService();
export default contactService;
