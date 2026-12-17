import crypto from 'crypto';
import { monitorEventLoopDelay } from 'perf_hooks';

const MAX_LATENCY_SAMPLES = 256;

class BoundedMetricsCollector {
  constructor() {
    this.startedAt = new Date().toISOString();
    this.requestsTotal = 0;
    this.activeRequests = 0;
    this.statusCounts = { s2xx: 0, s3xx: 0, s4xx: 0, s5xx: 0 };
    this.rateLimitRejections = 0;
    this.paymentReconciliationFailures = 0;
    this.ocrStats = {
      processed: 0,
      timeouts: 0,
      queueRejections: 0,
      memoryRejections: 0
    };
    this.latencySamples = [];
    this.elMonitor = monitorEventLoopDelay({ resolution: 20 });
    this.elMonitor.enable();
    if (typeof this.elMonitor.unref === 'function') {
      // Do not keep process alive solely for monitor
    }
  }

  recordLatency(ms) {
    if (!Number.isFinite(ms)) return;
    if (this.latencySamples.length >= MAX_LATENCY_SAMPLES) {
      this.latencySamples.shift();
    }
    this.latencySamples.push(ms);
  }

  recordPaymentReconciliationFailure() {
    this.paymentReconciliationFailures++;
  }

  recordOcrOutcome(type) {
    if (type === 'processed') this.ocrStats.processed++;
    else if (type === 'timeout') this.ocrStats.timeouts++;
    else if (type === 'queueRejected') this.ocrStats.queueRejections++;
    else if (type === 'memoryRejected') this.ocrStats.memoryRejections++;
  }

  getSnapshot({ cacheStats = null, ocrQueue = null, dbConnected = false } = {}) {
    const sorted = [...this.latencySamples].sort((a, b) => a - b);
    const pct = (p) => {
      if (sorted.length === 0) return 0;
      const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
      return Number(sorted[idx].toFixed(2));
    };
    const mem = process.memoryUsage();
    return {
      startedAt: this.startedAt,
      uptimeSeconds: Math.floor(process.uptime()),
      databaseConnected: Boolean(dbConnected),
      requestsTotal: this.requestsTotal,
      activeRequests: this.activeRequests,
      statusCounts: { ...this.statusCounts },
      rateLimitRejections: this.rateLimitRejections,
      paymentReconciliationFailures: this.paymentReconciliationFailures,
      latencyMs: {
        samples: sorted.length,
        p50: pct(50),
        p95: pct(95)
      },
      eventLoopDelayMs: {
        mean: Number((this.elMonitor.mean / 1e6).toFixed(2)),
        p95: Number((this.elMonitor.percentile(95) / 1e6).toFixed(2))
      },
      memoryMB: {
        rss: Number((mem.rss / 1048576).toFixed(1)),
        heapUsed: Number((mem.heapUsed / 1048576).toFixed(1)),
        heapTotal: Number((mem.heapTotal / 1048576).toFixed(1)),
        external: Number((mem.external / 1048576).toFixed(1))
      },
      ocr: {
        ...this.ocrStats,
        ...(ocrQueue || {})
      },
      cache: cacheStats || null
    };
  }
}

export const metricsCollector = new BoundedMetricsCollector();

export function requestMetricsMiddleware(req, res, next) {
  const inboundId = typeof req.headers['x-request-id'] === 'string'
    ? req.headers['x-request-id'].replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64)
    : '';
  const requestId = inboundId || crypto.randomUUID();
  req.requestId = requestId;
  res.setHeader('X-Request-Id', requestId);

  const start = process.hrtime.bigint();
  metricsCollector.requestsTotal++;
  metricsCollector.activeRequests++;

  res.on('finish', () => {
    metricsCollector.activeRequests = Math.max(0, metricsCollector.activeRequests - 1);
    const ms = Number(process.hrtime.bigint() - start) / 1e6;
    metricsCollector.recordLatency(ms);

    const status = res.statusCode || 200;
    if (status >= 500) metricsCollector.statusCounts.s5xx++;
    else if (status >= 400) {
      metricsCollector.statusCounts.s4xx++;
      if (status === 429) metricsCollector.rateLimitRejections++;
    } else if (status >= 300) metricsCollector.statusCounts.s3xx++;
    else metricsCollector.statusCounts.s2xx++;
  });

  next();
}

export default metricsCollector;
