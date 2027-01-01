import { logger } from '../utils/logger.js';

class SmsService {
  constructor() {
    this.provider = this._detectProvider();
    if (this.provider === 'none') {
      logger.info('[SmsService] No live SMS provider configured (TWILIO_ACCOUNT_SID or SMS_API_KEY missing).');
    } else {
      logger.info(`[SmsService] Initialized with provider: ${this.provider.toUpperCase()}`);
    }
  }

  _isSmsEnabled() {
    return String(process.env.SMS_ENABLED || '').trim().toLowerCase() === 'true';
  }

  _detectProvider() {
    // SMS infrastructure is intentionally disabled in production until the client enables SMS/DLT.
    // Adapters (MSG91, Fast2SMS, Twilio) remain intact for future activation via SMS_ENABLED=true.
    if (!this._isSmsEnabled()) {
      return 'none';
    }

    const preferred = String(process.env.SMS_PROVIDER || '').trim().toLowerCase();

    const hasMsg91Auth = Boolean(String(process.env.MSG91_AUTH_KEY || '').trim());
    const hasMsg91Sender = Boolean(String(process.env.MSG91_SENDER_ID || '').trim());
    const hasMsg91OtpTpl = Boolean(
      String(process.env.MSG91_OTP_TEMPLATE_ID || '').trim() ||
      String(process.env.MSG91_AUTH_OTP_TEMPLATE_ID || '').trim() ||
      String(process.env.MSG91_CHECKOUT_OTP_TEMPLATE_ID || '').trim()
    );
    const msg91Ready = hasMsg91Auth && hasMsg91Sender && hasMsg91OtpTpl;

    if (preferred === 'msg91') {
      return msg91Ready ? 'msg91' : 'none';
    }
    if (process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN && process.env.TWILIO_PHONE_NUMBER) {
      return 'twilio';
    }
    if (process.env.FAST2SMS_API_KEY) {
      return 'fast2sms';
    }
    if (msg91Ready) {
      return 'msg91';
    }
    return 'none';
  }

  _resolveMsg91OtpTemplateId(purpose = '') {
    const cleanPurpose = String(purpose || '').trim().toUpperCase();
    if (cleanPurpose === 'CHECKOUT_OTP') {
      return String(
        process.env.MSG91_CHECKOUT_OTP_TEMPLATE_ID ||
        process.env.MSG91_OTP_TEMPLATE_ID ||
        ''
      ).trim();
    }
    return String(
      process.env.MSG91_AUTH_OTP_TEMPLATE_ID ||
      process.env.MSG91_OTP_TEMPLATE_ID ||
      ''
    ).trim();
  }

  getProviderStatus() {
    const enabled = this._isSmsEnabled();
    const active = this._detectProvider();
    return {
      enabled,
      futureScope: true,
      provider: active,
      configured: active !== 'none',
      msg91Configured: Boolean(
        String(process.env.MSG91_AUTH_KEY || '').trim() &&
        String(process.env.MSG91_SENDER_ID || '').trim()
      ),
      msg91AuthTemplateConfigured: Boolean(
        String(process.env.MSG91_AUTH_OTP_TEMPLATE_ID || process.env.MSG91_OTP_TEMPLATE_ID || '').trim()
      ),
      msg91CheckoutTemplateConfigured: Boolean(
        String(process.env.MSG91_CHECKOUT_OTP_TEMPLATE_ID || process.env.MSG91_OTP_TEMPLATE_ID || '').trim()
      )
    };
  }

  isConfigured() {
    return this._detectProvider() !== 'none';
  }

  /**
   * Dispatches backend-generated OTP via configured SMS provider.
   * Disabled by default; SMS adapters remain intact for future scope.
   */
  async sendOtpSms({ phone, code, purpose = '' }) {
    if (!this._isSmsEnabled()) {
      return {
        delivered: false,
        disabled: true,
        unconfigured: true,
        error: 'SMS verification is disabled. Please verify using your email address.'
      };
    }

    const provider = this._detectProvider();
    if (provider === 'none') {
      logger.warn('[SmsService] Attempted to send SMS OTP, but no live SMS provider is configured.');
      return {
        delivered: false,
        unconfigured: true,
        error: 'SMS service configuration is required in deployment environment to dispatch live SMS.'
      };
    }

    try {
      if (provider === 'twilio') {
        const sid = process.env.TWILIO_ACCOUNT_SID;
        const auth = Buffer.from(`${sid}:${process.env.TWILIO_AUTH_TOKEN}`).toString('base64');
        const params = new URLSearchParams();
        params.append('To', phone);
        params.append('From', process.env.TWILIO_PHONE_NUMBER);
        params.append('Body', `Your NimuFly verification code is: ${code}. Valid for 10 minutes.`);

        const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${sid}/Messages.json`, {
          method: 'POST',
          headers: {
            Authorization: `Basic ${auth}`,
            'Content-Type': 'application/x-www-form-urlencoded'
          },
          body: params.toString(),
          signal: AbortSignal.timeout(8000)
        });

        if (!res.ok) {
          const errData = await res.json().catch(() => ({}));
          throw new Error(errData.message || `Twilio HTTP error ${res.status}`);
        }

        return { delivered: true, provider: 'twilio' };
      }

      if (provider === 'fast2sms') {
        const digitsOnly = String(phone || '').replace(/\D/g, '');
        const domesticNumber = digitsOnly.replace(/^91(?=\d{10}$)/, '');
        if (!/^[6-9]\d{9}$/.test(domesticNumber)) {
          return { delivered: false, error: 'Fast2SMS OTP route supports valid 10-digit Indian mobile numbers (+91) only.' };
        }
        const res = await fetch('https://www.fast2sms.com/dev/bulkV2', {
          method: 'POST',
          headers: {
            authorization: process.env.FAST2SMS_API_KEY,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({
            route: 'otp',
            variables_values: code,
            numbers: domesticNumber
          }),
          signal: AbortSignal.timeout(8000)
        });

        if (!res.ok) {
          throw new Error(`Fast2SMS HTTP error ${res.status}`);
        }

        return { delivered: true, provider: 'fast2sms' };
      }

      if (provider === 'msg91') {
        const authKey = String(process.env.MSG91_AUTH_KEY || '').trim();
        const senderId = String(process.env.MSG91_SENDER_ID || '').trim();
        const templateId = this._resolveMsg91OtpTemplateId(purpose);
        if (!authKey || !senderId || !templateId) {
          return {
            delivered: false,
            unconfigured: true,
            error: 'MSG91 OTP configuration incomplete (requires MSG91_AUTH_KEY, MSG91_SENDER_ID, and approved OTP DLT template ID).'
          };
        }

        // Normalize mobile for MSG91 Flow API (country code + digits, e.g. 919876543210)
        const digitsOnly = String(phone || '').replace(/\D/g, '');
        const normalizedMobile = digitsOnly.length === 10 ? `91${digitsOnly}` : digitsOnly;
        if (!/^\d{11,15}$/.test(normalizedMobile)) {
          return { delivered: false, error: 'MSG91 OTP delivery requires a valid mobile number with country code.' };
        }

        // Uses MSG91 Flow API (NOT /api/v5/otp) so our backend remains the sole OTP generator & verifier.
        const otpVarName = String(process.env.MSG91_OTP_VAR_NAME || 'OTP').trim() || 'OTP';
        const res = await fetch('https://control.msg91.com/api/v5/flow/', {
          method: 'POST',
          headers: {
            authkey: authKey,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({
            template_id: templateId,
            sender: senderId,
            short_url: '0',
            recipients: [
              {
                mobiles: normalizedMobile,
                [otpVarName]: String(code || '')
              }
            ]
          }),
          signal: AbortSignal.timeout(8000)
        });

        const data = await res.json().catch(() => ({}));
        if (!res.ok || String(data?.type || '').toLowerCase() === 'error') {
          throw new Error(data?.message || `MSG91 Flow HTTP error ${res.status}`);
        }

        return { delivered: true, provider: 'msg91' };
      }

      return { delivered: false, error: 'Unknown SMS provider configuration.' };
    } catch (err) {
      logger.error(`[SmsService] SMS dispatch failed for ${phone}: ${err.message}`);
      return { delivered: false, error: err.message };
    }
  }
}

export const smsService = new SmsService();
export default smsService;
