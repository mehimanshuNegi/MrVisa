/**
 * Centralized Notification Constants, Safe Template Renderer & Default NimuFly Templates
 *
 * Security guarantees:
 * - Strict allowlisted variable substitution only (no eval / executable expressions).
 * - Rejects sensitive placeholders (OTP, passwords, passport numbers, financial info, private URLs).
 * - Escapes every interpolated value in HTML emails and sanitizes email HTML markup.
 * - Masks customer contact identifiers before logging or returning to admin UI.
 */

export const NOTIFICATION_EVENTS = Object.freeze({
  APPLICATION_RECEIVED: 'APPLICATION_RECEIVED',
  PAYMENT_SUCCESSFUL: 'PAYMENT_SUCCESSFUL',
  DOCUMENTS_UNDER_REVIEW: 'DOCUMENTS_UNDER_REVIEW',
  DOCUMENT_REUPLOAD_REQUIRED: 'DOCUMENT_REUPLOAD_REQUIRED',
  ADDITIONAL_INFO_REQUIRED: 'ADDITIONAL_INFO_REQUIRED',
  APPLICATION_PROCESSING_STARTED: 'APPLICATION_PROCESSING_STARTED',
  VISA_APPROVED: 'VISA_APPROVED',
  VISA_REJECTED: 'VISA_REJECTED',
  VISA_ISSUED: 'VISA_ISSUED',
  APPLICATION_COMPLETED: 'APPLICATION_COMPLETED',
  SERVICE_DELIVERABLE_AVAILABLE: 'SERVICE_DELIVERABLE_AVAILABLE'
});

export const NOTIFICATION_CHANNELS = Object.freeze({
  EMAIL: 'EMAIL',
  SMS: 'SMS'
});

export const NOTIFICATION_SERVICES = Object.freeze({
  ALL: 'ALL',
  VISA: 'VISA',
  DOCUMENTATION: 'DOCUMENTATION',
  DUMMY_TICKET: 'DUMMY_TICKET'
});

export const NOTIFICATION_DELIVERY_STATUS = Object.freeze({
  PENDING: 'PENDING',
  SIMULATED: 'SIMULATED',
  SENT: 'SENT',
  FAILED: 'FAILED',
  SKIPPED: 'SKIPPED',
  UNCERTAIN: 'UNCERTAIN'
});

export const DLT_APPROVAL_STATUS = Object.freeze({
  DRAFT: 'DRAFT',
  PENDING_APPROVAL: 'PENDING_APPROVAL',
  APPROVED: 'APPROVED'
});

export const ALLOWLISTED_TEMPLATE_VARS = Object.freeze([
  'customerName',
  'applicationId',
  'destination',
  'serviceName',
  'applicationStatus',
  'accountUrl'
]);

const ALLOWLIST_SET = new Set(ALLOWLISTED_TEMPLATE_VARS);

export const FORBIDDEN_PLACEHOLDER_PATTERNS = [
  /otp/i,
  /pass(word|port)/i,
  /aadhaa?r/i,
  /\bpan\b/i,
  /ifsc|iban|swift|bank|account.*(num|no)|card|cvv|upi/i,
  /amount|price|fee|refund|txnid|payment.*id/i,
  /admin.*note|internal.*note|rejection.*reason/i,
  /signed.*url|storage.*key|download.*url|token|secret/i
];

export const MANDATORY_SECURITY_COMMS = Object.freeze([
  {
    key: 'EMAIL_OTP_AUTH_CHECKOUT',
    label: 'Email OTP Verification (Registration, Login, Checkout & Email Change)',
    channels: ['EMAIL'],
    managedBy: 'auth.service.js / verification.service.js / email.service.js',
    note: 'Always enforced via Resend for account security, checkout ownership, and verified email changes. Cannot be disabled.'
  },
  {
    key: 'EMAIL_VERIFICATION',
    label: 'Account Email Verification Link',
    channels: ['EMAIL'],
    managedBy: 'auth.service.js / email.service.js',
    note: 'Available for email address verification links and resends.'
  },
  {
    key: 'PASSWORD_RESET',
    label: 'Password Reset Instructions',
    channels: ['EMAIL'],
    managedBy: 'auth.service.js / email.service.js',
    note: 'Always enforced for secure single-use password recovery.'
  }
]);

export const EVENT_METADATA = Object.freeze({
  [NOTIFICATION_EVENTS.APPLICATION_RECEIVED]: {
    label: 'Application Received',
    description: 'Sent when a visa, documentation, or flight reservation order is created.',
    services: ['VISA', 'DOCUMENTATION', 'DUMMY_TICKET'],
    defaultEmail: true,
    defaultSms: false
  },
  [NOTIFICATION_EVENTS.PAYMENT_SUCCESSFUL]: {
    label: 'Payment Successful',
    description: 'Sent once authoritative payment verification succeeds for an order.',
    services: ['VISA', 'DOCUMENTATION', 'DUMMY_TICKET'],
    defaultEmail: true,
    defaultSms: false
  },
  [NOTIFICATION_EVENTS.DOCUMENTS_UNDER_REVIEW]: {
    label: 'Documents Under Review',
    description: 'Optional status update when submitted documents enter specialist verification (disabled by default to conserve email quota).',
    services: ['VISA', 'DOCUMENTATION', 'DUMMY_TICKET'],
    defaultEmail: false,
    defaultSms: false
  },
  [NOTIFICATION_EVENTS.DOCUMENT_REUPLOAD_REQUIRED]: {
    label: 'Document Re-upload Required',
    description: 'Sent when a supporting document is marked as needing replacement.',
    services: ['VISA', 'DOCUMENTATION', 'DUMMY_TICKET'],
    defaultEmail: true,
    defaultSms: false
  },
  [NOTIFICATION_EVENTS.ADDITIONAL_INFO_REQUIRED]: {
    label: 'Additional Information Required',
    description: 'Sent when a correction or clarification is requested on an application.',
    services: ['VISA', 'DOCUMENTATION', 'DUMMY_TICKET'],
    defaultEmail: true,
    defaultSms: false
  },
  [NOTIFICATION_EVENTS.APPLICATION_PROCESSING_STARTED]: {
    label: 'Application Processing Started',
    description: 'Optional status update when processing begins (disabled by default to conserve email quota).',
    services: ['VISA', 'DOCUMENTATION', 'DUMMY_TICKET'],
    defaultEmail: false,
    defaultSms: false
  },
  [NOTIFICATION_EVENTS.VISA_APPROVED]: {
    label: 'Visa Approved',
    description: 'Sent when a visa application status moves to APPROVED.',
    services: ['VISA'],
    defaultEmail: true,
    defaultSms: false
  },
  [NOTIFICATION_EVENTS.VISA_REJECTED]: {
    label: 'Visa Rejected',
    description: 'Sent with neutral wording directing the customer to their account (never includes sensitive rejection reasons).',
    services: ['VISA'],
    defaultEmail: true,
    defaultSms: false
  },
  [NOTIFICATION_EVENTS.VISA_ISSUED]: {
    label: 'Visa Issued',
    description: 'Sent strictly after existing official issuance requirements are satisfied.',
    services: ['VISA'],
    defaultEmail: true,
    defaultSms: false
  },
  [NOTIFICATION_EVENTS.APPLICATION_COMPLETED]: {
    label: 'Application Completed',
    description: 'Optional completion notice (disabled by default to conserve email quota).',
    services: ['VISA', 'DOCUMENTATION', 'DUMMY_TICKET'],
    defaultEmail: false,
    defaultSms: false
  },
  [NOTIFICATION_EVENTS.SERVICE_DELIVERABLE_AVAILABLE]: {
    label: 'Service Deliverable Available',
    description: 'Sent when a final documentation PDF or flight itinerary PDF is ready inside the customer account.',
    services: ['DOCUMENTATION', 'DUMMY_TICKET'],
    defaultEmail: true,
    defaultSms: false
  }
});

export const DEFAULT_AUTOMATION_RULES = Object.freeze(
  Object.entries(EVENT_METADATA).map(([event, meta]) => ({
    event,
    label: meta.label,
    emailEnabled: meta.defaultEmail,
    smsEnabled: meta.defaultSms,
    description: meta.description
  }))
);

/**
 * Escapes HTML special characters for safe variable interpolation.
 */
export function escapeHtml(value = '') {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Sanitizes admin-edited email HTML templates to block scripts, embeds, event handlers,
 * unsafe protocols, and SVG/style injection without breaking simple email formatting.
 */
export function sanitizeEmailHtml(html = '') {
  return String(html || '')
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<(iframe|object|embed|svg|form|input|button|textarea|select|meta|link|base)[\s\S]*?>/gi, '')
    .replace(/<\/(iframe|object|embed|svg|form|button|textarea|select)>/gi, '')
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/(href|src)\s*=\s*("|\')\s*(javascript|vbscript|data):[\s\S]*?\2/gi, '$1="#"')
    .replace(/(href|src)\s*=\s*(javascript|vbscript|data):[^\s>]+/gi, '$1="#"')
    .trim();
}

/**
 * Validates that template content uses only allowlisted `{{variable}}` placeholders
 * and does not reference sensitive fields or executable syntax.
 */
export function validateTemplatePlaceholders(text = '') {
  const raw = String(text || '');
  const invalid = [];
  const forbidden = [];
  const matches = raw.matchAll(/\{\{\s*([^}]+?)\s*\}\}/g);
  for (const m of matches) {
    const token = String(m[1] || '').trim();
    if (!/^[a-zA-Z0-9_]+$/.test(token) || !ALLOWLIST_SET.has(token)) {
      if (FORBIDDEN_PLACEHOLDER_PATTERNS.some((re) => re.test(token))) {
        forbidden.push(token);
      } else {
        invalid.push(token);
      }
    }
  }
  if (/<\s*script|javascript:|<%|\$\{/i.test(raw)) {
    forbidden.push('executable_expression');
  }
  return {
    valid: invalid.length === 0 && forbidden.length === 0,
    invalid,
    forbidden
  };
}

/**
 * Renders plain-text template (SMS, email subject, email text body) with strict allowlist.
 */
export function renderSafeTemplateText(template = '', variables = {}) {
  return String(template || '').replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_, key) => {
    if (!ALLOWLIST_SET.has(key)) return '';
    return String(variables[key] ?? '').replace(/[\r\n]+/g, ' ').trim();
  });
}

/**
 * Renders sanitized HTML email body wrapped in responsive NimuFly branded shell.
 */
export function renderBrandedEmailHtml({ heading, bodyHtml, variables = {}, accountUrl = '' }) {
  const safeVars = {};
  for (const key of ALLOWLISTED_TEMPLATE_VARS) {
    safeVars[key] = escapeHtml(variables[key] ?? '');
  }
  const safeHeading = escapeHtml(renderSafeTemplateText(heading, variables));
  const sanitizedBody = sanitizeEmailHtml(bodyHtml).replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_, key) => {
    if (!ALLOWLIST_SET.has(key)) return '';
    return safeVars[key];
  });
  const ctaUrl = /^https?:\/\//i.test(String(accountUrl || variables.accountUrl || ''))
    ? escapeHtml(String(accountUrl || variables.accountUrl))
    : '#';

  return `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background-color:#F1F5F9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;color:#0F172A;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color:#F1F5F9;padding:28px 12px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:600px;background:#FFFFFF;border-radius:20px;overflow:hidden;border:1px solid #E2E8F0;">
          <tr>
            <td style="background:linear-gradient(135deg,#082B61 0%,#2563EB 100%);padding:24px 28px;color:#FFFFFF;">
              <div style="font-size:22px;font-weight:900;letter-spacing:-0.02em;">NimuFly</div>
              <div style="font-size:12px;color:#DBEAFE;font-weight:600;margin-top:2px;">On time, every time.</div>
            </td>
          </tr>
          <tr>
            <td style="padding:28px;">
              <h1 style="margin:0 0 14px;font-size:20px;font-weight:800;color:#082B61;">${safeHeading}</h1>
              <div style="font-size:14px;line-height:1.65;color:#334155;">${sanitizedBody}</div>
              <div style="margin:26px 0 12px;">
                <a href="${ctaUrl}" style="display:inline-block;background-color:#2563EB;color:#FFFFFF;text-decoration:none;font-size:14px;font-weight:700;padding:12px 24px;border-radius:9999px;">View in My NimuFly Account</a>
              </div>
              <p style="font-size:12px;color:#64748B;margin:18px 0 0;line-height:1.5;">
                For your privacy and security, detailed instructions and document downloads are available only after signing in to your NimuFly account.
              </p>
            </td>
          </tr>
          <tr>
            <td style="background:#F8FAFC;border-top:1px solid #E2E8F0;padding:16px 28px;font-size:11px;color:#64748B;">
              NimuFly — On time, every time. &bull; Automated service notification. Need help? Contact <a href="mailto:support@nimufly.com" style="color:#2563EB;text-decoration:none;">support@nimufly.com</a>.
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

/**
 * Masks email or phone recipients so raw PII is never persisted in delivery logs.
 */
export function maskRecipient(channel, rawValue = '') {
  const val = String(rawValue || '').trim();
  if (!val) return '';
  if (channel === NOTIFICATION_CHANNELS.EMAIL || val.includes('@')) {
    const [local, domain] = val.split('@');
    if (!domain) return '***';
    const visible = local.length <= 2 ? local[0] || '*' : `${local[0]}***${local[local.length - 1]}`;
    return `${visible}@${domain}`;
  }
  const digits = val.replace(/\D/g, '');
  if (digits.length <= 4) return '****';
  return `${'*'.repeat(Math.min(8, Math.max(4, digits.length - 4)))}${digits.slice(-4)}`;
}

/**
 * Strips secrets, tokens, or verbose stack traces from provider error messages.
 */
export function sanitizeFailureReason(rawError = '') {
  return String(rawError || '')
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [REDACTED]')
    .replace(/(authkey|api[_-]?key|token|secret)=([^&\s]+)/gi, '$1=[REDACTED]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 240);
}

function buildDefaultEmailBody(paragraph) {
  return `<p style="margin:0 0 12px;">Hi {{customerName}},</p><p style="margin:0 0 12px;">${paragraph}</p><p style="margin:0;background:#F8FAFC;border:1px solid #E2E8F0;border-radius:12px;padding:12px 14px;font-size:13px;"><strong>Reference:</strong> {{applicationId}}<br/><strong>Service:</strong> {{serviceName}}<br/><strong>Destination:</strong> {{destination}}<br/><strong>Status:</strong> {{applicationStatus}}</p>`;
}

const DEFAULT_PAIRS = [
  {
    event: NOTIFICATION_EVENTS.APPLICATION_RECEIVED,
    emailSubject: 'NimuFly: Application {{applicationId}} received',
    heading: 'Application Received',
    emailBodyHtml: buildDefaultEmailBody('We have received your {{serviceName}} request ({{applicationId}}). Sign in to track progress and complete any pending steps.'),
    smsDraftContent: 'Hi {{customerName}}, NimuFly received your {{serviceName}} request {{applicationId}}. Track status at {{accountUrl}}. - NimuFly'
  },
  {
    event: NOTIFICATION_EVENTS.PAYMENT_SUCCESSFUL,
    emailSubject: 'NimuFly: Payment confirmed for {{applicationId}}',
    heading: 'Payment Confirmed',
    emailBodyHtml: buildDefaultEmailBody('Your payment for {{serviceName}} ({{applicationId}}) has been confirmed. Our team will proceed with the next stage.'),
    smsDraftContent: 'Hi {{customerName}}, payment for NimuFly request {{applicationId}} is confirmed. View status at {{accountUrl}}. - NimuFly'
  },
  {
    event: NOTIFICATION_EVENTS.DOCUMENTS_UNDER_REVIEW,
    emailSubject: 'NimuFly: Documents under review for {{applicationId}}',
    heading: 'Documents Under Review',
    emailBodyHtml: buildDefaultEmailBody('Our specialists are reviewing the documents submitted for {{applicationId}}. We will update you if any clarification is needed.'),
    smsDraftContent: 'Hi {{customerName}}, documents for NimuFly {{applicationId}} are now under review. Check updates at {{accountUrl}}. - NimuFly'
  },
  {
    event: NOTIFICATION_EVENTS.DOCUMENT_REUPLOAD_REQUIRED,
    emailSubject: 'Action required: Re-upload document for {{applicationId}}',
    heading: 'Document Re-upload Required',
    emailBodyHtml: buildDefaultEmailBody('A supporting document for {{applicationId}} needs to be re-uploaded. Please sign in to view instructions and upload a replacement securely.'),
    smsDraftContent: 'Action required: Please re-upload a document for NimuFly {{applicationId}}. Sign in at {{accountUrl}}. - NimuFly'
  },
  {
    event: NOTIFICATION_EVENTS.ADDITIONAL_INFO_REQUIRED,
    emailSubject: 'Action required: Update needed for {{applicationId}}',
    heading: 'Additional Information Required',
    emailBodyHtml: buildDefaultEmailBody('We need additional details or a replacement upload to continue {{applicationId}}. Sign in to your account to respond.'),
    smsDraftContent: 'Action required: Additional info needed for NimuFly {{applicationId}}. Sign in at {{accountUrl}}. - NimuFly'
  },
  {
    event: NOTIFICATION_EVENTS.APPLICATION_PROCESSING_STARTED,
    emailSubject: 'NimuFly: Processing started for {{applicationId}}',
    heading: 'Processing Started',
    emailBodyHtml: buildDefaultEmailBody('Your {{serviceName}} request ({{applicationId}}) is now in processing. We will notify you as soon as there is an update.'),
    smsDraftContent: 'Hi {{customerName}}, processing has started for NimuFly {{applicationId}}. Track progress at {{accountUrl}}. - NimuFly'
  },
  {
    event: NOTIFICATION_EVENTS.VISA_APPROVED,
    emailSubject: 'NimuFly: Visa application {{applicationId}} approved',
    heading: 'Visa Application Approved',
    emailBodyHtml: buildDefaultEmailBody('Your {{destination}} visa application ({{applicationId}}) has been approved. Sign in to view the latest status and next steps.'),
    smsDraftContent: 'Good news! NimuFly visa application {{applicationId}} ({{destination}}) is approved. Check {{accountUrl}}. - NimuFly'
  },
  {
    event: NOTIFICATION_EVENTS.VISA_REJECTED,
    emailSubject: 'NimuFly: Status update for {{applicationId}}',
    heading: 'Application Status Update',
    emailBodyHtml: buildDefaultEmailBody('There is an important decision update for your {{destination}} visa application ({{applicationId}}). Please sign in to your account for details.'),
    smsDraftContent: 'Hi {{customerName}}, there is an update on NimuFly {{applicationId}}. Please sign in at {{accountUrl}} to review. - NimuFly'
  },
  {
    event: NOTIFICATION_EVENTS.VISA_ISSUED,
    emailSubject: 'NimuFly: Your visa for {{destination}} ({{applicationId}}) is issued',
    heading: 'Visa Issued',
    emailBodyHtml: buildDefaultEmailBody('Your {{destination}} visa ({{applicationId}}) has been issued. Sign in to your authenticated NimuFly account to complete any pending steps and download it.'),
    smsDraftContent: 'Hi {{customerName}}, your visa for {{destination}} ({{applicationId}}) is issued! Sign in at {{accountUrl}}. - NimuFly'
  },
  {
    event: NOTIFICATION_EVENTS.APPLICATION_COMPLETED,
    emailSubject: 'NimuFly: Request {{applicationId}} completed',
    heading: 'Application Completed',
    emailBodyHtml: buildDefaultEmailBody('Your {{serviceName}} request ({{applicationId}}) is now complete. Sign in to review your order history and records.'),
    smsDraftContent: 'Hi {{customerName}}, NimuFly request {{applicationId}} is completed. View details at {{accountUrl}}. - NimuFly'
  },
  {
    event: NOTIFICATION_EVENTS.SERVICE_DELIVERABLE_AVAILABLE,
    emailSubject: 'NimuFly: Your deliverable for {{applicationId}} is ready',
    heading: 'Deliverable Ready for Download',
    emailBodyHtml: buildDefaultEmailBody('Your completed {{serviceName}} document for {{applicationId}} is ready. Sign in to your NimuFly account to download it securely.'),
    smsDraftContent: 'Hi {{customerName}}, your NimuFly deliverable for {{applicationId}} is ready at {{accountUrl}}. - NimuFly'
  }
];

export const DEFAULT_NOTIFICATION_TEMPLATES = Object.freeze(
  DEFAULT_PAIRS.flatMap((item) => [
    {
      event: item.event,
      serviceType: NOTIFICATION_SERVICES.ALL,
      channel: NOTIFICATION_CHANNELS.EMAIL,
      emailSubject: item.emailSubject,
      emailHeading: item.heading,
      emailBodyHtml: item.emailBodyHtml,
      smsDraftContent: '',
      smsApprovedContent: '',
      dltTemplateId: '',
      dltSenderId: '',
      dltApprovalStatus: DLT_APPROVAL_STATUS.DRAFT,
      isEnabled: EVENT_METADATA[item.event]?.defaultEmail ?? true,
      version: 1
    },
    {
      event: item.event,
      serviceType: NOTIFICATION_SERVICES.ALL,
      channel: NOTIFICATION_CHANNELS.SMS,
      emailSubject: '',
      emailHeading: '',
      emailBodyHtml: '',
      smsDraftContent: item.smsDraftContent,
      smsApprovedContent: '',
      dltTemplateId: '',
      dltSenderId: '',
      dltApprovalStatus: DLT_APPROVAL_STATUS.DRAFT,
      isEnabled: EVENT_METADATA[item.event]?.defaultSms ?? false,
      version: 1
    }
  ])
);
