import mongoose from 'mongoose';
import { EmailQuotaCounter } from '../models/EmailQuotaCounter.js';
import { env } from '../config/environment.js';
import { logger } from '../utils/logger.js';

const INDEX_CHECK_SUCCESS_TTL_MS = 60 * 1000;
const INDEX_CHECK_FAILURE_TTL_MS = 10 * 1000;

function isDbConnected() {
  return mongoose.connection?.readyState === 1;
}

function getPeriodKeys(now = new Date()) {
  const y = now.getUTCFullYear();
  const m = String(now.getUTCMonth() + 1).padStart(2, '0');
  const d = String(now.getUTCDate()).padStart(2, '0');
  const dayKey = `day:${y}-${m}-${d}`;
  const monthKey = `month:${y}-${m}`;
  const dayExpiresAt = new Date(Date.UTC(y, now.getUTCMonth(), now.getUTCDate() + 3));
  const monthExpiresAt = new Date(Date.UTC(y, now.getUTCMonth() + 2, 1));
  return { dayKey, monthKey, dayExpiresAt, monthExpiresAt };
}

function getLimits() {
  const dailyLimit = Math.max(1, Number(env.EMAIL_DAILY_LIMIT || 100));
  const monthlyLimit = Math.max(1, Number(env.EMAIL_MONTHLY_LIMIT || 3000));
  const authReserveDaily = Math.min(dailyLimit, Math.max(0, Number(env.EMAIL_AUTH_RESERVE_DAILY || 30)));
  const notificationDailyBudget = Math.max(0, dailyLimit - authReserveDaily);
  return { dailyLimit, monthlyLimit, authReserveDaily, notificationDailyBudget };
}

/**
 * Atomically reserves one email send slot across ALL Resend delivery paths
 * (registration/login/checkout/email-change OTP, email verification, password reset,
 * and transactional notifications) using MongoDB conditional `findOneAndUpdate`.
 *
 * Security & Concurrency Guarantees:
 * - Requires the `emailquotacounters` collection with unique `key_1` index and TTL `expiresAt_1` index.
 *   Because `database.js` enforces `autoIndex: false`, missing indexes fail closed instead of silently
 *   degrading concurrency safety.
 * - Rolls back `dayKey` reservation cleanly on ANY partial failure (limit exceeded OR error) during `monthKey`.
 * - `priority === 'notification'` stops at `dailyLimit - authReserveDaily`, protecting `authReserveDaily`
 *   daily slots for authentication/security emails even under concurrent bursts.
 */
class EmailQuotaService {
  constructor() {
    this._indexCache = { verified: false, checkedAt: 0, reason: '' };
  }

  _resetIndexCacheForTests() {
    this._indexCache = { verified: false, checkedAt: 0, reason: '' };
  }

  async verifyRequiredIndexes({ force = false } = {}) {
    if (!isDbConnected()) {
      return { ok: true, offline: true, reason: '' };
    }
    const nowMs = Date.now();
    const ttl = this._indexCache.verified ? INDEX_CHECK_SUCCESS_TTL_MS : INDEX_CHECK_FAILURE_TTL_MS;
    if (!force && this._indexCache.checkedAt > 0 && nowMs - this._indexCache.checkedAt < ttl) {
      return { ok: this._indexCache.verified, reason: this._indexCache.reason };
    }

    try {
      const col = EmailQuotaCounter.collection;
      if (!col || typeof col.indexes !== 'function') {
        throw new Error('EmailQuotaCounter collection handle unavailable');
      }
      const indexes = await col.indexes();
      const hasUniqueKey = indexes.some(
        (idx) => idx?.key?.key === 1 && Object.keys(idx.key).length === 1 && idx.unique === true
      );
      const hasTtlExpiry = indexes.some(
        (idx) =>
          idx?.key?.expiresAt === 1 &&
          Object.keys(idx.key).length === 1 &&
          idx.expireAfterSeconds === 0
      );

      if (!hasUniqueKey || !hasTtlExpiry) {
        const missing = [
          ...(!hasUniqueKey ? ['unique key_1'] : []),
          ...(!hasTtlExpiry ? ['TTL expiresAt_1'] : [])
        ];
        const reason = `Email quota indexes missing (${missing.join(', ')}). Run upgradeEmailFirstProdTransition.js before live email delivery.`;
        this._indexCache = { verified: false, checkedAt: nowMs, reason };
        logger.error(`[EmailQuotaService] ${reason}`);
        return { ok: false, reason };
      }

      this._indexCache = { verified: true, checkedAt: nowMs, reason: '' };
      return { ok: true, reason: '' };
    } catch (err) {
      const reason = `Email quota index check failed (${err?.message || 'collection missing'}). Run upgradeEmailFirstProdTransition.js before live email delivery.`;
      this._indexCache = { verified: false, checkedAt: nowMs, reason };
      logger.error(`[EmailQuotaService] ${reason}`);
      return { ok: false, reason };
    }
  }

  async _ensureCounter(key, period, expiresAt) {
    try {
      await EmailQuotaCounter.updateOne(
        { key },
        { $setOnInsert: { key, period, totalSent: 0, authSent: 0, notificationSent: 0, expiresAt } },
        { upsert: true }
      );
    } catch (err) {
      if (err?.code !== 11000) throw err;
    }
  }

  async _tryIncrement(key, period, expiresAt, maxTotal, field) {
    await this._ensureCounter(key, period, expiresAt);
    return EmailQuotaCounter.findOneAndUpdate(
      { key, totalSent: { $lt: maxTotal } },
      { $inc: { totalSent: 1, [field]: 1 } },
      { new: true }
    );
  }

  async _decrement(key, field) {
    try {
      await EmailQuotaCounter.findOneAndUpdate(
        { key, totalSent: { $gt: 0 } },
        { $inc: { totalSent: -1, [field]: -1 } }
      );
    } catch (err) {
      logger.warn('[EmailQuotaService] Failed to release reserved quota slot:', err?.message);
    }
  }

  /**
   * Reserve a quota slot BEFORE calling Resend.
   * Returns `{ allowed, reservation, reason, indexMissing }`.
   */
  async reserve({ priority = 'notification', now = new Date() } = {}) {
    const limits = getLimits();
    if (!isDbConnected()) {
      return { allowed: true, reservation: null, reason: '', limits, offline: true };
    }

    const indexCheck = await this.verifyRequiredIndexes();
    if (!indexCheck.ok) {
      return {
        allowed: false,
        reservation: null,
        indexMissing: true,
        reason: indexCheck.reason,
        limits
      };
    }

    const isAuth = priority === 'auth';
    const field = isAuth ? 'authSent' : 'notificationSent';
    const maxDaily = isAuth ? limits.dailyLimit : limits.notificationDailyBudget;
    const maxMonthly = limits.monthlyLimit;
    const { dayKey, monthKey, dayExpiresAt, monthExpiresAt } = getPeriodKeys(now);

    let dayReserved = false;
    try {
      const dayDoc = await this._tryIncrement(dayKey, 'DAY', dayExpiresAt, maxDaily, field);
      if (!dayDoc) {
        return {
          allowed: false,
          reservation: null,
          reason: isAuth
            ? `Daily email sending limit reached (${limits.dailyLimit}/${limits.dailyLimit}).`
            : `Daily notification email budget reached (reserving ${limits.authReserveDaily} slots for authentication/security emails).`,
          limits
        };
      }
      dayReserved = true;

      const monthDoc = await this._tryIncrement(monthKey, 'MONTH', monthExpiresAt, maxMonthly, field);
      if (!monthDoc) {
        await this._decrement(dayKey, field);
        dayReserved = false;
        return {
          allowed: false,
          reservation: null,
          reason: `Monthly email sending limit reached (${limits.monthlyLimit}/${limits.monthlyLimit}).`,
          limits
        };
      }

      return {
        allowed: true,
        reservation: { dayKey, monthKey, field },
        reason: '',
        limits
      };
    } catch (err) {
      if (dayReserved) {
        await this._decrement(dayKey, field);
      }
      logger.warn('[EmailQuotaService] Quota reservation failed closed:', err?.message);
      return {
        allowed: false,
        reservation: null,
        reason: 'Email quota service temporarily unavailable. Please try again shortly.',
        limits
      };
    }
  }

  /**
   * Release a previously reserved slot ONLY when Resend definitively did not accept the email
   * (e.g., 4xx rejection or 429). Never release on timeout/5xx/uncertain outcomes.
   */
  async release(reservation) {
    if (!reservation || !isDbConnected()) return;
    await Promise.all([
      this._decrement(reservation.dayKey, reservation.field),
      this._decrement(reservation.monthKey, reservation.field)
    ]);
  }

  async getUsage(now = new Date()) {
    const limits = getLimits();
    const { dayKey, monthKey } = getPeriodKeys(now);
    const indexStatus = await this.verifyRequiredIndexes();
    let day = null;
    let month = null;

    if (isDbConnected() && indexStatus.ok) {
      try {
        [day, month] = await Promise.all([
          EmailQuotaCounter.findOne({ key: dayKey }).lean(),
          EmailQuotaCounter.findOne({ key: monthKey }).lean()
        ]);
      } catch (err) {
        logger.warn('[EmailQuotaService] Failed to load quota usage:', err?.message);
      }
    }

    const sentToday = Number(day?.totalSent || 0);
    const authSentToday = Number(day?.authSent || 0);
    const notificationSentToday = Number(day?.notificationSent || 0);
    const sentThisMonth = Number(month?.totalSent || 0);
    const authSentThisMonth = Number(month?.authSent || 0);
    const notificationSentThisMonth = Number(month?.notificationSent || 0);

    return {
      ...limits,
      indexesReady: Boolean(indexStatus.ok),
      ...(indexStatus.reason ? { indexError: indexStatus.reason } : {}),
      sentToday,
      authSentToday,
      notificationSentToday,
      sentThisMonth,
      authSentThisMonth,
      notificationSentThisMonth,
      dailyRemainingTotal: Math.max(0, limits.dailyLimit - sentToday),
      dailyRemainingForNotifications: Math.max(0, limits.notificationDailyBudget - sentToday),
      monthlyRemaining: Math.max(0, limits.monthlyLimit - sentThisMonth),
      dailyNearLimit: sentToday >= Math.floor(limits.notificationDailyBudget * 0.8),
      monthlyNearLimit: sentThisMonth >= Math.floor(limits.monthlyLimit * 0.8),
      notificationQuotaExhausted:
        !indexStatus.ok || sentToday >= limits.notificationDailyBudget || sentThisMonth >= limits.monthlyLimit
    };
  }
}

export const emailQuotaService = new EmailQuotaService();
export default emailQuotaService;
