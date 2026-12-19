import mongoose from 'mongoose';
import { SiteSettings } from '../models/SiteSettings.js';
import env from '../config/environment.js';
import { ApiError } from '../utils/apiError.js';
import { auditService } from './audit.service.js';
import { AUDIT_ACTIONS, AUDIT_ENTITIES } from '../constants/statuses.js';
import { publicCache } from '../utils/publicCache.js';
import {
  DEFAULT_BUSINESS_INFO,
  DEFAULT_LEGAL_POLICIES,
  DEFAULT_SITE_SETTINGS
} from '../constants/legalDefaults.js';

export const POLICY_KEYS = ['privacyPolicy', 'termsAndConditions', 'refundPolicy', 'disclaimer'];

/**
 * Strips potentially dangerous HTML, scripts, event handlers, or URI schemes from admin-entered
 * business and legal text so rendered policies never suffer from stored XSS.
 */
export function sanitizeLegalPlainText(value = '') {
  return String(value || '')
    .replace(/\u0000/g, '')
    .replace(/<script[\s\S]*?>[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?>[\s\S]*?<\/style>/gi, '')
    .replace(/<\/?[^>]+(>|$)/g, '')
    .replace(/\b(javascript|vbscript|data):/gi, '')
    .replace(/\bon[a-z]+\s*=/gi, '')
    .trim();
}

function sanitizeBusinessInfo(input = {}) {
  return {
    legalName: sanitizeLegalPlainText(input.legalName || DEFAULT_BUSINESS_INFO.legalName),
    proprietorName: sanitizeLegalPlainText(input.proprietorName || ''),
    email: sanitizeLegalPlainText(input.email || DEFAULT_BUSINESS_INFO.email),
    phone: sanitizeLegalPlainText(input.phone || ''),
    whatsapp: sanitizeLegalPlainText(input.whatsapp || ''),
    address: sanitizeLegalPlainText(input.address || ''),
    supportHours: sanitizeLegalPlainText(input.supportHours || DEFAULT_BUSINESS_INFO.supportHours),
    grievanceContactName: sanitizeLegalPlainText(input.grievanceContactName || ''),
    grievanceEmail: sanitizeLegalPlainText(input.grievanceEmail || input.email || DEFAULT_BUSINESS_INFO.grievanceEmail),
    grievancePhone: sanitizeLegalPlainText(input.grievancePhone || ''),
    grievanceAddress: sanitizeLegalPlainText(input.grievanceAddress || '')
  };
}

function sanitizePolicyPayload(input = {}, fallback = {}) {
  const sections = Array.isArray(input.sections)
    ? input.sections
        .map((s) => ({
          heading: sanitizeLegalPlainText(s?.heading || ''),
          body: sanitizeLegalPlainText(s?.body || '')
        }))
        .filter((s) => s.heading && s.body)
    : [];

  return {
    title: sanitizeLegalPlainText(input.title || fallback.title || ''),
    version: sanitizeLegalPlainText(input.version || fallback.version || '1.0'),
    status: input.status === 'PUBLISHED' ? 'PUBLISHED' : 'DRAFT',
    isApproved: input.status === 'PUBLISHED' ? input.isApproved !== false : Boolean(input.isApproved),
    effectiveDate: sanitizeLegalPlainText(input.effectiveDate || fallback.effectiveDate || ''),
    notice: sanitizeLegalPlainText(input.notice || fallback.notice || ''),
    sections
  };
}

function buildPublicPolicyView(policyKey, container) {
  const fallback = DEFAULT_LEGAL_POLICIES[policyKey];
  const pub = container?.published;
  if (pub && pub.status === 'PUBLISHED' && Array.isArray(pub.sections) && pub.sections.length > 0) {
    return {
      key: policyKey,
      title: pub.title || fallback.title,
      version: pub.version || '1.0',
      status: 'PUBLISHED',
      isApproved: Boolean(pub.isApproved ?? true),
      effectiveDate: pub.effectiveDate || '',
      notice: pub.notice || '',
      sections: pub.sections,
      publishedAt: pub.publishedAt || null
    };
  }
  // Never expose unpublished draft edits stored in DB to public customers
  return {
    ...fallback,
    status: 'DRAFT',
    isApproved: false
  };
}

function computeLaunchReadinessBlockers({ businessInfo, legalPolicies }) {
  const blockers = [];
  if (!businessInfo?.proprietorName) blockers.push('Business proprietor/authorized representative name not configured');
  if (!businessInfo?.phone) blockers.push('Business support phone number not configured');
  if (!businessInfo?.address) blockers.push('Registered business address not configured');
  for (const key of POLICY_KEYS) {
    const pub = legalPolicies?.[key]?.published;
    if (!pub || pub.status !== 'PUBLISHED') {
      blockers.push(`${DEFAULT_LEGAL_POLICIES[key].title} is still in DRAFT / pending owner approval`);
    }
  }
  return blockers;
}

class SiteSettingsService {
  async _loadSettingsDocSafe() {
    if (mongoose.connection.readyState !== 1) {
      return null;
    }
    try {
      return await SiteSettings.findOne({ key: 'default' }).lean();
    } catch {
      return null;
    }
  }

  /**
   * Public read-only endpoint payload (cached safely, never leaks unpublished drafts, falls back to built-in defaults before Atlas migration)
   */
  async getPublicSettings() {
    return publicCache.getOrFetch('siteSettings', { scope: 'public' }, async () => {
      const doc = await this._loadSettingsDocSafe();
      const businessInfo = sanitizeBusinessInfo(doc?.businessInfo || DEFAULT_SITE_SETTINGS.businessInfo);
      const legalPolicies = {};
      for (const key of POLICY_KEYS) {
        legalPolicies[key] = buildPublicPolicyView(key, doc?.legalPolicies?.[key]);
      }
      const readinessBlockers = computeLaunchReadinessBlockers({
        businessInfo,
        legalPolicies: doc?.legalPolicies || {}
      });

      return {
        source: doc ? 'database' : 'default_fallback',
        businessInfo,
        legalPolicies,
        commercialReady: readinessBlockers.length === 0,
        pendingPolicyApprovals: POLICY_KEYS.filter((k) => legalPolicies[k].status !== 'PUBLISHED')
      };
    });
  }

  /**
   * Admin full settings payload including unpublished drafts and commercial launch checklist
   */
  async getAdminSettings() {
    const doc = await this._loadSettingsDocSafe();
    const businessInfo = sanitizeBusinessInfo(doc?.businessInfo || DEFAULT_SITE_SETTINGS.businessInfo);
    const legalPolicies = {};
    for (const key of POLICY_KEYS) {
      const fallback = DEFAULT_LEGAL_POLICIES[key];
      const dbContainer = doc?.legalPolicies?.[key];
      const hasDraft = dbContainer?.draft && Array.isArray(dbContainer.draft.sections) && dbContainer.draft.sections.length > 0;
      const hasPublished = dbContainer?.published && Array.isArray(dbContainer.published.sections) && dbContainer.published.sections.length > 0;
      legalPolicies[key] = {
        key,
        draft: hasDraft
          ? {
              ...fallback,
              ...dbContainer.draft,
              status: 'DRAFT'
            }
          : { ...fallback, status: 'DRAFT' },
        published: hasPublished
          ? {
              ...dbContainer.published,
              status: 'PUBLISHED'
            }
          : null
      };
    }

    const readinessBlockers = computeLaunchReadinessBlockers({
      businessInfo,
      legalPolicies: doc?.legalPolicies || {}
    });

    return {
      persistedInDatabase: Boolean(doc),
      businessInfo,
      legalPolicies,
      readinessBlockers,
      commercialReady: readinessBlockers.length === 0
    };
  }

  async updateBusinessInfo(payload, req = null) {
    const sanitized = sanitizeBusinessInfo(payload);
    let doc = await SiteSettings.findOne({ key: 'default' });
    const previous = doc ? doc.businessInfo : DEFAULT_BUSINESS_INFO;
    if (!doc) {
      doc = new SiteSettings({ key: 'default' });
    }
    doc.businessInfo = sanitized;
    doc.updatedBy = req?.user?.email || 'Admin';
    await doc.save();

    publicCache.invalidateNamespace('siteSettings');
    await auditService.log({
      action: AUDIT_ACTIONS.UPDATE,
      entity: AUDIT_ENTITIES.SITE_SETTINGS,
      entityId: doc._id,
      previousValues: previous,
      newValues: sanitized,
      req
    });

    return this.getAdminSettings();
  }

  async updateLegalPolicy(policyKey, payload, req = null) {
    if (!POLICY_KEYS.includes(policyKey)) {
      throw ApiError.badRequest(`Unsupported legal policy key '${policyKey}'.`);
    }
    const sanitized = sanitizePolicyPayload(payload, DEFAULT_LEGAL_POLICIES[policyKey]);
    if (sanitized.sections.length === 0) {
      throw ApiError.badRequest('Legal policy must contain at least one valid section.');
    }

    let doc = await SiteSettings.findOne({ key: 'default' });
    if (!doc) {
      doc = new SiteSettings({ key: 'default', businessInfo: sanitizeBusinessInfo(DEFAULT_BUSINESS_INFO) });
    }
    const editor = req?.user?.email || 'Admin';
    const existingContainer = doc.legalPolicies?.[policyKey] || {};
    const prevSnapshot = existingContainer?.draft || null;

    const draftRecord = {
      ...sanitized,
      status: 'DRAFT',
      updatedAt: new Date(),
      updatedBy: editor
    };

    const nextContainer = {
      draft: draftRecord,
      published:
        sanitized.status === 'PUBLISHED'
          ? {
              ...sanitized,
              status: 'PUBLISHED',
              isApproved: true,
              publishedAt: new Date(),
              publishedBy: editor
            }
          : existingContainer.published || null
    };

    doc.legalPolicies = doc.legalPolicies || {};
    doc.legalPolicies[policyKey] = nextContainer;
    doc.markModified('legalPolicies');
    doc.updatedBy = editor;
    await doc.save();

    publicCache.invalidateNamespace('siteSettings');
    await auditService.log({
      action: AUDIT_ACTIONS.UPDATE,
      entity: AUDIT_ENTITIES.LEGAL_POLICY,
      entityId: `${doc._id}:${policyKey}`,
      previousValues: prevSnapshot ? { version: prevSnapshot.version, status: prevSnapshot.status } : null,
      newValues: { policyKey, version: sanitized.version, status: sanitized.status },
      req
    });

    return this.getAdminSettings();
  }

  /**
   * Returns current authoritative policy versions & statuses from live public settings (never trusting client strings).
   */
  async getAuthoritativePolicyVersions() {
    const pub = await this.getPublicSettings();
    const policies = pub?.legalPolicies || {};
    return {
      termsVersion: String(policies.termsAndConditions?.version || '1.0-draft'),
      termsStatus: policies.termsAndConditions?.status || 'DRAFT',
      privacyVersion: String(policies.privacyPolicy?.version || '1.0-draft'),
      privacyStatus: policies.privacyPolicy?.status || 'DRAFT',
      refundVersion: String(policies.refundPolicy?.version || '1.0-draft'),
      refundStatus: policies.refundPolicy?.status || 'DRAFT',
      disclaimerVersion: String(policies.disclaimer?.version || '1.0-draft'),
      disclaimerStatus: policies.disclaimer?.status || 'DRAFT',
      commercialReady: Boolean(pub?.commercialReady),
      pendingPolicyApprovals: Array.isArray(pub?.pendingPolicyApprovals) ? pub.pendingPolicyApprovals : []
    };
  }

  /**
   * Blocks unrestricted commercial production checkout when mandatory legal policies or business disclosures
   * remain unpublished/incomplete, while preserving restricted owner testing (`HOSTED_TEST_MODE=true`) and development.
   */
  async assertCommercialLegalReadiness() {
    const policyInfo = await this.getAuthoritativePolicyVersions();
    const isUnrestrictedProduction = env.NODE_ENV === 'production' && !env.HOSTED_TEST_MODE;
    if (isUnrestrictedProduction && !policyInfo.commercialReady) {
      throw ApiError.serviceUnavailable(
        'Public checkout is temporarily disabled while legal policies and business disclosures are awaiting final publication.',
        [
          {
            code: 'LEGAL_POLICIES_UNPUBLISHED',
            pendingPolicies: policyInfo.pendingPolicyApprovals
          }
        ]
      );
    }
    return {
      ...policyInfo,
      isUnrestrictedProduction
    };
  }
}

export const siteSettingsService = new SiteSettingsService();
export default siteSettingsService;
