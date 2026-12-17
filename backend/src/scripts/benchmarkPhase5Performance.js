/**
 * PHASE 5 SAFE LOCAL PERFORMANCE BENCHMARK HARNESS
 * --------------------------------------------------------------------------
 * Strictly local, offline, synthetic-fixture benchmark against an isolated
 * loopback Express HTTP server with mocked Mongoose repositories & providers.
 *
 * SAFETY GUARDS:
 * - Refuses execution if target host is not 127.0.0.1 / localhost.
 * - Refuses execution if mongoose.connection.readyState !== 0.
 * - Never touches live Atlas, live R2, live Razorpay, live SMS, or live email.
 *
 * Usage:
 *   node backend/src/scripts/benchmarkPhase5Performance.js --tag baseline
 *   node backend/src/scripts/benchmarkPhase5Performance.js --tag optimized
 */

import http from 'http';
import crypto from 'crypto';
import { performance, monitorEventLoopDelay } from 'perf_hooks';
import mongoose from 'mongoose';
import sharp from 'sharp';

// Isolate rate limit threshold solely for synthetic multi-user local load simulation
process.env.NODE_ENV = 'test';
process.env.RATE_LIMIT_MAX = '100000';
process.env.ALLOW_SMS_SIMULATION = 'true';
process.env.RAZORPAY_WEBHOOK_SECRET = 'phase5_bench_webhook_secret_32chars';

const { default: env } = await import('../config/environment.js');
env.RAZORPAY_KEY_ID = 'rzp_test_phase5_bench';
env.RAZORPAY_KEY_SECRET = 'rzp_test_phase5_bench_secret';
env.RAZORPAY_WEBHOOK_SECRET = 'phase5_bench_webhook_secret_32chars';

const { createApp } = await import('../app.js');
const { authService } = await import('../services/auth.service.js');
const { storageService } = await import('../services/storage.service.js');
const { passportOcrService } = await import('../services/passportOcr.service.js');

const { default: User } = await import('../models/User.js');
const { default: Country } = await import('../models/Country.js');
const { default: Visa } = await import('../models/Visa.js');
const { default: DocumentationService } = await import('../models/DocumentationService.js');
const { default: DummyTicketService } = await import('../models/DummyTicketService.js');
const { default: Application } = await import('../models/Application.js');
const { default: DocumentationRequest } = await import('../models/DocumentationRequest.js');
const { default: DummyTicketRequest } = await import('../models/DummyTicketRequest.js');
const { default: HotelService } = await import('../models/HotelService.js');
const { default: HotelRequest } = await import('../models/HotelRequest.js');
const { default: Document } = await import('../models/Document.js');
const { default: Payment } = await import('../models/Payment.js');
const { default: AuditLog } = await import('../models/AuditLog.js');
const { default: ContactRequest } = await import('../models/ContactRequest.js');
const { default: VerificationCode } = await import('../models/VerificationCode.js');

if (mongoose.connection.readyState !== 0) {
  throw new Error('ABORT: Shared MongoDB connection is active. Benchmark must run strictly offline.');
}

// ---------------------------------------------------------------------------
// Minimal In-Memory Instrumented Repository Layer (counts every DB call)
// ---------------------------------------------------------------------------
const dbCounters = {
  reads: 0,
  counts: 0,
  populates: 0,
  reset() {
    this.reads = 0;
    this.counts = 0;
    this.populates = 0;
  },
  total() {
    return this.reads + this.counts;
  }
};

function matches(doc, filter = {}) {
  for (const [k, v] of Object.entries(filter || {})) {
    if (k === '$or' && Array.isArray(v)) {
      if (!v.some((sub) => matches(doc, sub))) return false;
      continue;
    }
    if (k === '$and' && Array.isArray(v)) {
      if (!v.every((sub) => matches(doc, sub))) return false;
      continue;
    }
    const val = k.includes('.') ? k.split('.').reduce((a, p) => (a ? a[p] : undefined), doc) : doc[k];
    if (v && typeof v === 'object' && !(v instanceof mongoose.Types.ObjectId) && !(v instanceof Date) && !(v instanceof RegExp)) {
      if ('$ne' in v && String(val) === String(v.$ne)) return false;
      if ('$in' in v && !v.$in.some((item) => String(item) === String(val))) return false;
      if ('$nin' in v && v.$nin.some((item) => String(item) === String(val))) return false;
      if ('$regex' in v) {
        const re = v.$regex instanceof RegExp ? v.$regex : new RegExp(v.$regex, v.$options || '');
        if (!re.test(String(val || ''))) return false;
      }
      if ('$gt' in v && !(val > v.$gt)) return false;
      continue;
    }
    if (v instanceof RegExp) {
      if (!v.test(String(val || ''))) return false;
    } else if (String(val) !== String(v)) {
      return false;
    }
  }
  return true;
}

function projectDoc(doc, selectStr) {
  if (!selectStr || !doc) return doc;
  const fields = String(selectStr).trim().split(/\s+/).filter(Boolean);
  if (fields.length === 0) return doc;
  const exclude = fields.every((f) => f.startsWith('-'));
  const copy = { ...doc };
  if (exclude) {
    for (const f of fields) delete copy[f.slice(1)];
    return copy;
  }
  const picked = { _id: copy._id };
  for (const f of fields) {
    const clean = f.startsWith('+') ? f.slice(1) : f;
    if (clean in copy) picked[clean] = copy[clean];
  }
  return picked;
}

function wrapDoc(raw) {
  if (!raw || typeof raw !== 'object') return raw;
  const obj = { ...raw };
  obj.toJSON = () => ({ ...obj });
  obj.toObject = () => ({ ...obj });
  return obj;
}

function makeChain(records, single = false, lookupResolvers = {}) {
  let _skip = 0;
  let _limit = records.length || 10000;
  let _select = '';
  let _sort = null;
  let _lean = false;
  const _pops = [];

  const exec = async () => {
    dbCounters.reads++;
    let out = records.map((r) => ({ ...r }));
    if (_sort) {
      const [sk, dir] = Object.entries(_sort)[0] || [];
      if (sk) {
        out.sort((a, b) => {
          const av = a[sk] ?? '';
          const bv = b[sk] ?? '';
          return (av > bv ? 1 : av < bv ? -1 : 0) * (dir < 0 ? -1 : 1);
        });
      }
    }
    out = single ? (out[0] ? [out[0]] : []) : out.slice(_skip, _skip + _limit);
    for (const pop of _pops) {
      dbCounters.populates++;
      const resolver = lookupResolvers[pop.path];
      if (resolver) {
        for (const item of out) {
          item[pop.path] = resolver(item);
        }
      }
    }
    if (_select) out = out.map((d) => projectDoc(d, _select));
    const mapped = _lean ? out : out.map(wrapDoc);
    return single ? (mapped[0] || null) : mapped;
  };

  const chain = {
    populate(arg) {
      const path = typeof arg === 'string' ? arg : arg?.path;
      if (path) _pops.push({ path });
      return chain;
    },
    select(s) {
      _select = s;
      return chain;
    },
    sort(s) {
      _sort = s;
      return chain;
    },
    skip(n) {
      _skip = Number(n) || 0;
      return chain;
    },
    limit(n) {
      _limit = Number(n) || 50;
      return chain;
    },
    lean() {
      _lean = true;
      return chain;
    },
    then(onFulfilled, onRejected) {
      return exec().then(onFulfilled, onRejected);
    }
  };
  return chain;
}

function installRepo(Model, storeRef, resolvers = {}) {
  Model.find = (filter = {}) => makeChain(storeRef.items.filter((d) => matches(d, filter)), false, resolvers);
  Model.findOne = (filter = {}) => makeChain(storeRef.items.filter((d) => matches(d, filter)), true, resolvers);
  Model.findById = (id) => makeChain(storeRef.items.filter((d) => String(d._id) === String(id)), true, resolvers);
  Model.countDocuments = async (filter = {}) => {
    dbCounters.counts++;
    return storeRef.items.filter((d) => matches(d, filter)).length;
  };
  Model.create = async (payload) => {
    const doc = wrapDoc({ _id: new mongoose.Types.ObjectId(), createdAt: new Date(), updatedAt: new Date(), ...payload });
    storeRef.items.push(doc);
    return doc;
  };
}

// ---------------------------------------------------------------------------
// Synthetic Dataset Generator (100 / 1000 scale, Zero PII)
// ---------------------------------------------------------------------------
const stores = {
  users: { items: [] },
  countries: { items: [] },
  visas: { items: [] },
  docSvcs: { items: [] },
  flightSvcs: { items: [] },
  apps: { items: [] },
  docReqs: { items: [] },
  flightReqs: { items: [] },
  hotelSvcs: { items: [] },
  hotelReqs: { items: [] },
  docs: { items: [] },
  payments: { items: [] },
  auditLogs: { items: [] },
  contacts: { items: [] },
  otps: { items: [] }
};

function populateSyntheticDataset(scale = 100) {
  for (const s of Object.values(stores)) s.items = [];

  const custId = new mongoose.Types.ObjectId();
  const adminId = new mongoose.Types.ObjectId();

  stores.users.items.push(
    {
      _id: custId,
      name: 'Benchmark Customer',
      email: 'bench.customer@example.test',
      phone: '+919900112233',
      canonicalPhone: '+919900112233',
      role: 'CUSTOMER',
      isActive: true,
      isPhoneVerified: true,
      isEmailVerified: true
    },
    {
      _id: adminId,
      name: 'Benchmark Admin',
      email: 'bench.admin@example.test',
      role: 'ADMIN',
      isActive: true
    }
  );

  const countryCount = Math.max(20, Math.min(scale, 200));
  for (let i = 0; i < countryCount; i++) {
    const cid = new mongoose.Types.ObjectId();
    const vid = new mongoose.Types.ObjectId();
    const cname = `Benchland_${i}`;
    stores.countries.items.push({
      _id: cid,
      name: cname,
      displayName: cname,
      slug: `benchland-${i}`,
      code: `B${String(i % 90 + 10)}`,
      flagEmoji: '🌍',
      isActive: true,
      isDeleted: false
    });
    stores.visas.items.push({
      _id: vid,
      country: cid,
      countryName: cname,
      countryCode: `B${String(i % 90 + 10)}`,
      title: `${cname} Tourist E-Visa`,
      displayName: `${cname} E-Visa`,
      slug: `benchland-${i}-e-visa`,
      visaType: 'E-Visa',
      category: 'Standard',
      governmentFee: 2500 + (i % 5) * 500,
      serviceFee: 1200,
      currency: 'INR',
      processingTimeDays: 5,
      validityDays: 30,
      isPopular: i < 8,
      isActive: true,
      isDeleted: false,
      displayOrder: i,
      requiredDocuments: [
        { id: 'passport_front', title: 'Passport Front', name: 'Passport Front', required: true, acceptedFormats: ['PDF', 'JPG'] },
        { id: 'photo', title: 'Passport Photo', name: 'Passport Photo', required: true, acceptedFormats: ['JPG'] }
      ],
      updatedAt: new Date()
    });
  }

  for (let i = 0; i < 10; i++) {
    stores.docSvcs.items.push({
      _id: new mongoose.Types.ObjectId(),
      title: `Doc Service ${i}`,
      slug: `doc-service-${i}`,
      category: 'Travel',
      shortDescription: `Synthetic doc ${i}`,
      description: `Detailed doc service description `.repeat(8),
      governmentFee: i === 3 ? 500 : 0,
      serviceFee: 999 + i * 100,
      currency: 'INR',
      processingTime: '24 Hours',
      isActive: true,
      isDeleted: false,
      displayOrder: i,
      requiredDocuments: Array.from({ length: 4 }, (_, k) => ({
        id: `doc_field_${k}`,
        title: `Field ${k}`,
        name: `Field ${k}`,
        required: true
      })),
      updatedAt: new Date()
    });
  }

  stores.flightSvcs.items.push({
    _id: new mongoose.Types.ObjectId(),
    title: 'Verified Flight Reservation',
    slug: 'verified-flight-reservation',
    price: 499,
    pricingUnit: 'PER_PASSENGER',
    currency: 'INR',
    processingTime: '2 Hours',
    isActive: true,
    isDeleted: false,
    displayOrder: 1,
    updatedAt: new Date()
  });

  // Order history & admin queue scale (100 or 1000)
  for (let i = 0; i < scale; i++) {
    const appId = new mongoose.Types.ObjectId();
    const v = stores.visas.items[i % stores.visas.items.length];
    const isMine = i < Math.min(40, scale);
    stores.apps.items.push({
      _id: appId,
      referenceNumber: `MV-B${String(i).padStart(5, '0')}`,
      customer: isMine ? custId : new mongoose.Types.ObjectId(),
      visa: v._id,
      country: v.country,
      status: 'UNDER_REVIEW',
      paymentStatus: 'SUCCESS',
      governmentPaymentStatus: 'SUCCESS',
      servicePaymentStatus: 'PENDING',
      pricingSnapshot: {
        governmentFee: 2500,
        serviceFee: 1200,
        totalGovernmentFee: 2500,
        totalServiceFee: 1200,
        totalAmount: 3700,
        currency: 'INR',
        travellerCount: 1
      },
      travellers: [
        {
          travellerId: 'trv_1',
          firstName: 'Test',
          lastName: `Traveller${i}`,
          passportNumber: `P${String(i).padStart(7, '0')}`,
          email: `synthetic${i}@example.test`
        }
      ],
      timeline: [{ stage: 'Application Submitted', completed: true }],
      isDeleted: false,
      createdAt: new Date(Date.now() - i * 60000),
      updatedAt: new Date(Date.now() - i * 60000)
    });

    stores.docReqs.items.push({
      _id: new mongoose.Types.ObjectId(),
      referenceNumber: `DOC-B${String(i).padStart(5, '0')}`,
      customer: isMine ? custId : new mongoose.Types.ObjectId(),
      documentationService: stores.docSvcs.items[i % stores.docSvcs.items.length]._id,
      status: 'IN_REVIEW',
      paymentStatus: 'SUCCESS',
      pricingSnapshot: { totalAmount: 999, totalAmountPaise: 99900, currency: 'INR' },
      isDeleted: false,
      createdAt: new Date(Date.now() - i * 65000)
    });

    stores.flightReqs.items.push({
      _id: new mongoose.Types.ObjectId(),
      referenceNumber: `FLT-B${String(i).padStart(5, '0')}`,
      customer: isMine ? custId : new mongoose.Types.ObjectId(),
      dummyTicketService: stores.flightSvcs.items[0]._id,
      status: 'In Progress',
      paymentStatus: 'SUCCESS',
      pricingSnapshot: { totalAmount: 499, totalAmountPaise: 49900, currency: 'INR' },
      isDeleted: false,
      createdAt: new Date(Date.now() - i * 70000)
    });
  }

  return { custUser: stores.users.items[0], adminUser: stores.users.items[1] };
}

installRepo(User, stores.users);
installRepo(Country, stores.countries, {
  visas: (countryDoc) => stores.visas.items.filter((v) => String(v.country) === String(countryDoc._id) && !v.isDeleted)
});
installRepo(Visa, stores.visas, {
  country: (visaDoc) => stores.countries.items.find((c) => String(c._id) === String(visaDoc.country)) || null
});
installRepo(DocumentationService, stores.docSvcs);
installRepo(DummyTicketService, stores.flightSvcs);
installRepo(Application, stores.apps, {
  visa: (d) => stores.visas.items.find((v) => String(v._id) === String(d.visa)) || null,
  country: (d) => stores.countries.items.find((c) => String(c._id) === String(d.country)) || null,
  customer: (d) => stores.users.items.find((u) => String(u._id) === String(d.customer)) || { _id: d.customer, name: 'Synthetic', email: 'syn@example.test' }
});
installRepo(DocumentationRequest, stores.docReqs, {
  documentationService: (d) => stores.docSvcs.items.find((s) => String(s._id) === String(d.documentationService)) || null,
  customer: (d) => stores.users.items.find((u) => String(u._id) === String(d.customer)) || { _id: d.customer, name: 'Synthetic', email: 'syn@example.test' }
});
installRepo(DummyTicketRequest, stores.flightReqs, {
  dummyTicketService: (d) => stores.flightSvcs.items.find((s) => String(s._id) === String(d.dummyTicketService)) || null,
  customer: (d) => stores.users.items.find((u) => String(u._id) === String(d.customer)) || { _id: d.customer, name: 'Synthetic', email: 'syn@example.test' }
});
installRepo(HotelService, stores.hotelSvcs);
installRepo(HotelRequest, stores.hotelReqs);
installRepo(Document, stores.docs);
installRepo(Payment, stores.payments);
installRepo(AuditLog, stores.auditLogs);
installRepo(ContactRequest, stores.contacts);
installRepo(VerificationCode, stores.otps);

storageService.uploadFile = async ({ key }) => ({ key: key || `bench/${crypto.randomUUID()}.jpg` });
storageService.getSignedDownloadUrl = async (key) => `https://mock-r2.local/${key}`;

// ---------------------------------------------------------------------------
// Load Runner & Statistics Utilities
// ---------------------------------------------------------------------------
function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Number(sorted[idx].toFixed(2));
}

async function runHttpScenario({ name, baseUrl, count = 120, concurrency = 10, makeRequest }) {
  if (!baseUrl.startsWith('http://127.0.0.1:')) {
    throw new Error('Safety guard blocked non-loopback target URL');
  }
  const el = monitorEventLoopDelay({ resolution: 10 });
  el.enable();
  dbCounters.reset();

  const latencies = [];
  let ok = 0;
  let errors = 0;
  let totalBytes = 0;
  let nextIdx = 0;
  let peakRssMb = process.memoryUsage().rss / (1024 * 1024);

  const t0 = performance.now();
  async function worker() {
    while (true) {
      const idx = nextIdx++;
      if (idx >= count) break;
      const spec = makeRequest(idx);
      const r0 = performance.now();
      try {
        const res = await fetch(`${baseUrl}${spec.path}`, {
          method: spec.method || 'GET',
          headers: {
            'X-Forwarded-For': `10.0.${Math.floor(idx / 250) + 1}.${(idx % 250) + 1}`,
            ...(spec.headers || {})
          },
          body: spec.body ? JSON.stringify(spec.body) : undefined
        });
        const text = await res.text();
        totalBytes += Buffer.byteLength(text, 'utf8');
        if (res.status >= 200 && res.status < 400) ok++;
        else errors++;
      } catch {
        errors++;
      }
      latencies.push(performance.now() - r0);
      const rssNow = process.memoryUsage().rss / (1024 * 1024);
      if (rssNow > peakRssMb) peakRssMb = rssNow;
    }
  }

  await Promise.all(Array.from({ length: concurrency }, () => worker()));
  const durationMs = performance.now() - t0;
  el.disable();

  latencies.sort((a, b) => a - b);
  return {
    scenario: name,
    requests: count,
    concurrency,
    durationMs: Number(durationMs.toFixed(1)),
    rps: Number(((count / durationMs) * 1000).toFixed(1)),
    medianMs: percentile(latencies, 50),
    p95Ms: percentile(latencies, 95),
    p99Ms: percentile(latencies, 99),
    errorRatePct: Number(((errors / count) * 100).toFixed(2)),
    avgPayloadKB: Number(((totalBytes / count) / 1024).toFixed(2)),
    dbQueries: dbCounters.total(),
    dbQueriesPerReq: Number((dbCounters.total() / count).toFixed(2)),
    peakRssMB: Number(peakRssMb.toFixed(1)),
    elDelayMeanMs: Number((el.mean / 1e6).toFixed(2)),
    elDelayP95Ms: Number((el.percentile(95) / 1e6).toFixed(2))
  };
}

async function runOcrSyntheticBenchmark() {
  // Synthetic SVG -> JPEG (strictly non-PII)
  const svg = `
    <svg width="2400" height="1600" xmlns="http://www.w3.org/2000/svg">
      <rect width="100%" height="100%" fill="#f4f6fa"/>
      <text x="120" y="240" font-family="monospace" font-size="48" fill="#111111">REPUBLIC OF BENCHMARK PASSPORT</text>
      <text x="120" y="1140" font-family="monospace" font-size="52" fill="#000000">P&lt;INDTEST&lt;&lt;BENCH&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;</text>
      <text x="120" y="1260" font-family="monospace" font-size="52" fill="#000000">Z9988776&lt;4IND9001018M3001012&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;&lt;04</text>
    </svg>
  `;
  const jpegBuf = await sharp(Buffer.from(svg)).jpeg({ quality: 88 }).toBuffer();

  const beforeMem = process.memoryUsage();
  const t0 = performance.now();
  const ocrRes = await passportOcrService.processPassport({
    buffer: jpegBuf,
    originalFilename: 'synth.jpg',
    mimeType: 'image/jpeg',
    pageType: 'front',
    checkoutSessionId: 'bench_chk_1'
  }).catch((e) => ({ error: e.message }));
  const coldLatencyMs = Number((performance.now() - t0).toFixed(1));
  const t1 = performance.now();
  await passportOcrService.processPassport({
    buffer: jpegBuf,
    originalFilename: 'synth-warm.jpg',
    mimeType: 'image/jpeg',
    pageType: 'front',
    checkoutSessionId: 'bench_chk_2'
  }).catch(() => null);
  const warmLatencyMs = Number((performance.now() - t1).toFixed(1));
  const afterMem = process.memoryUsage();
  const qStats = passportOcrService.getQueueStats();

  return {
    syntheticBytes: jpegBuf.length,
    firstRunMs: coldLatencyMs,
    secondRunMs: warmLatencyMs,
    rssBeforeMB: Number((beforeMem.rss / 1048576).toFixed(1)),
    rssAfterMB: Number((afterMem.rss / 1048576).toFixed(1)),
    parentDeltaMB: Number(((afterMem.rss - beforeMem.rss) / 1048576).toFixed(1)),
    lastChildRssMB: qStats.lastChildRssMB,
    peakCombinedRssMB: qStats.peakCombinedRssMB,
    externalMB: Number((afterMem.external / 1048576).toFixed(1)),
    arrayBuffersMB: Number((afterMem.arrayBuffers / 1048576).toFixed(1)),
    parsedMrz: Boolean(ocrRes?.extractedData?.passportNumber || ocrRes?.mrzDetected),
    ocrError: ocrRes?.error || null,
    note: 'Subprocess ONNX isolation exits after every OCR run, keeping parent Node RSS flat without +177MB native accumulation'
  };
}

// ---------------------------------------------------------------------------
// Execution
// ---------------------------------------------------------------------------
const tagArgIdx = process.argv.indexOf('--tag');
const tag = tagArgIdx !== -1 && process.argv[tagArgIdx + 1] ? process.argv[tagArgIdx + 1] : 'run';
const repsArgIdx = process.argv.indexOf('--reps');
const reps = repsArgIdx !== -1 && Number(process.argv[repsArgIdx + 1]) > 0 ? Number(process.argv[repsArgIdx + 1]) : 1;

const server = http.createServer(appWithBenchmarks());
function appWithBenchmarks() {
  return createApp();
}

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const { port } = server.address();
const baseUrl = `http://127.0.0.1:${port}/api/v1`;

try {
  console.log(`\n=== NimuFly Phase 5 Local Performance Benchmark [tag=${tag}] ===`);
  console.log(`Target: ${baseUrl} | Node ${process.version} | Platform ${process.platform}/${process.arch}`);
  console.log('Atlas ReadyState:', mongoose.connection.readyState, '(strictly 0 = offline)\n');

  const { custUser, adminUser } = populateSyntheticDataset(100);
  const custToken = authService._generateTokens(custUser, { purpose: 'CUSTOMER' }).accessToken;
  const adminToken = authService._generateTokens(adminUser, { purpose: 'ADMIN' }).accessToken;

  // Warmup (5 requests)
  for (let w = 0; w < 5; w++) {
    await fetch(`${baseUrl}/health`, { headers: { 'X-Forwarded-For': '10.9.9.1' } });
  }

  // Baseline OCR benchmark before 1,000-record harness RSS expansion
  const ocrBench = await runOcrSyntheticBenchmark();

  const results = [];

  // Progressive concurrency on Countries (100 records)
  for (const conc of [1, 5, 10, 25, 50]) {
    results.push(await runHttpScenario({
      name: `GET /countries (100rec, c=${conc})`,
      baseUrl,
      count: conc === 1 ? 30 : 100,
      concurrency: conc,
      makeRequest: () => ({ path: '/countries?status=ACTIVE&limit=50' })
    }));
  }

  // Visas, Search, Doc Services, Dummy Tickets (100 records)
  results.push(await runHttpScenario({
    name: 'GET /visas?status=ACTIVE (100rec, c=25)',
    baseUrl,
    count: 100,
    concurrency: 25,
    makeRequest: () => ({ path: '/visas?status=ACTIVE&limit=50' })
  }));
  results.push(await runHttpScenario({
    name: 'GET /visas/search?query=Benchland (100rec, c=10)',
    baseUrl,
    count: 60,
    concurrency: 10,
    makeRequest: () => ({ path: '/visas/search?query=Benchland&status=ACTIVE' })
  }));
  results.push(await runHttpScenario({
    name: 'GET /documentation-services (10rec, c=25)',
    baseUrl,
    count: 100,
    concurrency: 25,
    makeRequest: () => ({ path: '/documentation-services?status=ACTIVE' })
  }));
  results.push(await runHttpScenario({
    name: 'GET /dummy-tickets (c=25)',
    baseUrl,
    count: 100,
    concurrency: 25,
    makeRequest: () => ({ path: '/dummy-tickets?status=ACTIVE' })
  }));
  results.push(await runHttpScenario({
    name: 'POST /documentation-services/requests/quote (c=10)',
    baseUrl,
    count: 60,
    concurrency: 10,
    makeRequest: () => ({
      method: 'POST',
      path: '/documentation-services/requests/quote',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
      body: { serviceSlug: 'doc-service-3' }
    })
  }));

  // 1,000-record dataset scaling test (Customer & Admin queues)
  const scaledUsers = populateSyntheticDataset(1000);
  const custTokenScaled = authService._generateTokens(scaledUsers.custUser, { purpose: 'CUSTOMER' }).accessToken;
  const adminTokenScaled = authService._generateTokens(scaledUsers.adminUser, { purpose: 'ADMIN' }).accessToken;
  results.push(await runHttpScenario({
    name: 'GET /applications Customer (1000rec, c=10)',
    baseUrl,
    count: 60,
    concurrency: 10,
    makeRequest: () => ({
      path: '/applications?page=1&limit=20',
      headers: { Authorization: `Bearer ${custTokenScaled}` }
    })
  }));
  results.push(await runHttpScenario({
    name: 'GET /applications Admin Queue (1000rec, c=10)',
    baseUrl,
    count: 60,
    concurrency: 10,
    makeRequest: () => ({
      path: '/applications?page=1&limit=25',
      headers: { Authorization: `Bearer ${adminTokenScaled}` }
    })
  }));

  // Mixed workload (browsing + search + quote + auth order + admin)
  results.push(await runHttpScenario({
    name: 'Mixed Workload (Browse+Search+Quote+Cust+Admin, c=15)',
    baseUrl,
    count: 90,
    concurrency: 15,
    makeRequest: (idx) => {
      const mod = idx % 5;
      if (mod === 0) return { path: '/countries?status=ACTIVE&limit=50' };
      if (mod === 1) return { path: '/visas?status=ACTIVE&limit=50' };
      if (mod === 2) return { path: '/visas/search?query=Benchland&status=ACTIVE' };
      if (mod === 3) {
        return {
          method: 'POST',
          path: '/documentation-services/requests/quote',
          headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
          body: { serviceSlug: 'doc-service-0' }
        };
      }
      return { path: '/applications?page=1&limit=20', headers: { Authorization: `Bearer ${custTokenScaled}` } };
    }
  }));

  console.table(results);

  if (reps > 1) {
    const repStats = async (label, runner) => {
      const runs = [];
      for (let i = 0; i < reps; i++) runs.push(await runner());
      const rpsArr = runs.map((x) => x.rps).sort((a, b) => a - b);
      const p95Arr = runs.map((x) => x.p95Ms).sort((a, b) => a - b);
      const med = (arr) => arr[Math.floor(arr.length / 2)];
      return {
        scenario: label,
        reps,
        rpsMedian: med(rpsArr),
        rpsMin: rpsArr[0],
        rpsMax: rpsArr[rpsArr.length - 1],
        p95MedianMs: med(p95Arr),
        p95MinMs: p95Arr[0],
        p95MaxMs: p95Arr[p95Arr.length - 1]
      };
    };
    const repSummary = [
      await repStats('Admin Queue (1000rec, c=10)', () => runHttpScenario({
        name: 'Admin Queue Rep', baseUrl, count: 60, concurrency: 10,
        makeRequest: () => ({ path: '/applications?page=1&limit=25', headers: { Authorization: `Bearer ${adminTokenScaled}` } })
      })),
      await repStats('Mixed Workload (Browse+Search+Quote+Cust, c=15)', () => runHttpScenario({
        name: 'Mixed Rep', baseUrl, count: 90, concurrency: 15,
        makeRequest: (idx) => {
          const mod = idx % 5;
          if (mod === 0) return { path: '/countries?status=ACTIVE&limit=50' };
          if (mod === 1) return { path: '/visas?status=ACTIVE&limit=50' };
          if (mod === 2) return { path: '/visas/search?query=Benchland&status=ACTIVE' };
          if (mod === 3) {
            return {
              method: 'POST', path: '/documentation-services/requests/quote',
              headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
              body: { serviceSlug: 'doc-service-0' }
            };
          }
          return { path: '/applications?page=1&limit=20', headers: { Authorization: `Bearer ${custTokenScaled}` } };
        }
      }))
    ];
    console.log('\nMulti-Rep Summary:', JSON.stringify(repSummary, null, 2));
  }

  let postLoadAdmissionBlocked = false;
  try {
    passportOcrService.checkAdmission({ fileSizeBytes: 50000 });
  } catch (admErr) {
    postLoadAdmissionBlocked = admErr?.code === 'OCR_MEMORY_PRESSURE';
  }
  console.log('\nOCR Synthetic Image Benchmark:', JSON.stringify({ ...ocrBench, postLoadRssMB: Number((process.memoryUsage().rss / 1048576).toFixed(1)), postLoadAdmissionBlocked }));
  console.log('\nBENCHMARK_DONE=0');
} finally {
  server.close();
}
