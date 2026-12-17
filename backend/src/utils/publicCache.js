/**
 * Bounded In-Process Public Catalogue Cache
 * ---------------------------------------------------------------------------
 * Designed strictly for public non-sensitive reference catalogues (countries,
 * active visas, documentation/flight/hotel catalogue listings).
 *
 * NEVER stores customer accounts, auth/OTP tokens, payments, documents, or URLs.
 * Note: Per-process in-memory cache; horizontal multi-instance deployments on
 * Render do not share invalidations across processes (bounded by short TTL).
 */

export class BoundedPublicCache {
  constructor({ maxEntries = 128, maxMemoryBytes = 8 * 1024 * 1024, defaultTtlMs = 30 * 1000 } = {}) {
    this.maxEntries = maxEntries;
    this.maxMemoryBytes = maxMemoryBytes;
    this.defaultTtlMs = defaultTtlMs;
    this.store = new Map();
    this.inFlight = new Map();
    this.namespaceVersions = new Map();
    this.globalVersion = 0;
    this.approxBytes = 0;
    this.stats = {
      hits: 0,
      misses: 0,
      coalesced: 0,
      evictions: 0,
      invalidations: 0
    };
  }

  _buildKey(namespace, params = {}) {
    const cleanNs = String(namespace || 'default').trim();
    const sortedEntries = Object.entries(params || {})
      .filter(([, v]) => v !== undefined && v !== null && v !== '')
      .sort(([a], [b]) => a.localeCompare(b));
    return `${cleanNs}:${JSON.stringify(sortedEntries)}`;
  }

  _estimateBytes(val) {
    try {
      return Buffer.byteLength(JSON.stringify(val), 'utf8');
    } catch {
      return 1024;
    }
  }

  _deleteKey(key) {
    const entry = this.store.get(key);
    if (!entry) return;
    this.approxBytes = Math.max(0, this.approxBytes - (entry.bytes || 0));
    this.store.delete(key);
  }

  pruneExpired() {
    const now = Date.now();
    for (const [k, entry] of this.store.entries()) {
      if (now >= entry.expiresAt) {
        this._deleteKey(k);
      }
    }
  }

  _evictToBudget(incomingBytes = 0) {
    this.pruneExpired();
    while (
      this.store.size > 0 &&
      (this.store.size >= this.maxEntries || this.approxBytes + incomingBytes > this.maxMemoryBytes)
    ) {
      const oldestKey = this.store.keys().next().value;
      this._deleteKey(oldestKey);
      this.stats.evictions++;
    }
  }

  get(namespace, params = {}) {
    const key = this._buildKey(namespace, params);
    const entry = this.store.get(key);
    if (!entry) return undefined;
    if (Date.now() >= entry.expiresAt) {
      this._deleteKey(key);
      return undefined;
    }
    this.stats.hits++;
    // Refresh insertion order for LRU eviction
    this.store.delete(key);
    this.store.set(key, entry);
    return entry.value;
  }

  set(namespace, params = {}, value, ttlMs = this.defaultTtlMs) {
    if (value === undefined || value === null) return;
    const key = this._buildKey(namespace, params);
    const bytes = this._estimateBytes(value);
    if (bytes > this.maxMemoryBytes * 0.5) {
      return; // Refuse single oversized entry blowing memory budget
    }
    this._deleteKey(key);
    this._evictToBudget(bytes);

    this.store.set(key, {
      namespace: String(namespace || 'default'),
      value,
      bytes,
      expiresAt: Date.now() + Math.max(10, Number(ttlMs) > 0 ? Number(ttlMs) : this.defaultTtlMs)
    });
    this.approxBytes += bytes;
  }

  getNamespaceVersion(namespace) {
    const cleanNs = String(namespace || 'default').trim();
    return this.namespaceVersions.get(cleanNs) || 0;
  }

  async getOrFetch(namespace, params = {}, fetcher, ttlMs = this.defaultTtlMs) {
    const cleanNs = String(namespace || 'default').trim();
    const key = this._buildKey(cleanNs, params);
    const cached = this.get(cleanNs, params);
    if (cached !== undefined) {
      return cached;
    }

    if (this.inFlight.has(key)) {
      this.stats.coalesced++;
      return this.inFlight.get(key);
    }

    this.stats.misses++;
    const startNsVersion = this.getNamespaceVersion(cleanNs);
    const startGlobalVersion = this.globalVersion;
    const promise = (async () => {
      try {
        const result = await fetcher();
        const stillFresh =
          this.getNamespaceVersion(cleanNs) === startNsVersion &&
          this.globalVersion === startGlobalVersion;
        if (stillFresh && result !== undefined && result !== null) {
          this.set(cleanNs, params, result, ttlMs);
        }
        return result;
      } finally {
        if (this.inFlight.get(key) === promise) {
          this.inFlight.delete(key);
        }
      }
    })();

    this.inFlight.set(key, promise);
    return promise;
  }

  invalidateNamespace(namespace) {
    const cleanNs = String(namespace || '').trim();
    this.namespaceVersions.set(cleanNs, (this.namespaceVersions.get(cleanNs) || 0) + 1);
    const prefix = `${cleanNs}:`;
    let removed = 0;
    for (const key of Array.from(this.store.keys())) {
      if (key.startsWith(prefix)) {
        this._deleteKey(key);
        removed++;
      }
    }
    for (const key of Array.from(this.inFlight.keys())) {
      if (key.startsWith(prefix)) {
        this.inFlight.delete(key);
      }
    }
    if (removed > 0) this.stats.invalidations += removed;
    return removed;
  }

  invalidateAll() {
    this.globalVersion++;
    const count = this.store.size;
    this.store.clear();
    this.inFlight.clear();
    this.approxBytes = 0;
    this.stats.invalidations += count;
    return count;
  }

  getStats() {
    this.pruneExpired();
    const totalLookups = this.stats.hits + this.stats.misses;
    return {
      ...this.stats,
      entries: this.store.size,
      maxEntries: this.maxEntries,
      approxBytes: this.approxBytes,
      maxMemoryBytes: this.maxMemoryBytes,
      hitRatePct: totalLookups > 0 ? Number(((this.stats.hits / totalLookups) * 100).toFixed(2)) : 0
    };
  }
}

export const publicCache = new BoundedPublicCache({
  maxEntries: 128,
  maxMemoryBytes: 8 * 1024 * 1024,
  defaultTtlMs: 30 * 1000
});

export default publicCache;
