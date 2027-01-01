import crypto from 'node:crypto';
import mongoose from 'mongoose';
import { NotificationTemplate } from '../models/NotificationTemplate.js';
import { NotificationSettings } from '../models/NotificationSettings.js';
import { NotificationLog } from '../models/NotificationLog.js';
import { Application } from '../models/Application.js';
import { DocumentationRequest } from '../models/DocumentationRequest.js';
import { DummyTicketRequest } from '../models/DummyTicketRequest.js';
import { Payment } from '../models/Payment.js';
import { User } from '../models/User.js';
import { auditService } from './audit.service.js';
import { emailService } from './email.service.js';
import { emailQuotaService } from './emailQuota.service.js';
import { smsService } from './sms.service.js';
import { env } from '../config/environment.js';
import { logger } from '../utils/logger.js';
import { ApiError } from '../utils/apiError.js';
import { AUDIT_ACTIONS, AUDIT_ENTITIES } from '../constants/statuses.js';
import {
  NOTIFICATION_EVENTS,
  NOTIFICATION_CHANNELS,
  NOTIFICATION_SERVICES,
  NOTIFICATION_DELIVERY_STATUS,
  DLT_APPROVAL_STATUS,
  ALLOWLISTED_TEMPLATE_VARS,
  EVENT_METADATA,
  DEFAULT_AUTOMATION_RULES,
  DEFAULT_NOTIFICATION_TEMPLATES,
  MANDATORY_SECURITY_COMMS,
  validateTemplatePlaceholders,
  sanitizeEmailHtml,
  renderSafeTemplateText,
  renderBrandedEmailHtml,
  maskRecipient,
  sanitizeFailureReason
} from '../constants/notifications.js';

const MAX_RETRY_ATTEMPTS = 3;
const RETRY_LEASE_MS = 60 * 1000;
const RETRY_BACKOFF_MS = [60 * 1000, 5 * 60 * 1000, 15 * 60 * 1000];
const DEFAULT_INSTANCE_ID = `worker_${process.pid}_${crypto.randomBytes(3).toString('hex')}`;

function isDbConnected() {
  return mongoose.connection?.readyState === 1;
}

function getClientAccountUrl(serviceType = 'VISA') {
  const base = String(env.CLIENT_URL || 'https://nimufly.vercel.app').split(',')[0].trim().replace(/\/+$/, '');
  if (serviceType === NOTIFICATION_SERVICES.DOCUMENTATION) return `${base}/account?tab=documentation`;
  if (serviceType === NOTIFICATION_SERVICES.DUMMY_TICKET) return `${base}/account`;
  return `${base}/account`;
}

function pickSafeVariables(raw = {}, serviceType = 'VISA') {
  const accountUrl = getClientAccountUrl(serviceType);
  const out = {};
  for (const key of ALLOWLISTED_TEMPLATE_VARS) {
    if (key === 'accountUrl') {
      out.accountUrl = /^https?:\/\//i.test(String(raw.accountUrl || '')) ? String(raw.accountUrl) : accountUrl;
    } else {
      out[key] = String(raw[key] ?? '').replace(/[\r\n]+/g, ' ').trim().slice(0, 120);
    }
  }
  return out;
}

function isTimeoutOrAmbiguousError(err) {
  const name = String(err?.name || '');
  const code = String(err?.code || '');
  const msg = String(err?.message || '').toLowerCase();
  return (
    name === 'AbortError' ||
    name === 'TimeoutError' ||
    code === 'ETIMEDOUT' ||
    code === 'ECONNRESET' ||
    msg.includes('timeout') ||
    msg.includes('aborted') ||
    msg.includes('socket hang up')
  );
}

/**
 * MSG91 SMS Provider Adapter (backend-only; requires approved DLT template & sender for live delivery).
 */
class Msg91SmsAdapter {
  getConfigStatus() {
    const hasAuthKey = Boolean(String(process.env.MSG91_AUTH_KEY || '').trim());
    const hasSenderId = Boolean(String(process.env.MSG91_SENDER_ID || '').trim());
    const configuredRoute = String(process.env.MSG91_ROUTE || '').trim();
    return {
      provider: 'MSG91',
      configured: hasAuthKey && hasSenderId,
      route: configuredRoute || 'flow-template-based',
      missingEnvVars: [
        ...(!hasAuthKey ? ['MSG91_AUTH_KEY'] : []),
        ...(!hasSenderId ? ['MSG91_SENDER_ID'] : [])
      ]
    };
  }

  async send({ phone, body, dltTemplateId, dltSenderId }) {
    const status = this.getConfigStatus();
    if (!status.configured) {
      return {
        status: NOTIFICATION_DELIVERY_STATUS.FAILED,
        isRetryable: false,
        provider: 'MSG91',
        failureReason: `MSG91 live SMS not configured (missing: ${status.missingEnvVars.join(', ')}).`
      };
    }
    if (!dltTemplateId || !body) {
      return {
        status: NOTIFICATION_DELIVERY_STATUS.FAILED,
        isRetryable: false,
        provider: 'MSG91',
        failureReason: 'Live SMS blocked: approved DLT template ID and content are required.'
      };
    }

    const digits = String(phone || '').replace(/\D/g, '');
    const normalizedMobile = digits.length === 10 ? `91${digits}` : digits;
    if (!/^\d{11,15}$/.test(normalizedMobile)) {
      return {
        status: NOTIFICATION_DELIVERY_STATUS.FAILED,
        isRetryable: false,
        provider: 'MSG91',
        failureReason: 'Recipient mobile number failed validation.'
      };
    }

    try {
      const res = await fetch('https://control.msg91.com/api/v5/flow/', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          authkey: String(process.env.MSG91_AUTH_KEY).trim()
        },
        body: JSON.stringify({
          template_id: String(dltTemplateId).trim(),
          sender: String(dltSenderId || process.env.MSG91_SENDER_ID).trim(),
          short_url: '0',
          recipients: [{ mobiles: normalizedMobile, message: body }]
        }),
        signal: AbortSignal.timeout(8000)
      });

      const data = await res.json().catch(() => ({}));
      if (res.status === 429) {
        return {
          status: NOTIFICATION_DELIVERY_STATUS.FAILED,
          isRetryable: true,
          provider: 'MSG91',
          failureReason: sanitizeFailureReason(data?.message || 'MSG91 rate limited (HTTP 429)')
        };
      }
      if (res.status >= 500) {
        // MSG91 Flow API does not guarantee idempotency across ambiguous 5xx responses — never auto-retry blindly.
        return {
          status: NOTIFICATION_DELIVERY_STATUS.UNCERTAIN,
          isRetryable: false,
          provider: 'MSG91',
          failureReason: sanitizeFailureReason(
            data?.message || `MSG91 HTTP ${res.status} — outcome uncertain; manual check required before retry.`
          )
        };
      }
      if (!res.ok || String(data?.type || '').toLowerCase() === 'error') {
        return {
          status: NOTIFICATION_DELIVERY_STATUS.FAILED,
          isRetryable: false,
          provider: 'MSG91',
          failureReason: sanitizeFailureReason(data?.message || `MSG91 rejected request (HTTP ${res.status})`)
        };
      }
      return {
        status: NOTIFICATION_DELIVERY_STATUS.SENT,
        isRetryable: false,
        provider: 'MSG91',
        providerMessageId: String(data?.request_id || data?.message || '').slice(0, 120)
      };
    } catch (err) {
      const uncertain = isTimeoutOrAmbiguousError(err);
      return {
        status: uncertain ? NOTIFICATION_DELIVERY_STATUS.UNCERTAIN : NOTIFICATION_DELIVERY_STATUS.FAILED,
        isRetryable: !uncertain,
        provider: 'MSG91',
        failureReason: sanitizeFailureReason(
          uncertain
            ? 'Provider request timed out; delivery outcome is uncertain and will not auto-retry.'
            : err?.message || 'MSG91 dispatch failed.'
        )
      };
    }
  }
}

/**
 * Resend Email Provider Adapter (reuses existing RESEND_API_KEY & EMAIL_FROM env vars).
 */
class ResendEmailAdapter {
  getConfigStatus() {
    const hasApiKey = Boolean(String(process.env.RESEND_API_KEY || '').trim());
    const fromAddr = String(process.env.EMAIL_FROM || env.EMAIL_FROM || 'NimuFly <notifications@updates.nimufly.com>').trim();
    const replyToAddr = String(process.env.EMAIL_REPLY_TO || env.EMAIL_REPLY_TO || 'support@nimufly.com').trim();
    return {
      provider: 'RESEND',
      configured: hasApiKey,
      fromConfigured: Boolean(String(process.env.EMAIL_FROM || '').trim()),
      from: fromAddr,
      replyTo: replyToAddr,
      dailyLimit: env.EMAIL_DAILY_LIMIT,
      monthlyLimit: env.EMAIL_MONTHLY_LIMIT,
      authReserveDaily: env.EMAIL_AUTH_RESERVE_DAILY,
      missingEnvVars: [
        ...(!hasApiKey ? ['RESEND_API_KEY'] : [])
      ]
    };
  }

  async send({ to, subject, html, text, idempotencyKey = '' }) {
    const status = this.getConfigStatus();
    if (!status.configured) {
      return {
        status: NOTIFICATION_DELIVERY_STATUS.FAILED,
        isRetryable: false,
        provider: 'RESEND',
        failureReason: 'Resend live email not configured (missing: RESEND_API_KEY).'
      };
    }
    const cleanTo = String(to || '').trim();
    if (!cleanTo || !/^\S+@\S+\.\S+$/.test(cleanTo)) {
      return {
        status: NOTIFICATION_DELIVERY_STATUS.FAILED,
        isRetryable: false,
        provider: 'RESEND',
        failureReason: 'Recipient email address failed validation.'
      };
    }

    const quota = await emailQuotaService.reserve({ priority: 'notification' });
    if (!quota.allowed) {
      return {
        status: NOTIFICATION_DELIVERY_STATUS.SKIPPED,
        isRetryable: false,
        provider: 'RESEND',
        failureReason: quota.reason || 'Notification email quota reached.'
      };
    }

    let res;
    try {
      res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${String(process.env.RESEND_API_KEY).trim()}`,
          ...(idempotencyKey ? { 'Idempotency-Key': String(idempotencyKey).slice(0, 128) } : {})
        },
        body: JSON.stringify({
          from: status.from,
          reply_to: status.replyTo,
          to: [cleanTo],
          subject,
          html,
          text
        }),
        signal: AbortSignal.timeout(8000)
      });

      const data = await res.json().catch(() => ({}));
      if (res.status === 429) {
        await emailQuotaService.release(quota.reservation);
        return {
          status: NOTIFICATION_DELIVERY_STATUS.FAILED,
          isRetryable: true,
          provider: 'RESEND',
          failureReason: sanitizeFailureReason(data?.message || 'Resend rate limited (HTTP 429)')
        };
      }
      if (res.status >= 500) {
        // Keep quota slot consumed on ambiguous 5xx outcomes where Resend may have sent the message
        return {
          status: NOTIFICATION_DELIVERY_STATUS.UNCERTAIN,
          isRetryable: false,
          provider: 'RESEND',
          failureReason: sanitizeFailureReason(
            data?.message || `Resend HTTP ${res.status} — outcome uncertain; manual check required before retry.`
          )
        };
      }
      if (!res.ok) {
        await emailQuotaService.release(quota.reservation);
        return {
          status: NOTIFICATION_DELIVERY_STATUS.FAILED,
          isRetryable: false,
          provider: 'RESEND',
          failureReason: sanitizeFailureReason(data?.message || `Resend rejected request (HTTP ${res.status})`)
        };
      }
      return {
        status: NOTIFICATION_DELIVERY_STATUS.SENT,
        isRetryable: false,
        provider: 'RESEND',
        providerMessageId: String(data?.id || '').slice(0, 120)
      };
    } catch (err) {
      const uncertain = isTimeoutOrAmbiguousError(err);
      if (!uncertain) {
        await emailQuotaService.release(quota.reservation);
      }
      return {
        status: uncertain ? NOTIFICATION_DELIVERY_STATUS.UNCERTAIN : NOTIFICATION_DELIVERY_STATUS.FAILED,
        isRetryable: !uncertain,
        provider: 'RESEND',
        failureReason: sanitizeFailureReason(
          uncertain
            ? 'Provider request timed out; delivery outcome is uncertain and will not auto-retry.'
            : err?.message || 'Resend dispatch failed.'
        )
      };
    }
  }
}

class NotificationService {
  constructor() {
    this.smsAdapter = new Msg91SmsAdapter();
    this.emailAdapter = new ResendEmailAdapter();
  }

  _buildIdempotencyKey({ event, resourceType, resourceId, channel, contextKey = '' }) {
    const raw = [event, resourceType, resourceId, channel, contextKey || 'default'].join(':');
    return crypto.createHash('sha256').update(raw).digest('hex');
  }

  isLiveEnvironmentAuthorized() {
    return env.NOTIFICATION_ALLOW_LIVE_DELIVERY === true;
  }

  async getEmailQuotaUsage(now = new Date()) {
    return emailQuotaService.getUsage(now);
  }

  getProviderStatus() {
    const sms = this.smsAdapter.getConfigStatus();
    const email = this.emailAdapter.getConfigStatus();
    const envMode = String(env.NOTIFICATION_DELIVERY_MODE || 'LIVE').toUpperCase();
    const liveEnvAuthorized = Boolean(env.NOTIFICATION_ALLOW_LIVE_DELIVERY);
    const smsEnabled = Boolean(env.SMS_ENABLED);
    return {
      envDefaultMode: envMode === 'LIVE' ? 'LIVE' : 'SIMULATION',
      liveEnvAuthorized,
      liveDeliveryPermitted: liveEnvAuthorized,
      smsEnabled,
      sms: {
        ...sms,
        enabled: smsEnabled,
        futureScope: true,
        otpProviderActive: Boolean(smsEnabled && smsService.isConfigured())
      },
      email: {
        ...email,
        authProviderActive: emailService.provider !== 'none'
      }
    };
  }

  async _getSettingsDoc() {
    const fallback = {
      key: 'default',
      deliveryMode: this.isLiveEnvironmentAuthorized() ? 'LIVE' : 'SIMULATION',
      automationRules: DEFAULT_AUTOMATION_RULES.map((r) => ({
        event: r.event,
        emailEnabled: r.emailEnabled,
        smsEnabled: false
      }))
    };

    if (!isDbConnected()) return fallback;
    try {
      const doc = await NotificationSettings.findOne({ key: 'default' }).lean();
      if (!doc) return fallback;
      const ruleMap = new Map((doc.automationRules || []).map((r) => [r.event, r]));
      return {
        ...doc,
        deliveryMode: doc.deliveryMode === 'LIVE' ? 'LIVE' : 'SIMULATION',
        automationRules: DEFAULT_AUTOMATION_RULES.map((def) => {
          const saved = ruleMap.get(def.event);
          return {
            event: def.event,
            emailEnabled: saved ? Boolean(saved.emailEnabled) : def.emailEnabled,
            smsEnabled: env.SMS_ENABLED ? (saved ? Boolean(saved.smsEnabled) : def.smsEnabled) : false
          };
        })
      };
    } catch {
      return fallback;
    }
  }

  async _resolveTemplate({ event, serviceType = NOTIFICATION_SERVICES.ALL, channel }) {
    const defaultTpl =
      DEFAULT_NOTIFICATION_TEMPLATES.find(
        (t) => t.event === event && t.channel === channel && t.serviceType === NOTIFICATION_SERVICES.ALL
      ) || null;

    if (!isDbConnected()) return defaultTpl;
    try {
      const specific = serviceType && serviceType !== NOTIFICATION_SERVICES.ALL
        ? await NotificationTemplate.findOne({ event, serviceType, channel }).lean()
        : null;
      if (specific) return specific;
      const shared = await NotificationTemplate.findOne({
        event,
        serviceType: NOTIFICATION_SERVICES.ALL,
        channel
      }).lean();
      return shared || defaultTpl;
    } catch {
      return defaultTpl;
    }
  }

  _computeEffectiveDeliveryMode(settings, snapshotMode = null) {
    // Never replay simulated historical notifications as live messages
    if (snapshotMode === 'SIMULATION') return 'SIMULATION';
    // Hosted-testing mode and missing env authorization MUST stay SIMULATION (fail closed)
    if (!this.isLiveEnvironmentAuthorized()) return 'SIMULATION';
    if (settings?.deliveryMode !== 'LIVE') return 'SIMULATION';
    return 'LIVE';
  }

  async _executeAttempt({ logDoc, template, recipientRaw, safeVars, isLiveMode }) {
    const { event, channel, applicationRef } = logDoc;
    const recipientMasked = logDoc.recipientMasked || maskRecipient(channel, recipientRaw);

    if (!isLiveMode) {
      logger.info(`[NotificationService:SIMULATED] ${channel} ${event} ref=${applicationRef} to=${recipientMasked}`);
      return {
        status: NOTIFICATION_DELIVERY_STATUS.SIMULATED,
        isRetryable: false,
        provider: 'SIMULATION',
        providerMessageId: `sim_${crypto.randomBytes(6).toString('hex')}`
      };
    }

    if (channel === NOTIFICATION_CHANNELS.EMAIL) {
      // Atomic slot reservation & reserve-buffer enforcement happen inside emailAdapter.send() via EmailQuotaService.
      const subject = renderSafeTemplateText(template.emailSubject, safeVars);
      const html = renderBrandedEmailHtml({
        heading: template.emailHeading || EVENT_METADATA[event]?.label || 'NimuFly Update',
        bodyHtml: template.emailBodyHtml,
        variables: safeVars,
        accountUrl: safeVars.accountUrl
      });
      const text = `${renderSafeTemplateText(template.emailHeading || '', safeVars)} — ${renderSafeTemplateText(
        String(template.emailBodyHtml || '').replace(/<[^>]+>/g, ' '),
        safeVars
      )} View in account: ${safeVars.accountUrl}`;
      return this.emailAdapter.send({
        to: recipientRaw,
        subject,
        html,
        text,
        idempotencyKey: logDoc?.idempotencyKey || ''
      });
    }

    // Live SMS strictly requires approved DLT content + template ID + sender ID
    if (
      template.dltApprovalStatus !== DLT_APPROVAL_STATUS.APPROVED ||
      !template.smsApprovedContent ||
      !template.dltTemplateId
    ) {
      return {
        status: NOTIFICATION_DELIVERY_STATUS.FAILED,
        isRetryable: false,
        provider: 'MSG91',
        failureReason: 'Live SMS blocked: template lacks approved DLT content or template ID.'
      };
    }

    const body = renderSafeTemplateText(template.smsApprovedContent, safeVars);
    return this.smsAdapter.send({
      phone: recipientRaw,
      body,
      dltTemplateId: template.dltTemplateId,
      dltSenderId: template.dltSenderId
    });
  }

  _nextBackoffDate(attemptCount) {
    const idx = Math.max(0, Math.min(RETRY_BACKOFF_MS.length - 1, attemptCount - 1));
    return new Date(Date.now() + RETRY_BACKOFF_MS[idx]);
  }

  /**
   * Central choke-point guard ensuring historical hosted-test accounts and orders tied solely
   * to MOCK/synthetic test payments can NEVER trigger live customer notifications via ANY event
   * or admin action in production, while leaving all historical records completely intact.
   */
  async _isHistoricalTestOrMockResource({ resourceType = '', resourceId = '' }) {
    if (!isDbConnected() || !resourceId || !mongoose.Types.ObjectId.isValid(resourceId)) {
      return { blocked: false, reason: '' };
    }
    const cleanType = String(resourceType || '').toUpperCase();
    try {
      let customerId = null;
      let linkField = '';
      if (cleanType === 'APPLICATION') {
        const doc = await Application.findById(resourceId).select('customer').lean();
        customerId = doc?.customer || null;
        linkField = 'application';
      } else if (cleanType === 'DOCUMENTATION_REQUEST') {
        const doc = await DocumentationRequest.findById(resourceId).select('customer').lean();
        customerId = doc?.customer || null;
        linkField = 'documentationRequest';
      } else if (cleanType === 'DUMMY_TICKET_REQUEST') {
        const doc = await DummyTicketRequest.findById(resourceId).select('customer').lean();
        customerId = doc?.customer || null;
        linkField = 'dummyTicketRequest';
      }

      if (customerId) {
        const owner = await User.findById(customerId).select('isHostedTestAccount').lean();
        if (owner?.isHostedTestAccount === true) {
          return {
            blocked: true,
            reason: 'Historical hosted-testing account order; real notifications suppressed.'
          };
        }
      }

      if (env.NODE_ENV === 'production' && linkField) {
        const [hasMockPayment, hasLiveRazorpayPayment] = await Promise.all([
          Payment.exists({
            [linkField]: resourceId,
            $or: [
              { paymentProvider: 'MOCK' },
              { providerOrderId: /^order_mock_/ },
              { 'metadata.isTestPayment': true }
            ]
          }),
          Payment.exists({
            [linkField]: resourceId,
            paymentProvider: 'RAZORPAY',
            status: 'SUCCESS',
            providerOrderId: { $not: /^order_mock_/ },
            'metadata.isTestPayment': { $ne: true }
          })
        ]);
        if (hasMockPayment && !hasLiveRazorpayPayment) {
          return {
            blocked: true,
            reason: 'Order associated with historical MOCK/test payment; real notifications suppressed.'
          };
        }
      }
    } catch (err) {
      logger.warn('[NotificationService] Historical test-resource guard check notice:', err?.message);
    }
    return { blocked: false, reason: '' };
  }

  async _deliverSingleChannel({
    event,
    serviceType,
    channel,
    resourceType,
    resourceId,
    applicationRef,
    recipientRaw,
    variables,
    contextKey = '',
    existingLog = null
  }) {
    // Hard-disable active SMS notification dispatch while SMS_ENABLED is false (future scope)
    if (channel === NOTIFICATION_CHANNELS.SMS && !env.SMS_ENABLED) {
      return { skipped: true, reason: 'SMS delivery is disabled (retained for future scope).' };
    }

    // Block real notifications for historical hosted-testing accounts or MOCK/test-payment orders across ALL events & admin actions
    const testGuard = await this._isHistoricalTestOrMockResource({ resourceType, resourceId });
    if (testGuard.blocked) {
      return { skipped: true, reason: testGuard.reason };
    }

    const settings = await this._getSettingsDoc();
    const rule = settings.automationRules.find((r) => r.event === event);
    const channelEnabled = channel === NOTIFICATION_CHANNELS.EMAIL
      ? (rule ? rule.emailEnabled : EVENT_METADATA[event]?.defaultEmail ?? true)
      : (rule ? rule.smsEnabled : EVENT_METADATA[event]?.defaultSms ?? false);

    if (!existingLog && !channelEnabled) {
      return { skipped: true, reason: 'Channel disabled by automation rule.' };
    }

    const template = await this._resolveTemplate({ event, serviceType, channel });
    if (!template || template.isEnabled === false) {
      return { skipped: true, reason: 'Template disabled.' };
    }

    const recipientMasked = maskRecipient(channel, recipientRaw);
    if (!recipientRaw) {
      return { skipped: true, reason: `No ${channel.toLowerCase()} recipient available.` };
    }

    const safeVars = pickSafeVariables(variables, serviceType);
    const effectiveMode = this._computeEffectiveDeliveryMode(settings, existingLog?.deliveryModeSnapshot || null);
    const isLiveMode = effectiveMode === 'LIVE';
    const idempotencyKey = existingLog?.idempotencyKey || this._buildIdempotencyKey({
      event,
      resourceType,
      resourceId,
      channel,
      contextKey
    });

    const now = new Date();
    const leaseUntil = new Date(now.getTime() + RETRY_LEASE_MS);
    let logDoc = existingLog;
    let claimedAttemptNumber = 1;

    // 1. Durable PENDING enqueue + atomic claim so concurrent requests/webhooks/instances never double-send
    if (!logDoc && isDbConnected()) {
      try {
        logDoc = await NotificationLog.create({
          idempotencyKey,
          event,
          serviceType: Object.values(NOTIFICATION_SERVICES).includes(serviceType)
            ? serviceType
            : NOTIFICATION_SERVICES.VISA,
          channel,
          resourceType: String(resourceType || ''),
          resourceId: String(resourceId || ''),
          applicationRef: String(applicationRef || ''),
          recipientMasked,
          provider: isLiveMode
            ? (channel === NOTIFICATION_CHANNELS.EMAIL ? 'RESEND' : 'MSG91')
            : 'SIMULATION',
          templateVersion: template.version || 1,
          dltTemplateIdUsed: channel === NOTIFICATION_CHANNELS.SMS && isLiveMode ? (template.dltTemplateId || '') : '',
          deliveryModeSnapshot: effectiveMode,
          status: NOTIFICATION_DELIVERY_STATUS.PENDING,
          attempts: 1,
          maxAttempts: MAX_RETRY_ATTEMPTS,
          lastAttemptAt: now,
          nextRetryAt: null,
          processingLockedUntil: leaseUntil,
          workerId: DEFAULT_INSTANCE_ID,
          safePayload: safeVars
        });
        claimedAttemptNumber = 1;
      } catch (err) {
        if (err?.code === 11000) {
          return { skipped: true, duplicate: true, reason: 'Duplicate notification prevented.' };
        }
        logger.warn('[NotificationService] Could not persist NotificationLog:', err?.message);
      }
    } else if (logDoc && isDbConnected()) {
      // Atomic lease acquisition for existing eligible log (prevents concurrent retries across instances)
      const claimed = await NotificationLog.findOneAndUpdate(
        {
          _id: logDoc._id,
          status: NOTIFICATION_DELIVERY_STATUS.FAILED,
          isRetryable: true,
          attempts: { $lt: MAX_RETRY_ATTEMPTS },
          $or: [
            { processingLockedUntil: null },
            { processingLockedUntil: { $exists: false } },
            { processingLockedUntil: { $lte: now } }
          ]
        },
        {
          $set: {
            processingLockedUntil: leaseUntil,
            workerId: DEFAULT_INSTANCE_ID,
            lastAttemptAt: now
          },
          $inc: { attempts: 1 }
        },
        { new: true }
      );
      if (!claimed) {
        return { skipped: true, reason: 'Notification already claimed or not eligible for retry.' };
      }
      logDoc = claimed;
      claimedAttemptNumber = claimed.attempts || 1;
    }

    const syntheticLog = logDoc || { event, channel, applicationRef, recipientMasked };
    const result = await this._executeAttempt({
      logDoc: syntheticLog,
      template,
      recipientRaw,
      safeVars,
      isLiveMode
    });

    if (logDoc && isDbConnected()) {
      const canRetryAgain =
        result.status === NOTIFICATION_DELIVERY_STATUS.FAILED &&
        Boolean(result.isRetryable) &&
        claimedAttemptNumber < (logDoc.maxAttempts || MAX_RETRY_ATTEMPTS);

      try {
        await NotificationLog.findByIdAndUpdate(logDoc._id, {
          $set: {
            status: result.status,
            provider: result.provider,
            providerMessageId: result.providerMessageId || '',
            failureReason: result.failureReason || '',
            isRetryable: canRetryAgain,
            nextRetryAt: canRetryAgain ? this._nextBackoffDate(claimedAttemptNumber) : null,
            processingLockedUntil: null,
            workerId: '',
            lastAttemptAt: new Date(),
            dltTemplateIdUsed: channel === NOTIFICATION_CHANNELS.SMS && isLiveMode
              ? (template.dltTemplateId || '')
              : ''
          }
        });
      } catch (updateErr) {
        logger.warn('[NotificationService] Failed to update NotificationLog:', updateErr?.message);
      }
    }

    return result;
  }

  /**
   * Lightweight MongoDB-backed retry queue processor (zero Redis / extra servers).
   * - Atomic findOneAndUpdate claim with lease prevents multi-instance duplicate sends.
   * - Reclaims crashed in-flight PENDING leases (attempts >= 1) as UNCERTAIN to prevent blind resend.
   * - Never replays SIMULATION snapshots as LIVE messages.
   * - Never retries UNCERTAIN outcomes.
   */
  async processRetryQueue({ batchSize = 10, now = new Date() } = {}) {
    if (!isDbConnected()) return { processed: 0, recoveredUncertain: 0, skipped: true };

    let recoveredUncertain = 0;
    try {
      const staleInFlight = await NotificationLog.updateMany(
        {
          status: NOTIFICATION_DELIVERY_STATUS.PENDING,
          attempts: { $gte: 1 },
          processingLockedUntil: { $ne: null, $lte: now }
        },
        {
          $set: {
            status: NOTIFICATION_DELIVERY_STATUS.UNCERTAIN,
            isRetryable: false,
            nextRetryAt: null,
            processingLockedUntil: null,
            workerId: '',
            failureReason: 'Worker lease expired during active send; marked UNCERTAIN to prevent duplicate delivery.'
          }
        }
      );
      recoveredUncertain = staleInFlight?.modifiedCount || 0;
    } catch (err) {
      logger.warn('[NotificationService] Stale lease recovery warning:', err?.message);
    }

    let processed = 0;
    const settings = await this._getSettingsDoc();
    const leaseUntil = new Date(now.getTime() + RETRY_LEASE_MS);

    for (let i = 0; i < batchSize; i++) {
      const claimed = await NotificationLog.findOneAndUpdate(
        {
          $or: [
            { status: NOTIFICATION_DELIVERY_STATUS.PENDING, attempts: 0, $and: [{ $or: [{ nextRetryAt: null }, { nextRetryAt: { $lte: now } }] }] },
            {
              status: NOTIFICATION_DELIVERY_STATUS.FAILED,
              isRetryable: true,
              attempts: { $lt: MAX_RETRY_ATTEMPTS },
              nextRetryAt: { $ne: null, $lte: now }
            }
          ],
          $and: [
            {
              $or: [
                { processingLockedUntil: null },
                { processingLockedUntil: { $exists: false } },
                { processingLockedUntil: { $lte: now } }
              ]
            }
          ]
        },
        {
          $set: {
            processingLockedUntil: leaseUntil,
            workerId: DEFAULT_INSTANCE_ID,
            lastAttemptAt: now
          },
          $inc: { attempts: 1 }
        },
        { sort: { nextRetryAt: 1, createdAt: 1 }, new: true }
      );

      if (!claimed) break;
      processed += 1;

      const template = await this._resolveTemplate({
        event: claimed.event,
        serviceType: claimed.serviceType,
        channel: claimed.channel
      });
      const recipientRaw = await this._resolveRecipientFromResource(claimed);
      if (!template || !template.isEnabled || !recipientRaw) {
        await NotificationLog.findByIdAndUpdate(claimed._id, {
          $set: {
            status: NOTIFICATION_DELIVERY_STATUS.SKIPPED,
            isRetryable: false,
            nextRetryAt: null,
            processingLockedUntil: null,
            workerId: '',
            failureReason: !recipientRaw ? 'Recipient unavailable for retry.' : 'Template disabled.'
          }
        }).catch(() => {});
        continue;
      }

      // Strictly preserve original snapshot mode; never replay simulated logs as live!
      const isLiveMode =
        claimed.deliveryModeSnapshot === 'LIVE' &&
        this._computeEffectiveDeliveryMode(settings, claimed.deliveryModeSnapshot) === 'LIVE';

      const result = await this._executeAttempt({
        logDoc: claimed,
        template,
        recipientRaw,
        safeVars: pickSafeVariables(claimed.safePayload || {}, claimed.serviceType),
        isLiveMode
      });

      const canRetryAgain =
        result.status === NOTIFICATION_DELIVERY_STATUS.FAILED &&
        Boolean(result.isRetryable) &&
        claimed.attempts < (claimed.maxAttempts || MAX_RETRY_ATTEMPTS);

      await NotificationLog.findByIdAndUpdate(claimed._id, {
        $set: {
          status: result.status,
          provider: result.provider,
          providerMessageId: result.providerMessageId || '',
          failureReason: result.failureReason || '',
          isRetryable: canRetryAgain,
          nextRetryAt: canRetryAgain ? this._nextBackoffDate(claimed.attempts) : null,
          processingLockedUntil: null,
          workerId: '',
          lastAttemptAt: new Date()
        }
      }).catch(() => {});
    }

    return { processed, recoveredUncertain };
  }

  startRetryWorker({ intervalMs = 60 * 1000 } = {}) {
    if (this._retryTimer) return;
    this._retryTimer = setInterval(() => {
      this.processRetryQueue({ batchSize: 10 }).catch((err) => {
        logger.warn('[NotificationService] Retry worker tick failed:', err?.message);
      });
    }, intervalMs);
    if (typeof this._retryTimer.unref === 'function') this._retryTimer.unref();
  }

  stopRetryWorker() {
    if (this._retryTimer) {
      clearInterval(this._retryTimer);
      this._retryTimer = null;
    }
  }

  /**
   * Dispatch a notification event across Email & SMS independently.
   */
  async dispatchEvent({
    event,
    serviceType = NOTIFICATION_SERVICES.VISA,
    resourceType = '',
    resourceId = '',
    applicationRef = '',
    recipientEmail = '',
    recipientPhone = '',
    variables = {},
    contextKey = ''
  }) {
    if (!Object.values(NOTIFICATION_EVENTS).includes(event)) {
      return { skipped: true, reason: `Unsupported event: ${event}` };
    }

    const baseVars = {
      customerName: variables.customerName || 'Traveller',
      applicationId: variables.applicationId || applicationRef || '',
      destination: variables.destination || variables.serviceName || 'NimuFly Service',
      serviceName: variables.serviceName || 'Visa Assistance',
      applicationStatus: variables.applicationStatus || EVENT_METADATA[event]?.label || event,
      accountUrl: variables.accountUrl || getClientAccountUrl(serviceType)
    };

    const [emailResult, smsResult] = await Promise.allSettled([
      this._deliverSingleChannel({
        event,
        serviceType,
        channel: NOTIFICATION_CHANNELS.EMAIL,
        resourceType,
        resourceId,
        applicationRef,
        recipientRaw: recipientEmail,
        variables: baseVars,
        contextKey
      }),
      this._deliverSingleChannel({
        event,
        serviceType,
        channel: NOTIFICATION_CHANNELS.SMS,
        resourceType,
        resourceId,
        applicationRef,
        recipientRaw: recipientPhone,
        variables: baseVars,
        contextKey
      })
    ]);

    return {
      event,
      email: emailResult.status === 'fulfilled' ? emailResult.value : { status: 'FAILED', error: emailResult.reason?.message },
      sms: smsResult.status === 'fulfilled' ? smsResult.value : { status: 'FAILED', error: smsResult.reason?.message }
    };
  }

  /**
   * Guaranteed non-blocking wrapper so notification errors can NEVER interrupt or fail
   * applications, payments, document uploads, or status updates.
   */
  dispatchEventSafely(payload) {
    Promise.resolve()
      .then(() => this.dispatchEvent(payload))
      .catch((err) => {
        logger.warn(`[NotificationService] Safe dispatch error for ${payload?.event}: ${err?.message}`);
      });
  }

  // ==================== ADMIN OPERATIONS ====================

  async getOverview() {
    const providers = this.getProviderStatus();
    const settings = await this._getSettingsDoc();
    let stats = {
      total: 0,
      sent: 0,
      simulated: 0,
      failed: 0,
      uncertain: 0,
      pending: 0,
      retryableFailed: 0
    };

    if (isDbConnected()) {
      try {
        const [grouped, retryableFailed] = await Promise.all([
          NotificationLog.aggregate([{ $group: { _id: '$status', count: { $sum: 1 } } }]),
          NotificationLog.countDocuments({
            status: NOTIFICATION_DELIVERY_STATUS.FAILED,
            isRetryable: true,
            attempts: { $lt: MAX_RETRY_ATTEMPTS }
          })
        ]);
        for (const row of grouped || []) {
          const c = Number(row.count || 0);
          stats.total += c;
          if (row._id === 'SENT') stats.sent = c;
          else if (row._id === 'SIMULATED') stats.simulated = c;
          else if (row._id === 'FAILED') stats.failed = c;
          else if (row._id === 'UNCERTAIN') stats.uncertain = c;
          else if (row._id === 'PENDING') stats.pending = c;
        }
        stats.retryableFailed = retryableFailed;
      } catch (err) {
        logger.warn('[NotificationService] Overview aggregation fallback:', err?.message);
      }
    }

    const [approvedSmsTemplates, emailQuota] = await Promise.all([
      isDbConnected()
        ? NotificationTemplate.countDocuments({
            channel: NOTIFICATION_CHANNELS.SMS,
            dltApprovalStatus: DLT_APPROVAL_STATUS.APPROVED
          }).catch(() => 0)
        : 0,
      this.getEmailQuotaUsage()
    ]);

    return {
      deliveryMode: settings.deliveryMode,
      providers,
      stats,
      emailQuota,
      approvedSmsTemplates,
      totalSupportedEvents: Object.keys(NOTIFICATION_EVENTS).length,
      allowlistedVariables: ALLOWLISTED_TEMPLATE_VARS,
      mandatorySecurityComms: MANDATORY_SECURITY_COMMS
    };
  }

  async getTemplates() {
    const dbTemplates = isDbConnected()
      ? await NotificationTemplate.find({}).lean().catch(() => [])
      : [];
    const map = new Map(dbTemplates.map((t) => [`${t.event}:${t.serviceType}:${t.channel}`, t]));

    const items = DEFAULT_NOTIFICATION_TEMPLATES.map((def) => {
      const saved = map.get(`${def.event}:${def.serviceType}:${def.channel}`);
      const merged = saved ? { ...def, ...saved } : { ...def, versionHistory: [] };
      return {
        ...merged,
        eventLabel: EVENT_METADATA[def.event]?.label || def.event,
        eventDescription: EVENT_METADATA[def.event]?.description || '',
        supportedServices: EVENT_METADATA[def.event]?.services || []
      };
    });

    // Include any service-specific overrides stored in DB
    for (const t of dbTemplates) {
      if (t.serviceType !== NOTIFICATION_SERVICES.ALL) {
        items.push({
          ...t,
          eventLabel: EVENT_METADATA[t.event]?.label || t.event,
          eventDescription: EVENT_METADATA[t.event]?.description || '',
          supportedServices: EVENT_METADATA[t.event]?.services || []
        });
      }
    }

    return {
      items,
      allowlistedVariables: ALLOWLISTED_TEMPLATE_VARS
    };
  }

  async updateTemplate(payload, adminUser, req = null) {
    const {
      event,
      serviceType = NOTIFICATION_SERVICES.ALL,
      channel,
      emailSubject,
      emailHeading,
      emailBodyHtml,
      smsDraftContent,
      dltTemplateId,
      dltSenderId,
      isEnabled,
      changeNote
    } = payload;

    // Validate template placeholders against strict allowlist
    const fieldsToCheck = channel === NOTIFICATION_CHANNELS.EMAIL
      ? [emailSubject, emailHeading, emailBodyHtml]
      : [smsDraftContent];
    for (const txt of fieldsToCheck) {
      if (txt === undefined) continue;
      const check = validateTemplatePlaceholders(txt);
      if (!check.valid) {
        const detail = [
          check.forbidden.length ? `Forbidden/sensitive tokens: ${check.forbidden.join(', ')}` : '',
          check.invalid.length ? `Unsupported placeholders: ${check.invalid.join(', ')}` : ''
        ].filter(Boolean).join('; ');
        throw ApiError.badRequest(`Template validation failed. ${detail}`);
      }
    }

    const existing = await NotificationTemplate.findOne({ event, serviceType, channel });
    const def = DEFAULT_NOTIFICATION_TEMPLATES.find((t) => t.event === event && t.channel === channel) || {};
    const actorEmail = adminUser?.email || 'admin';

    const prevSnapshot = existing
      ? {
          version: existing.version,
          emailSubject: existing.emailSubject,
          emailHeading: existing.emailHeading,
          emailBodyHtml: existing.emailBodyHtml,
          smsDraftContent: existing.smsDraftContent,
          smsApprovedContent: existing.smsApprovedContent,
          dltTemplateId: existing.dltTemplateId,
          dltSenderId: existing.dltSenderId,
          dltApprovalStatus: existing.dltApprovalStatus,
          updatedBy: existing.updatedBy,
          changeNote: changeNote || 'Template updated',
          savedAt: new Date()
        }
      : null;

    const next = existing || new NotificationTemplate({
      event,
      serviceType,
      channel,
      emailSubject: def.emailSubject || '',
      emailHeading: def.emailHeading || '',
      emailBodyHtml: def.emailBodyHtml || '',
      smsDraftContent: def.smsDraftContent || '',
      smsApprovedContent: '',
      dltTemplateId: '',
      dltSenderId: '',
      dltApprovalStatus: DLT_APPROVAL_STATUS.DRAFT,
      isEnabled: def.isEnabled ?? true,
      version: 0,
      versionHistory: []
    });

    if (prevSnapshot) {
      next.versionHistory = [prevSnapshot, ...(next.versionHistory || [])].slice(0, 20);
    }

    if (channel === NOTIFICATION_CHANNELS.EMAIL) {
      if (emailSubject !== undefined) next.emailSubject = String(emailSubject).trim();
      if (emailHeading !== undefined) next.emailHeading = String(emailHeading).trim();
      if (emailBodyHtml !== undefined) next.emailBodyHtml = sanitizeEmailHtml(emailBodyHtml);
    } else {
      if (smsDraftContent !== undefined) {
        const cleanDraft = String(smsDraftContent).trim();
        // Editing SMS content ALWAYS writes to smsDraftContent & marks DRAFT — never silently alters smsApprovedContent
        if (next.smsApprovedContent && cleanDraft !== next.smsApprovedContent) {
          next.dltApprovalStatus = DLT_APPROVAL_STATUS.DRAFT;
        } else if (!next.smsApprovedContent) {
          next.dltApprovalStatus = DLT_APPROVAL_STATUS.DRAFT;
        }
        next.smsDraftContent = cleanDraft;
      }
      if (dltTemplateId !== undefined) next.dltTemplateId = String(dltTemplateId).trim();
      if (dltSenderId !== undefined) next.dltSenderId = String(dltSenderId).trim();
    }

    if (isEnabled !== undefined) next.isEnabled = Boolean(isEnabled);
    next.version = (next.version || 0) + 1;
    next.updatedBy = actorEmail;

    await next.save();

    await auditService.log({
      actor: adminUser?._id,
      actorEmail,
      actorRole: adminUser?.role,
      action: AUDIT_ACTIONS.UPDATE,
      entity: AUDIT_ENTITIES.NOTIFICATION_TEMPLATE,
      entityId: next._id,
      newValues: { event, serviceType, channel, version: next.version, dltApprovalStatus: next.dltApprovalStatus, isEnabled: next.isEnabled },
      req
    });

    return next;
  }

  async approveSmsTemplate({ event, serviceType = NOTIFICATION_SERVICES.ALL, dltTemplateId, dltSenderId, changeNote }, adminUser, req = null) {
    const existing = await NotificationTemplate.findOne({ event, serviceType, channel: NOTIFICATION_CHANNELS.SMS });
    const def = DEFAULT_NOTIFICATION_TEMPLATES.find((t) => t.event === event && t.channel === NOTIFICATION_CHANNELS.SMS);
    const draftContent = String(existing?.smsDraftContent || def?.smsDraftContent || '').trim();

    if (!draftContent) {
      throw ApiError.badRequest('SMS draft content is required before approving a DLT template.');
    }
    const check = validateTemplatePlaceholders(draftContent);
    if (!check.valid) {
      throw ApiError.badRequest('SMS draft contains unsupported or forbidden placeholders.');
    }

    const actorEmail = adminUser?.email || 'admin';
    const doc = existing || new NotificationTemplate({
      event,
      serviceType,
      channel: NOTIFICATION_CHANNELS.SMS,
      smsDraftContent: draftContent,
      version: 0,
      versionHistory: []
    });

    if (existing) {
      doc.versionHistory = [{
        version: existing.version,
        smsDraftContent: existing.smsDraftContent,
        smsApprovedContent: existing.smsApprovedContent,
        dltTemplateId: existing.dltTemplateId,
        dltSenderId: existing.dltSenderId,
        dltApprovalStatus: existing.dltApprovalStatus,
        updatedBy: existing.updatedBy,
        changeNote: changeNote || 'Promoted draft to DLT approved',
        savedAt: new Date()
      }, ...(doc.versionHistory || [])].slice(0, 20);
    }

    doc.smsApprovedContent = draftContent;
    doc.dltTemplateId = String(dltTemplateId).trim();
    doc.dltSenderId = String(dltSenderId).trim().toUpperCase();
    doc.dltApprovalStatus = DLT_APPROVAL_STATUS.APPROVED;
    doc.version = (doc.version || 0) + 1;
    doc.updatedBy = actorEmail;
    await doc.save();

    await auditService.log({
      actor: adminUser?._id,
      actorEmail,
      actorRole: adminUser?.role,
      action: AUDIT_ACTIONS.UPDATE,
      entity: AUDIT_ENTITIES.NOTIFICATION_TEMPLATE,
      entityId: doc._id,
      newValues: { event, serviceType, dltTemplateId: doc.dltTemplateId, dltSenderId: doc.dltSenderId, dltApprovalStatus: 'APPROVED' },
      req
    });

    return doc;
  }

  previewTemplate(payload) {
    const sampleVars = {
      customerName: 'Aarav Sharma',
      applicationId: 'MV-2026-1042',
      destination: 'Egypt',
      serviceName: 'Egypt E-Visa',
      applicationStatus: EVENT_METADATA[payload.event]?.label || payload.event,
      accountUrl: getClientAccountUrl(NOTIFICATION_SERVICES.VISA)
    };

    if (payload.channel === NOTIFICATION_CHANNELS.SMS) {
      const draftRendered = renderSafeTemplateText(payload.smsDraftContent || '', sampleVars);
      const approvedRendered = payload.smsApprovedContent
        ? renderSafeTemplateText(payload.smsApprovedContent, sampleVars)
        : '';
      return {
        channel: 'SMS',
        sampleVariables: sampleVars,
        draftRendered,
        approvedRendered
      };
    }

    return {
      channel: 'EMAIL',
      sampleVariables: sampleVars,
      subjectRendered: renderSafeTemplateText(payload.emailSubject || '', sampleVars),
      htmlRendered: renderBrandedEmailHtml({
        heading: payload.emailHeading || EVENT_METADATA[payload.event]?.label || 'NimuFly Update',
        bodyHtml: payload.emailBodyHtml || '',
        variables: sampleVars,
        accountUrl: sampleVars.accountUrl
      })
    };
  }

  async getAutomationRules() {
    const settings = await this._getSettingsDoc();
    return {
      deliveryMode: settings.deliveryMode,
      providers: this.getProviderStatus(),
      automationRules: settings.automationRules.map((r) => ({
        ...r,
        label: EVENT_METADATA[r.event]?.label || r.event,
        description: EVENT_METADATA[r.event]?.description || '',
        supportedServices: EVENT_METADATA[r.event]?.services || []
      })),
      mandatorySecurityComms: MANDATORY_SECURITY_COMMS
    };
  }

  async updateAutomationRules({ deliveryMode, automationRules }, adminUser, req = null) {
    // Fail closed if admin requests LIVE delivery while env auth missing or Resend unconfigured
    if (deliveryMode === 'LIVE') {
      if (!env.NOTIFICATION_ALLOW_LIVE_DELIVERY) {
        throw ApiError.badRequest(
          'Cannot enable LIVE delivery mode: explicit backend authorization (NOTIFICATION_ALLOW_LIVE_DELIVERY=true) is not set.'
        );
      }
      const p = this.getProviderStatus();
      if (!p.email.configured && !(p.smsEnabled && p.sms.configured)) {
        throw ApiError.badRequest(
          'Cannot enable LIVE delivery mode: configure RESEND_API_KEY on the backend first.'
        );
      }
    }

    const current = await this._getSettingsDoc();
    const nextMode = deliveryMode || current.deliveryMode || 'SIMULATION';
    const nextRules = Array.isArray(automationRules) ? automationRules : current.automationRules;
    const actorEmail = adminUser?.email || 'admin';

    const doc = await NotificationSettings.findOneAndUpdate(
      { key: 'default' },
      {
        $set: {
          key: 'default',
          deliveryMode: nextMode,
          automationRules: nextRules.map((r) => ({
            event: r.event,
            emailEnabled: Boolean(r.emailEnabled),
            smsEnabled: Boolean(r.smsEnabled)
          })),
          updatedBy: actorEmail
        }
      },
      { upsert: true, new: true }
    );

    await auditService.log({
      actor: adminUser?._id,
      actorEmail,
      actorRole: adminUser?.role,
      action: AUDIT_ACTIONS.UPDATE,
      entity: AUDIT_ENTITIES.NOTIFICATION_SETTINGS,
      entityId: doc._id,
      newValues: { deliveryMode: doc.deliveryMode, rulesUpdated: nextRules.length },
      req
    });

    return this.getAutomationRules();
  }

  async getDeliveryLogs({ event, channel, status, applicationRef, page = 1, limit = 25 } = {}) {
    const cleanPage = Math.max(1, Number(page) || 1);
    const cleanLimit = Math.min(100, Math.max(1, Number(limit) || 25));

    if (!isDbConnected()) {
      return { items: [], pagination: { page: cleanPage, limit: cleanLimit, total: 0, totalPages: 1 } };
    }

    const filter = {};
    if (event) filter.event = event;
    if (channel) filter.channel = channel;
    if (status) filter.status = status;
    if (applicationRef) {
      filter.applicationRef = { $regex: String(applicationRef).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' };
    }

    const skip = (cleanPage - 1) * cleanLimit;
    const [items, total] = await Promise.all([
      NotificationLog.find(filter).sort({ createdAt: -1 }).skip(skip).limit(cleanLimit).lean(),
      NotificationLog.countDocuments(filter)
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

  async _resolveRecipientFromResource(logDoc) {
    if (!logDoc?.resourceId || !mongoose.Types.ObjectId.isValid(logDoc.resourceId)) return '';
    if (logDoc.resourceType === 'APPLICATION') {
      const app = await Application.findById(logDoc.resourceId).select('applicantEmail applicantPhone').lean();
      return logDoc.channel === NOTIFICATION_CHANNELS.EMAIL ? app?.applicantEmail || '' : app?.applicantPhone || '';
    }
    if (logDoc.resourceType === 'DOCUMENTATION_REQUEST') {
      const reqDoc = await DocumentationRequest.findById(logDoc.resourceId).select('applicant').lean();
      return logDoc.channel === NOTIFICATION_CHANNELS.EMAIL ? reqDoc?.applicant?.email || '' : reqDoc?.applicant?.phone || '';
    }
    if (logDoc.resourceType === 'DUMMY_TICKET_REQUEST') {
      const dt = await DummyTicketRequest.findById(logDoc.resourceId).select('contact').lean();
      if (logDoc.channel === NOTIFICATION_CHANNELS.EMAIL) return dt?.contact?.email || '';
      const rawPhone = dt?.contact?.phone || '';
      return rawPhone && dt?.contact?.dialCode && !rawPhone.startsWith('+')
        ? `${dt.contact.dialCode}${rawPhone}`
        : rawPhone;
    }
    return '';
  }

  async retryDeliveryLog(logId, adminUser, req = null) {
    if (!mongoose.Types.ObjectId.isValid(logId)) {
      throw ApiError.badRequest('Invalid notification log ID.');
    }
    const logDoc = await NotificationLog.findById(logId);
    if (!logDoc) {
      throw ApiError.notFound('Notification delivery log not found.');
    }
    if (logDoc.status === NOTIFICATION_DELIVERY_STATUS.UNCERTAIN) {
      throw ApiError.conflict('Delivery outcome is uncertain. Manual verification is required before retrying to avoid duplicates.');
    }
    if (logDoc.status === NOTIFICATION_DELIVERY_STATUS.SIMULATED || logDoc.deliveryModeSnapshot === 'SIMULATION') {
      throw ApiError.badRequest('Simulated historical notifications cannot be replayed as live messages.');
    }
    if (logDoc.status !== NOTIFICATION_DELIVERY_STATUS.FAILED || !logDoc.isRetryable) {
      throw ApiError.badRequest('Only transient FAILED notifications are eligible for retry.');
    }
    if (logDoc.attempts >= logDoc.maxAttempts) {
      throw ApiError.badRequest(`Maximum retry attempts (${logDoc.maxAttempts}) reached for this notification.`);
    }

    const recipientRaw = await this._resolveRecipientFromResource(logDoc);
    if (!recipientRaw) {
      throw ApiError.badRequest('Original recipient contact could not be resolved from the source order.');
    }

    const result = await this._deliverSingleChannel({
      event: logDoc.event,
      serviceType: logDoc.serviceType,
      channel: logDoc.channel,
      resourceType: logDoc.resourceType,
      resourceId: logDoc.resourceId,
      applicationRef: logDoc.applicationRef,
      recipientRaw,
      variables: logDoc.safePayload || {},
      existingLog: logDoc
    });

    await auditService.log({
      actor: adminUser?._id,
      actorEmail: adminUser?.email || 'admin',
      actorRole: adminUser?.role,
      action: AUDIT_ACTIONS.UPDATE,
      entity: AUDIT_ENTITIES.NOTIFICATION_LOG,
      entityId: logDoc._id,
      newValues: { retried: true, nextStatus: result.status },
      req
    });

    return { logId: String(logDoc._id), result };
  }
}

export const notificationService = new NotificationService();
export default notificationService;
