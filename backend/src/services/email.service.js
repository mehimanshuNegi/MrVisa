import { logger } from '../utils/logger.js';
import { env } from '../config/environment.js';
import { emailQuotaService } from './emailQuota.service.js';

function escapeHtml(value = '') {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const OTP_PURPOSE_COPY = Object.freeze({
  REGISTER_OTP: {
    heading: 'Verify Your Email Address',
    subjectSuffix: 'to complete your NimuFly registration',
    intro: 'Use the 6-digit verification code below to verify your email address and create your NimuFly account:'
  },
  LOGIN_OTP: {
    heading: 'Sign In to NimuFly',
    subjectSuffix: 'is your NimuFly sign-in code',
    intro: 'Use the 6-digit verification code below to sign in securely to your NimuFly account:'
  },
  CHECKOUT_OTP: {
    heading: 'Verify Your Checkout',
    subjectSuffix: 'is your NimuFly checkout verification code',
    intro: 'Use the 6-digit verification code below to confirm your email and continue your NimuFly application:'
  },
  EMAIL_CHANGE_OTP: {
    heading: 'Confirm Your New Email',
    subjectSuffix: 'to confirm your new NimuFly email address',
    intro: 'Use the 6-digit verification code below to confirm changing your NimuFly account email to this address:'
  },
  EMAIL_CHANGE_CURRENT_OTP: {
    heading: 'Confirm Email Change Request',
    subjectSuffix: 'to authorize changing your NimuFly email address',
    intro: 'Someone signed in to your account requested to change your email address. Use the 6-digit code below only if this was you:'
  },
  CLAIM_OTP: {
    heading: 'Verify Account Access',
    subjectSuffix: 'is your NimuFly verification code',
    intro: 'Use the 6-digit verification code below to verify your email and access your application:'
  },
  PROFILE_VERIFY: {
    heading: 'Verify Your Email Address',
    subjectSuffix: 'is your NimuFly email verification code',
    intro: 'Use the 6-digit verification code below to verify your email address on your NimuFly profile:'
  },
  GENERAL: {
    heading: 'NimuFly Verification Code',
    subjectSuffix: 'is your NimuFly verification code',
    intro: 'Your 6-digit NimuFly verification code is:'
  }
});

/**
 * Production Email Delivery Service for NimuFly powered by Resend.
 *
 * Uses:
 *   RESEND_API_KEY=<configured secret>
 *   EMAIL_FROM="NimuFly <notifications@updates.nimufly.com>"
 *   EMAIL_REPLY_TO="support@nimufly.com"
 *
 * Security guarantees:
 * - Never exposes OTP codes, verification tokens, or reset tokens in API responses or production logs.
 * - Fails closed when RESEND_API_KEY is missing or provider rejects delivery.
 * - Escapes all interpolated user strings inside HTML email bodies.
 */
class EmailService {
  constructor() {
    this.provider = this._detectProvider();
    if (this.provider === 'none') {
      logger.warn('[EmailService] RESEND_API_KEY is not configured. Live email delivery and email OTP will fail closed.');
    } else {
      logger.info(`[EmailService] Initialized with live provider: ${this.provider.toUpperCase()}`);
    }
  }

  _detectProvider() {
    if (String(process.env.RESEND_API_KEY || '').trim()) return 'resend';
    return 'none';
  }

  _getFromAddress() {
    return String(process.env.EMAIL_FROM || env.EMAIL_FROM || 'NimuFly <notifications@updates.nimufly.com>').trim();
  }

  _getReplyToAddress() {
    return String(process.env.EMAIL_REPLY_TO || env.EMAIL_REPLY_TO || 'support@nimufly.com').trim();
  }

  _getClientUrl() {
    const raw = String(env.CLIENT_URL || 'https://nimufly.vercel.app').split(',')[0].trim();
    return raw.replace(/\/+$/, '') || 'https://nimufly.vercel.app';
  }

  getProviderStatus() {
    const provider = this._detectProvider();
    return {
      provider,
      configured: provider === 'resend',
      from: this._getFromAddress(),
      replyTo: this._getReplyToAddress()
    };
  }

  async _sendViaResend({ to, subject, html, text, priority = 'auth' }) {
    const apiKey = String(process.env.RESEND_API_KEY || '').trim();
    if (!apiKey) {
      return {
        delivered: false,
        unconfigured: true,
        recipient: to,
        error: 'Email service is temporarily unavailable. Please try again shortly.'
      };
    }

    const quota = await emailQuotaService.reserve({ priority });
    if (!quota.allowed) {
      return {
        delivered: false,
        quotaExceeded: true,
        rateLimited: true,
        statusCode: 429,
        recipient: to,
        error: quota.reason || 'Daily or monthly email sending limit reached. Please try again later.'
      };
    }

    let res;
    try {
      res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`
        },
        body: JSON.stringify({
          from: this._getFromAddress(),
          reply_to: this._getReplyToAddress(),
          to: [to],
          subject,
          html,
          ...(text ? { text } : {})
        }),
        signal: AbortSignal.timeout(8000)
      });
    } catch (networkErr) {
      // Do NOT release quota on ambiguous timeout/network errors where Resend may have accepted the request
      throw networkErr;
    }

    const data = await res.json().catch(() => ({}));
    if (res.status === 429) {
      await emailQuotaService.release(quota.reservation);
      return {
        delivered: false,
        rateLimited: true,
        statusCode: 429,
        recipient: to,
        error: 'Email service is temporarily busy. Please wait a minute and try again.'
      };
    }
    if (!res.ok) {
      if (res.status >= 400 && res.status < 500) {
        await emailQuotaService.release(quota.reservation);
      }
      const msg = String(data?.message || `Email provider HTTP error ${res.status}`).slice(0, 180);
      return {
        delivered: false,
        statusCode: res.status,
        recipient: to,
        error: msg
      };
    }

    return {
      delivered: true,
      provider: 'resend',
      providerMessageId: String(data?.id || '').slice(0, 120),
      recipient: to
    };
  }

  _wrapBrandedEmail({ heading, bodyHtml }) {
    const safeHeading = escapeHtml(heading);
    const replyTo = escapeHtml(this._getReplyToAddress());
    return `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background-color:#F1F5F9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;color:#0F172A;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color:#F1F5F9;padding:28px 12px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background:#FFFFFF;border-radius:20px;overflow:hidden;border:1px solid #E2E8F0;">
          <tr>
            <td style="background:linear-gradient(135deg,#082B61 0%,#2563EB 100%);padding:22px 28px;color:#FFFFFF;">
              <div style="font-size:21px;font-weight:900;letter-spacing:-0.02em;">NimuFly</div>
              <div style="font-size:12px;color:#DBEAFE;font-weight:600;margin-top:2px;">On time, every time.</div>
            </td>
          </tr>
          <tr>
            <td style="padding:28px;">
              <h1 style="margin:0 0 12px;font-size:20px;font-weight:800;color:#082B61;">${safeHeading}</h1>
              ${bodyHtml}
            </td>
          </tr>
          <tr>
            <td style="background:#F8FAFC;border-top:1px solid #E2E8F0;padding:16px 28px;font-size:11px;color:#64748B;line-height:1.5;">
              NimuFly &bull; Need help? Reply to this email or write to <a href="mailto:${replyTo}" style="color:#2563EB;text-decoration:none;">${replyTo}</a>.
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
   * Send Email Verification Link (used for account verification links & resends)
   */
  async sendVerificationEmail({ user, verificationToken }) {
    const clientUrl = this._getClientUrl();
    const verificationUrl = `${clientUrl}/verify-email?token=${encodeURIComponent(verificationToken)}`;
    const safeName = escapeHtml(user.firstName || user.name || 'there');
    const safeUrl = escapeHtml(verificationUrl);

    if (this._detectProvider() === 'none') {
      logger.warn(`[EmailService] Cannot send verification email for ${user.email}: RESEND_API_KEY is missing.`);
      return {
        delivered: false,
        unconfigured: true,
        recipient: user.email,
        error: 'Email delivery service is currently unavailable. Please try again shortly.'
      };
    }

    try {
      return await this._sendViaResend({
        to: user.email,
        subject: 'Verify your NimuFly account email address',
        html: this._wrapBrandedEmail({
          heading: 'Verify Your Email Address',
          bodyHtml: `
            <p style="font-size:14px;line-height:1.6;color:#334155;margin:0 0 12px;">Hi ${safeName},</p>
            <p style="font-size:14px;line-height:1.6;color:#334155;margin:0 0 20px;">
              Please verify your email address to secure your NimuFly account and manage your applications.
            </p>
            <div style="margin:24px 0;">
              <a href="${safeUrl}" style="background-color:#2563EB;color:#FFFFFF;padding:12px 24px;border-radius:9999px;text-decoration:none;font-weight:700;font-size:14px;display:inline-block;">
                Verify Email Address
              </a>
            </div>
            <p style="font-size:12px;color:#64748B;line-height:1.5;word-break:break-all;">
              Or copy and paste this link into your browser:<br/>
              <a href="${safeUrl}" style="color:#2563EB;">${safeUrl}</a>
            </p>
            <p style="font-size:11px;color:#94A3B8;margin-top:24px;border-top:1px solid #E2E8F0;padding-top:14px;">
              This verification link expires in 24 hours. If you did not create a NimuFly account, you can safely ignore this email.
            </p>
          `
        }),
        text: `Hi ${user.firstName || user.name || 'there'}, verify your NimuFly email address using this link (expires in 24 hours): ${verificationUrl}`
      });
    } catch (err) {
      logger.error(`[EmailService] Failed to send verification email: ${err.message}`);
      return { delivered: false, error: err.message, recipient: user.email };
    }
  }

  /**
   * Send Password Reset Token Link
   */
  async sendPasswordResetEmail({ user, resetToken }) {
    const clientUrl = this._getClientUrl();
    const resetUrl = `${clientUrl}/reset-password?token=${encodeURIComponent(resetToken)}`;
    const safeName = escapeHtml(user.firstName || user.name || 'there');
    const safeUrl = escapeHtml(resetUrl);

    if (this._detectProvider() === 'none') {
      logger.warn(`[EmailService] Cannot send password reset email for ${user.email}: RESEND_API_KEY is missing.`);
      return {
        delivered: false,
        unconfigured: true,
        recipient: user.email,
        error: 'Email delivery service is currently unavailable. Please try again shortly.'
      };
    }

    try {
      return await this._sendViaResend({
        to: user.email,
        subject: 'Reset your NimuFly password',
        html: this._wrapBrandedEmail({
          heading: 'Password Reset Request',
          bodyHtml: `
            <p style="font-size:14px;line-height:1.6;color:#334155;margin:0 0 12px;">Hi ${safeName},</p>
            <p style="font-size:14px;line-height:1.6;color:#334155;margin:0 0 20px;">
              We received a request to reset the password for your NimuFly account. Click the button below to choose a new password:
            </p>
            <div style="margin:24px 0;">
              <a href="${safeUrl}" style="background-color:#2563EB;color:#FFFFFF;padding:12px 24px;border-radius:9999px;text-decoration:none;font-weight:700;font-size:14px;display:inline-block;">
                Reset Password
              </a>
            </div>
            <p style="font-size:12px;color:#64748B;line-height:1.5;word-break:break-all;">
              Or copy and paste this link into your browser:<br/>
              <a href="${safeUrl}" style="color:#2563EB;">${safeUrl}</a>
            </p>
            <p style="font-size:11px;color:#94A3B8;margin-top:24px;border-top:1px solid #E2E8F0;padding-top:14px;">
              This link expires in 1 hour and can only be used once. If you did not request this reset, no changes were made to your account.
            </p>
          `
        }),
        text: `Hi ${user.firstName || user.name || 'there'}, reset your NimuFly password using this link (expires in 1 hour): ${resetUrl}`
      });
    } catch (err) {
      logger.error(`[EmailService] Failed to send password reset email: ${err.message}`);
      return { delivered: false, error: err.message, recipient: user.email };
    }
  }

  /**
   * Send 6-digit Email Verification OTP Code via Resend.
   * Never logs OTP codes, never falls back to simulated success.
   */
  async sendVerificationOtpEmail({ email, code, purpose = 'GENERAL' }) {
    const cleanPurpose = String(purpose || 'GENERAL').toUpperCase();
    const copy = OTP_PURPOSE_COPY[cleanPurpose] || OTP_PURPOSE_COPY.GENERAL;
    const safeCode = escapeHtml(code);

    if (this._detectProvider() === 'none') {
      logger.warn(`[EmailService] Email OTP requested (purpose=${cleanPurpose}), but RESEND_API_KEY is missing.`);
      return {
        delivered: false,
        unconfigured: true,
        recipient: email,
        error: 'Email verification service is temporarily unavailable. Please try again shortly.'
      };
    }

    try {
      return await this._sendViaResend({
        to: email,
        subject: `${code} ${copy.subjectSuffix}`,
        html: this._wrapBrandedEmail({
          heading: copy.heading,
          bodyHtml: `
            <p style="font-size:14px;line-height:1.6;color:#334155;margin:0 0 16px;">
              ${escapeHtml(copy.intro)}
            </p>
            <div style="margin:20px 0;background:#F0F4FA;border:1px solid #DBEAFE;border-radius:14px;padding:18px;text-align:center;letter-spacing:8px;font-size:32px;font-weight:900;color:#082B61;font-variant-numeric:tabular-nums;">
              ${safeCode}
            </div>
            <p style="font-size:13px;color:#475569;margin:0 0 14px;line-height:1.5;">
              This code expires in <strong>10 minutes</strong> and can only be used once.
            </p>
            <p style="font-size:11px;color:#64748B;margin:20px 0 0;border-top:1px solid #E2E8F0;padding-top:14px;line-height:1.5;">
              Security reminder: NimuFly will never ask you to share this code with anyone over phone, chat, or email. If you did not request this code, you can safely ignore this message.
            </p>
          `
        }),
        text: `${copy.intro} ${code}. This code expires in 10 minutes. Never share this code with anyone. If you did not request this code, please ignore this email.`
      });
    } catch (err) {
      logger.error(`[EmailService] Failed to send OTP email (purpose=${cleanPurpose}): ${err.message}`);
      return { delivered: false, error: err.message, recipient: email };
    }
  }
  /**
   * Notify the previous email address after a verified email change (best-effort security alert).
   */
  async sendEmailChangedSecurityNotice({ oldEmail, newEmailMasked, userName }) {
    if (this._detectProvider() === 'none' || !oldEmail) return { delivered: false };
    const safeName = escapeHtml(userName || 'there');
    const safeNewMasked = escapeHtml(newEmailMasked || 'a new email address');
    try {
      return await this._sendViaResend({
        to: oldEmail,
        priority: 'auth',
        subject: 'Security alert: Your NimuFly email address was changed',
        html: this._wrapBrandedEmail({
          heading: 'Your Email Address Was Changed',
          bodyHtml: `
            <p style="font-size:14px;line-height:1.6;color:#334155;margin:0 0 12px;">Hi ${safeName},</p>
            <p style="font-size:14px;line-height:1.6;color:#334155;margin:0 0 14px;">
              Your NimuFly account email address was recently changed to <strong>${safeNewMasked}</strong>. All previous active sessions have been signed out.
            </p>
            <p style="font-size:12px;color:#64748B;line-height:1.5;">
              If you did not make this change, contact <a href="mailto:${escapeHtml(this._getReplyToAddress())}" style="color:#2563EB;">${escapeHtml(this._getReplyToAddress())}</a> immediately.
            </p>
          `
        }),
        text: `Security alert: Your NimuFly account email address was changed to ${newEmailMasked}. If this was not you, contact ${this._getReplyToAddress()} immediately.`
      });
    } catch (err) {
      logger.warn(`[EmailService] Security email-change notice failed: ${err.message}`);
      return { delivered: false, error: err.message };
    }
  }
}

export const emailService = new EmailService();
export default emailService;
