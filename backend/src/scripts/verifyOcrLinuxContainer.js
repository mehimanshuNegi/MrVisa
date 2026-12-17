/**
 * LINUX DOCKER 512 MB CONTAINER OCR BENCHMARK, ACCURACY & STABILITY SUITE
 * ------------------------------------------------------------------------
 * Runs strictly isolated inside the Ubuntu 24.04 + Node 22 Docker image
 * (--network=none --memory=512m --memory-swap=512m --cpus=0.5).
 * Exercises REAL Express (`createApp()`), REAL Multer (`passportUploadMiddleware`),
 * REAL `ocrPreUploadAdmissionMiddleware`, REAL `passportOcrService`, REAL `pdf-to-img`,
 * REAL `sharp`, and REAL `@arcships/light-ocr` isolated worker subprocesses with
 * mocked in-memory Mongoose models & mocked R2 storage (readyState === 0).
 *
 * Modes:
 *   --mode=baseline    Runs startup/idle baseline + 15 accuracy fixtures + Scenarios A-L
 *   --mode=stability   Runs Scenario M continuous mixed workload (--duration-sec=1800)
 */

import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import mongoose from 'mongoose';

const modeArg = process.argv.find((a) => a.startsWith('--mode=')) || '--mode=baseline';
const MODE = modeArg.slice('--mode='.length);
const durArg = process.argv.find((a) => a.startsWith('--duration-sec='));
const STABILITY_SECONDS = durArg ? Math.max(10, parseInt(durArg.slice('--duration-sec='.length), 10)) : 1800;
const fixArg = process.argv.find((a) => a.startsWith('--fixtures-dir='));
const FIXTURES_DIR = fixArg ? fixArg.slice('--fixtures-dir='.length) : '/fixtures';
const seqArg = process.argv.find((a) => a.startsWith('--seq-count='));
const SEQ_COUNT = seqArg ? Math.max(1, parseInt(seqArg.slice('--seq-count='.length), 10)) : 50;

// Cgroup helpers (Linux container cgroup v2 + v1 fallback)
function readTextSafe(p) {
  try {
    return fs.readFileSync(p, 'utf8').trim();
  } catch {
    return null;
  }
}

function getCgroupMetrics() {
  const curRaw = readTextSafe('/sys/fs/cgroup/memory.current') || readTextSafe('/sys/fs/cgroup/memory/memory.usage_in_bytes');
  const peakRaw = readTextSafe('/sys/fs/cgroup/memory.peak') || readTextSafe('/sys/fs/cgroup/memory/memory.max_usage_in_bytes');
  const maxRaw = readTextSafe('/sys/fs/cgroup/memory.max') || readTextSafe('/sys/fs/cgroup/memory/memory.limit_in_bytes');
  const eventsRaw = readTextSafe('/sys/fs/cgroup/memory.events') || '';
  const cpuRaw = readTextSafe('/sys/fs/cgroup/cpu.stat') || '';

  const events = {};
  for (const line of eventsRaw.split('\n')) {
    const [k, v] = line.trim().split(/\s+/);
    if (k) events[k] = Number(v || 0);
  }
  const cpuStat = {};
  for (const line of cpuRaw.split('\n')) {
    const [k, v] = line.trim().split(/\s+/);
    if (k) cpuStat[k] = Number(v || 0);
  }
  const rssMB = Number((process.memoryUsage().rss / 1048576).toFixed(2));
  const heapUsedMB = Number((process.memoryUsage().heapUsed / 1048576).toFixed(2));
  const externalMB = Number((process.memoryUsage().external / 1048576).toFixed(2));

  return {
    cgroupCurrentMB: curRaw ? Number((Number(curRaw) / 1048576).toFixed(2)) : null,
    cgroupPeakMB: peakRaw ? Number((Number(peakRaw) / 1048576).toFixed(2)) : null,
    cgroupMaxMB: maxRaw && maxRaw !== 'max' ? Number((Number(maxRaw) / 1048576).toFixed(2)) : maxRaw,
    oomCount: events.oom || 0,
    oomKillCount: events.oom_kill || 0,
    cgroupCpuUsec: cpuStat.usage_usec || 0,
    parentRssMB: rssMB,
    parentHeapUsedMB: heapUsedMB,
    parentExternalMB: externalMB
  };
}

function countOcrWorkerProcesses() {
  try {
    let count = 0;
    for (const entry of fs.readdirSync('/proc')) {
      if (!/^\d+$/.test(entry)) continue;
      const cmd = readTextSafe(`/proc/${entry}/cmdline`);
      if (cmd && cmd.includes('ocrWorker.js')) count++;
    }
    return count;
  } catch {
    return -1;
  }
}

function percentile(arr, p) {
  if (!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  const idx = Math.min(s.length - 1, Math.max(0, Math.ceil((p / 100) * s.length) - 1));
  return Number(s[idx].toFixed(1));
}

function summarizeLatencies(arr) {
  if (!arr.length) return { count: 0, minMs: 0, p50Ms: 0, p95Ms: 0, maxMs: 0 };
  const s = [...arr].sort((a, b) => a - b);
  return {
    count: s.length,
    minMs: Number(s[0].toFixed(1)),
    p50Ms: percentile(s, 50),
    p95Ms: percentile(s, 95),
    maxMs: Number(s[s.length - 1].toFixed(1))
  };
}

// ---------------------------------------------------------------------------
// 1. Capture Startup Memory BEFORE App/Service Imports
// ---------------------------------------------------------------------------
const startupMem = getCgroupMetrics();

// Enforce isolated synthetic production env (NO real .env / DB / R2)
process.env.NODE_ENV = 'production';
process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017/offline_isolated_harness';
process.env.JWT_ACCESS_SECRET = 'isolated_linux_ocr_verify_access_secret_32chars';
process.env.JWT_REFRESH_SECRET = 'isolated_linux_ocr_verify_refresh_secret_32chars';
process.env.CLIENT_URL = 'https://nimufly.vercel.app';
process.env.RATE_LIMIT_MAX = '100000';
process.env.ENABLE_PASSPORT_OCR = 'true';
process.env.TRUST_PROXY = '1';

const { default: env } = await import('../config/environment.js');
if (!env.ENABLE_PASSPORT_OCR) {
  throw new Error('Harness requires ENABLE_PASSPORT_OCR=true inside isolated container');
}

const { createApp } = await import('../app.js');
const { passportOcrService } = await import('../services/passportOcr.service.js');
const { storageService } = await import('../services/storage.service.js');
const { authService } = await import('../services/auth.service.js');
const { ROLES } = await import('../constants/roles.js');

const { default: User } = await import('../models/User.js');
const { default: Application } = await import('../models/Application.js');
const { default: Document } = await import('../models/Document.js');
const { default: Country } = await import('../models/Country.js');
const { default: Visa } = await import('../models/Visa.js');
const { default: AuditLog } = await import('../models/AuditLog.js');

if (mongoose.connection.readyState !== 0) {
  throw new Error('ABORT: mongoose must stay disconnected (readyState === 0)');
}

// ---------------------------------------------------------------------------
// 2. In-Memory Mongoose & R2 Storage Mocks (Bounded memory; zero leaks)
// ---------------------------------------------------------------------------
function clone(v) {
  if (v instanceof mongoose.Types.ObjectId) return new mongoose.Types.ObjectId(v.toString());
  if (v instanceof Date) return new Date(v.getTime());
  if (Array.isArray(v)) return v.map(clone);
  if (v && typeof v === 'object') {
    const o = {};
    for (const [k, val] of Object.entries(v)) o[k] = clone(val);
    return o;
  }
  return v;
}
function mkQ(resFn) {
  const q = {
    select() { return q; },
    populate() { return q; },
    sort() { return q; },
    skip() { return q; },
    limit() { return q; },
    lean() { return q; },
    then(r, j) { return Promise.resolve().then(() => resFn()).then(r, j); }
  };
  return q;
}
function setupMockModel(Model, seedRows = [], { capRows = 200 } = {}) {
  const rows = [...seedRows];
  const wrap = (d) => {
    d._id = d._id || new mongoose.Types.ObjectId();
    d.id = d._id.toString();
    d.save = async () => d;
    d.toObject = () => clone(d);
    d.toJSON = () => clone(d);
    return d;
  };
  Model._rows = rows;
  Model.find = () => mkQ(() => rows.map(wrap));
  Model.findOne = (f = {}) => mkQ(() => {
    const hit = rows.find((r) => Object.entries(f).every(([k, v]) => String(r[k]) === String(v)));
    return hit ? wrap(hit) : null;
  });
  Model.findById = (id) => mkQ(() => {
    const hit = rows.find((r) => String(r._id) === String(id));
    return hit ? wrap(hit) : null;
  });
  Model.countDocuments = async () => rows.length;
  Model.create = async (p) => {
    const doc = wrap({ _id: new mongoose.Types.ObjectId(), createdAt: new Date(), updatedAt: new Date(), ...clone(p) });
    rows.push(doc);
    if (rows.length > capRows) rows.shift(); // Keep mock DB bounded during 50-run & 30m loops
    return doc;
  };
  Model.findByIdAndUpdate = async (id, u = {}) => {
    const hit = rows.find((r) => String(r._id) === String(id));
    if (!hit) return null;
    Object.assign(hit, u.$set ? clone(u.$set) : clone(u));
    return wrap(hit);
  };
  Model.findOneAndUpdate = async () => null;
  Model.updateMany = async () => ({ modifiedCount: 0 });
}

const custId = new mongoose.Types.ObjectId();
const appId = new mongoose.Types.ObjectId();
setupMockModel(User, [{ _id: custId, name: 'Test Customer', email: 'ocr_test@example.com', phone: '+919876543210', canonicalPhone: '+919876543210', role: ROLES.CUSTOMER, isActive: true, isDeleted: false, isPhoneVerified: true }]);
setupMockModel(Country, [{ _id: new mongoose.Types.ObjectId(), name: 'UAE', slug: 'uae', isActive: true, isDeleted: false }]);
setupMockModel(Visa, [{ _id: new mongoose.Types.ObjectId(), name: '30 Days Tourist E-Visa', slug: 'uae-30d', isActive: true, isDeleted: false, governmentFee: 4500, serviceFee: 999 }]);
setupMockModel(Application, [{ _id: appId, referenceNumber: 'APP-2026-OCR1', customer: custId, status: 'DRAFT', travellers: [], isDeleted: false }]);
setupMockModel(Document, [], { capRows: 60 });
setupMockModel(AuditLog, [], { capRows: 60 });

let mockUploadCount = 0;
storageService.uploadFile = async ({ originalFilename = 'file.jpg', mimeType = 'image/jpeg', buffer }) => {
  mockUploadCount++;
  return {
    storageKey: `mock/isolated/${mockUploadCount}_${crypto.randomBytes(4).toString('hex')}_${originalFilename}`,
    originalFilename,
    mimeType,
    fileSize: buffer?.length || 0
  };
};
storageService.deleteFile = async () => ({ deleted: true });
storageService.getSignedUrl = async (key) => `https://isolated-mock.local/${encodeURIComponent(key)}`;

const getCustToken = () => authService._generateTokens(User._rows[0], { purpose: 'CUSTOMER' }).accessToken;

// ---------------------------------------------------------------------------
// 3. Boot HTTP Express Server & Capture Non-OCR Idle Memory
// ---------------------------------------------------------------------------
const app = createApp();
const server = http.createServer(app);
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const port = server.address().port;
const baseUrl = `http://127.0.0.1:${port}`;

// Warm non-OCR endpoints cleanly before recording non-OCR baseline
async function apiGet(p, idx = 1) {
  const t0 = performance.now();
  const res = await fetch(`${baseUrl}${p}`, {
    headers: {
      Origin: 'https://nimufly.vercel.app',
      'X-Forwarded-For': `198.51.100.${(idx % 200) + 1}`
    }
  });
  await res.text();
  return { status: res.status, latencyMs: performance.now() - t0 };
}

const idleApiLatencies = [];
for (let i = 0; i < 10; i++) {
  const r = await apiGet('/api/v1/visas', i + 1);
  idleApiLatencies.push(r.latencyMs);
}
await new Promise((r) => setTimeout(r, 300));
const nonOcrIdleMem = getCgroupMetrics();

// Multipart POST helper using Node 22 native FormData + Blob
let ipSeq = 1;
async function uploadOcrHttp({ buffer, filename, mimeType, pageType = 'front', frontExtractedData = null, signal = null }) {
  const ip = `198.51.100.${((ipSeq++) % 220) + 1}`;
  const fd = new FormData();
  fd.append('passportFile', new Blob([buffer], { type: mimeType }), filename);
  fd.append('pageType', pageType);
  fd.append('checkoutSessionId', `chk_linux_${ipSeq}`);
  if (frontExtractedData) fd.append('frontExtractedData', JSON.stringify(frontExtractedData));

  const t0 = performance.now();
  const res = await fetch(`${baseUrl}/api/v1/applications/passport-ocr`, {
    method: 'POST',
    headers: {
      Origin: 'https://nimufly.vercel.app',
      'X-Requested-With': 'XMLHttpRequest',
      'X-Forwarded-For': ip
    },
    body: fd,
    signal
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* ignore */ }
  return { status: res.status, latencyMs: performance.now() - t0, json };
}

async function uploadSupportingDocHttp(buffer, filename) {
  const ip = `198.51.101.${((ipSeq++) % 220) + 1}`;
  const fd = new FormData();
  fd.append('file', new Blob([buffer], { type: 'image/jpeg' }), filename);
  fd.append('documentType', 'PASSPORT_FRONT');
  const t0 = performance.now();
  const res = await fetch(`${baseUrl}/api/v1/applications/${appId.toString()}/documents`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${getCustToken()}`,
      Origin: 'https://nimufly.vercel.app',
      'X-Requested-With': 'XMLHttpRequest',
      'X-Forwarded-For': ip
    },
    body: fd
  });
  await res.text();
  return { status: res.status, latencyMs: performance.now() - t0 };
}

// Load fixtures from read-only mount
const loadFix = (name) => fs.readFileSync(path.join(FIXTURES_DIR, name));
const expected = JSON.parse(fs.readFileSync(path.join(FIXTURES_DIR, 'expected.json'), 'utf8'));

const elHistogram = monitorEventLoopDelay({ resolution: 10 });
elHistogram.enable();
const startCpu = process.cpuUsage();

function evaluateFrontAccuracy(data = {}) {
  const norm = (s) => String(s || '').trim().toUpperCase().replace(/\s+/g, ' ');
  const checks = {
    passportNumber: norm(data.passportNumber) === expected.passportNumber,
    surname: norm(data.surname || data.lastName) === expected.surname,
    givenName: norm(data.givenName || data.firstName) === expected.givenNames || norm(data.fullName) === expected.fullName,
    dateOfBirth: String(data.dateOfBirth || '').slice(0, 10) === expected.dateOfBirth,
    gender: String(data.gender || '').toLowerCase() === expected.gender.toLowerCase(),
    nationality: String(data.nationality || '').toLowerCase() === expected.nationality.toLowerCase(),
    dateOfIssue: String(data.dateOfIssue || data.issueDate || data.passportIssuedOn || '').slice(0, 10) === expected.dateOfIssue,
    dateOfExpiry: String(data.dateOfExpiry || data.expiryDate || '').slice(0, 10) === expected.dateOfExpiry,
    placeOfBirth: norm(data.placeOfBirth).includes('AHMEDABAD'),
    placeOfIssue: norm(data.placeOfIssue).includes('MUMBAI')
  };
  const exactCount = Object.values(checks).filter(Boolean).length;
  return { checks, matched: exactCount, total: Object.keys(checks).length };
}

function evaluateBackAccuracy(data = {}) {
  const norm = (s) => String(s || '').trim().toUpperCase().replace(/\s+/g, ' ');
  const checks = {
    fatherName: norm(data.fatherName) === expected.fatherName,
    motherName: norm(data.motherName) === expected.motherName,
    spouseName: norm(data.spouseName) === expected.spouseName,
    address: norm(data.address).includes('42 SUNRISE PARK ROAD') && norm(data.address).includes('380009'),
    fileNumber: norm(data.fileNumber) === expected.fileNumber,
    oldPassportNumber: norm(data.oldPassportNumber) === expected.oldPassportNumber
  };
  const exactCount = Object.values(checks).filter(Boolean).length;
  return { checks, matched: exactCount, total: Object.keys(checks).length };
}

try {
  if (MODE === 'baseline') {
    const results = {
      mode: 'baseline',
      startupMem,
      nonOcrIdleMem,
      idleApiBaseline: summarizeLatencies(idleApiLatencies),
      accuracyFixtures: {},
      scenarios: {}
    };

    const frontJpg = loadFix('front_clean.jpg');
    const frontPng = loadFix('front_clean.png');
    const backJpg = loadFix('back_clean.jpg');
    const singlePdf = loadFix('single_page.pdf');
    const twoPdf = loadFix('two_page.pdf');
    const highResJpg = loadFix('high_res.jpg');

    // Scenario A: Cold OCR
    const coldRes = await uploadOcrHttp({ buffer: frontJpg, filename: 'front_clean.jpg', mimeType: 'image/jpeg', pageType: 'front' });
    results.scenarios.A_cold = {
      status: coldRes.status,
      latencyMs: Number(coldRes.latencyMs.toFixed(1)),
      mem: getCgroupMetrics(),
      queueStats: passportOcrService.getQueueStats(),
      orphanWorkers: countOcrWorkerProcesses(),
      accuracy: evaluateFrontAccuracy(coldRes.json?.data?.extractedData)
    };
    results.accuracyFixtures.front_clean_jpg = {
      status: coldRes.status,
      success: Boolean(coldRes.json?.data?.success),
      mrzChecks: coldRes.json?.data?.mrzChecks || coldRes.json?.data?.extractedData?.mrzChecks || null,
      latencyMs: Number(coldRes.latencyMs.toFixed(1)),
      ...results.scenarios.A_cold.accuracy
    };

    // Scenario B: Warm OCR
    const warmRes = await uploadOcrHttp({ buffer: frontJpg, filename: 'front_clean.jpg', mimeType: 'image/jpeg', pageType: 'front' });
    results.scenarios.B_warm = {
      status: warmRes.status,
      latencyMs: Number(warmRes.latencyMs.toFixed(1)),
      mem: getCgroupMetrics(),
      queueStats: passportOcrService.getQueueStats(),
      orphanWorkers: countOcrWorkerProcesses()
    };

    // Remainder of Section 5 Accuracy Fixtures
    const frontPngRes = await uploadOcrHttp({ buffer: frontPng, filename: 'front_clean.png', mimeType: 'image/png', pageType: 'front' });
    results.accuracyFixtures.front_clean_png = {
      status: frontPngRes.status,
      success: Boolean(frontPngRes.json?.data?.success),
      latencyMs: Number(frontPngRes.latencyMs.toFixed(1)),
      ...evaluateFrontAccuracy(frontPngRes.json?.data?.extractedData)
    };

    const backRes = await uploadOcrHttp({
      buffer: backJpg,
      filename: 'back_clean.jpg',
      mimeType: 'image/jpeg',
      pageType: 'back',
      frontExtractedData: coldRes.json?.data?.extractedData || {}
    });
    results.accuracyFixtures.back_clean_jpg = {
      status: backRes.status,
      success: Boolean(backRes.json?.data?.success),
      latencyMs: Number(backRes.latencyMs.toFixed(1)),
      ...evaluateBackAccuracy(backRes.json?.data?.extractedData)
    };
    results.scenarios.C_front_and_back = {
      combinedStatus: [coldRes.status, backRes.status],
      mergedHasFrontAndBack:
        Boolean(backRes.json?.data?.mergedData?.passportNumber === expected.passportNumber) &&
        Boolean(backRes.json?.data?.mergedData?.fatherName),
      mem: getCgroupMetrics()
    };

    const sPdfRes = await uploadOcrHttp({ buffer: singlePdf, filename: 'single_page.pdf', mimeType: 'application/pdf', pageType: 'front' });
    results.accuracyFixtures.single_page_pdf = {
      status: sPdfRes.status,
      success: Boolean(sPdfRes.json?.data?.success),
      latencyMs: Number(sPdfRes.latencyMs.toFixed(1)),
      ...evaluateFrontAccuracy(sPdfRes.json?.data?.extractedData)
    };

    const twoPdfRes = await uploadOcrHttp({ buffer: twoPdf, filename: 'two_page.pdf', mimeType: 'application/pdf', pageType: 'front' });
    const twoFrontAcc = evaluateFrontAccuracy(twoPdfRes.json?.data?.extractedData);
    const twoBackAcc = evaluateBackAccuracy(twoPdfRes.json?.data?.extractedData);
    results.accuracyFixtures.two_page_pdf = {
      status: twoPdfRes.status,
      success: Boolean(twoPdfRes.json?.data?.success),
      isBackDetected: Boolean(twoPdfRes.json?.data?.isBackDetected),
      latencyMs: Number(twoPdfRes.latencyMs.toFixed(1)),
      frontAccuracy: twoFrontAcc,
      backAccuracy: twoBackAcc
    };
    results.scenarios.D_two_page_pdf = {
      status: twoPdfRes.status,
      latencyMs: Number(twoPdfRes.latencyMs.toFixed(1)),
      mem: getCgroupMetrics(),
      orphanWorkers: countOcrWorkerProcesses()
    };

    const hiRes = await uploadOcrHttp({ buffer: highResJpg, filename: 'high_res.jpg', mimeType: 'image/jpeg', pageType: 'front' });
    results.accuracyFixtures.high_res_jpg = {
      status: hiRes.status,
      success: Boolean(hiRes.json?.data?.success),
      latencyMs: Number(hiRes.latencyMs.toFixed(1)),
      ...evaluateFrontAccuracy(hiRes.json?.data?.extractedData)
    };
    results.scenarios.E_large_supported_image = {
      status: hiRes.status,
      latencyMs: Number(hiRes.latencyMs.toFixed(1)),
      mem: getCgroupMetrics(),
      orphanWorkers: countOcrWorkerProcesses()
    };

    for (const [key, fname, mime] of [
      ['rotated_90_jpg', 'rotated_90.jpg', 'image/jpeg'],
      ['low_light_jpg', 'low_light.jpg', 'image/jpeg'],
      ['blurry_jpg', 'blurry.jpg', 'image/jpeg'],
      ['glare_noise_jpg', 'glare_noise.jpg', 'image/jpeg']
    ]) {
      const r = await uploadOcrHttp({ buffer: loadFix(fname), filename: fname, mimeType: mime, pageType: 'front' });
      results.accuracyFixtures[key] = {
        status: r.status,
        success: Boolean(r.json?.data?.success),
        canContinueManually: Boolean(r.json?.data?.canContinueManually),
        latencyMs: Number(r.latencyMs.toFixed(1)),
        ...evaluateFrontAccuracy(r.json?.data?.extractedData)
      };
    }

    const invRes = await uploadOcrHttp({ buffer: loadFix('invalid_mrz.jpg'), filename: 'invalid_mrz.jpg', mimeType: 'image/jpeg', pageType: 'front' });
    results.accuracyFixtures.invalid_mrz_jpg = {
      status: invRes.status,
      success: Boolean(invRes.json?.data?.success),
      fieldStatusPassport: invRes.json?.data?.fieldStatus?.passportNumber || null,
      canContinueManually: Boolean(invRes.json?.data?.canContinueManually),
      latencyMs: Number(invRes.latencyMs.toFixed(1))
    };

    const corrRes = await uploadOcrHttp({ buffer: loadFix('corrupted.jpg'), filename: 'corrupted.jpg', mimeType: 'image/jpeg', pageType: 'front' });
    const overRes = await uploadOcrHttp({ buffer: loadFix('oversized_11mb.jpg'), filename: 'oversized_11mb.jpg', mimeType: 'image/jpeg', pageType: 'front' });
    const unsupRes = await uploadOcrHttp({ buffer: loadFix('unsupported.txt'), filename: 'unsupported.txt', mimeType: 'text/plain', pageType: 'front' });
    results.accuracyFixtures.negative_inputs = {
      corrupted: { status: corrRes.status, success: Boolean(corrRes.json?.data?.success), canContinueManually: Boolean(corrRes.json?.data?.canContinueManually) },
      oversized: { status: overRes.status, message: overRes.json?.message || null },
      unsupported: { status: unsupRes.status, message: unsupRes.json?.message || null }
    };

    // Scenario F: 50 sequential OCR requests
    const seqLat = [];
    let seqErrors = 0;
    const seqStartMem = getCgroupMetrics();
    for (let i = 0; i < SEQ_COUNT; i++) {
      const r = await uploadOcrHttp({
        buffer: i % 5 === 0 ? backJpg : frontJpg,
        filename: i % 5 === 0 ? 'back.jpg' : 'front.jpg',
        mimeType: 'image/jpeg',
        pageType: i % 5 === 0 ? 'back' : 'front'
      });
      seqLat.push(r.latencyMs);
      if (r.status !== 200 || !r.json?.data?.success) seqErrors++;
    }
    const seqEndMem = getCgroupMetrics();
    results.scenarios.F_sequential_50 = {
      totalRequests: SEQ_COUNT,
      errors: seqErrors,
      latency: summarizeLatencies(seqLat),
      startMem: seqStartMem,
      endMem: seqEndMem,
      orphanWorkers: countOcrWorkerProcesses()
    };

    // Scenario G: Simultaneous bursts (2, 5, 10)
    results.scenarios.G_bursts = {};
    for (const n of [2, 5, 10]) {
      const t0 = performance.now();
      const responses = await Promise.all(
        Array.from({ length: n }, () => uploadOcrHttp({ buffer: frontJpg, filename: `burst_${n}.jpg`, mimeType: 'image/jpeg', pageType: 'front' }))
      );
      const wallMs = Number((performance.now() - t0).toFixed(1));
      const statuses = {};
      for (const r of responses) statuses[r.status] = (statuses[r.status] || 0) + 1;
      results.scenarios.G_bursts[`concurrent_${n}`] = {
        wallMs,
        statuses,
        latency: summarizeLatencies(responses.map((r) => r.latencyMs)),
        mem: getCgroupMetrics(),
        queueAfter: passportOcrService.getQueueStats(),
        orphanWorkers: countOcrWorkerProcesses()
      };
    }

    // Scenario H & I: OCR + concurrent normal API traffic + bounded document uploads
    const apiDuringLat = [];
    const docDuringLat = [];
    let apiDuringErr = 0;
    let docDuringErr = 0;
    const hStart = performance.now();
    const ocrSide = Promise.all([
      uploadOcrHttp({ buffer: twoPdf, filename: 'conc_two.pdf', mimeType: 'application/pdf', pageType: 'front' }),
      uploadOcrHttp({ buffer: highResJpg, filename: 'conc_hi.jpg', mimeType: 'image/jpeg', pageType: 'front' })
    ]);
    const apiTraffic = (async () => {
      for (let i = 0; i < 30; i++) {
        const a = await apiGet(i % 2 === 0 ? '/api/v1/countries' : '/api/v1/visas', i + 50);
        apiDuringLat.push(a.latencyMs);
        if (a.status !== 200) apiDuringErr++;
        if (i % 5 === 0) {
          const d = await uploadSupportingDocHttp(frontJpg, `doc_${i}.jpg`);
          docDuringLat.push(d.latencyMs);
          if (d.status !== 201) docDuringErr++;
        }
        await new Promise((r) => setTimeout(r, 80));
      }
    })();
    const [ocrSideRes] = await Promise.all([ocrSide, apiTraffic]);
    results.scenarios.H_I_ocr_with_api_and_uploads = {
      wallMs: Number((performance.now() - hStart).toFixed(1)),
      ocrStatuses: ocrSideRes.map((r) => r.status),
      apiErrors: apiDuringErr,
      apiLatencyDuringOcr: summarizeLatencies(apiDuringLat),
      docUploadErrors: docDuringErr,
      docUploadLatencyDuringOcr: summarizeLatencies(docDuringLat),
      mem: getCgroupMetrics(),
      orphanWorkers: countOcrWorkerProcesses()
    };

    // Scenario J: Worker timeout & forced SIGKILL + immediate recovery
    let timeoutCode = null;
    try {
      await passportOcrService.recognizeText(frontJpg, { timeoutMs: 120 });
    } catch (e) {
      timeoutCode = e.code || e.statusCode;
    }
    await new Promise((r) => setTimeout(r, 200));
    const postTimeoutRecovery = await uploadOcrHttp({ buffer: frontJpg, filename: 'recover_timeout.jpg', mimeType: 'image/jpeg', pageType: 'front' });
    results.scenarios.J_timeout_sigkill = {
      timeoutCode,
      postTimeoutStatus: postTimeoutRecovery.status,
      postTimeoutSuccess: Boolean(postTimeoutRecovery.json?.data?.success),
      queueAfter: passportOcrService.getQueueStats(),
      orphanWorkers: countOcrWorkerProcesses()
    };

    // Scenario K: Customer disconnect mid-flight + immediate recovery
    const dcCtrl = new AbortController();
    const dcPromise = uploadOcrHttp({
      buffer: highResJpg,
      filename: 'disconnect.jpg',
      mimeType: 'image/jpeg',
      pageType: 'front',
      signal: dcCtrl.signal
    }).catch((err) => ({ aborted: err.name === 'AbortError' || err.code === 'ABORT_ERR' }));
    setTimeout(() => dcCtrl.abort(), 120);
    const dcRes = await dcPromise;
    await new Promise((r) => setTimeout(r, 250));
    const postDcRecovery = await uploadOcrHttp({ buffer: frontJpg, filename: 'recover_dc.jpg', mimeType: 'image/jpeg', pageType: 'front' });
    results.scenarios.K_customer_disconnect = {
      aborted: Boolean(dcRes?.aborted),
      postDisconnectStatus: postDcRecovery.status,
      postDisconnectSuccess: Boolean(postDcRecovery.json?.data?.success),
      queueAfter: passportOcrService.getQueueStats(),
      orphanWorkers: countOcrWorkerProcesses()
    };

    // Scenario L: Explicit queue saturation check (send 6 simultaneous -> >=3 rejected 503 while 3 processed) + recovery
    const satRes = await Promise.all(
      Array.from({ length: 6 }, () => uploadOcrHttp({ buffer: frontJpg, filename: 'sat.jpg', mimeType: 'image/jpeg', pageType: 'front' }))
    );
    const satStatuses = {};
    for (const r of satRes) satStatuses[r.status] = (satStatuses[r.status] || 0) + 1;
    const satRecover = await uploadOcrHttp({ buffer: frontJpg, filename: 'sat_recover.jpg', mimeType: 'image/jpeg', pageType: 'front' });
    results.scenarios.L_queue_saturation_recovery = {
      burstStatuses: satStatuses,
      recoveryStatus: satRecover.status,
      recoverySuccess: Boolean(satRecover.json?.data?.success),
      orphanWorkers: countOcrWorkerProcesses()
    };

    elHistogram.disable();
    const cpuDelta = process.cpuUsage(startCpu);
    results.finalSummary = {
      endMem: getCgroupMetrics(),
      eventLoopDelayMs: {
        p50: Number((elHistogram.percentile(50) / 1e6).toFixed(2)),
        p95: Number((elHistogram.percentile(95) / 1e6).toFixed(2)),
        max: Number((elHistogram.max / 1e6).toFixed(2))
      },
      parentCpuMs: {
        user: Number((cpuDelta.user / 1000).toFixed(1)),
        system: Number((cpuDelta.system / 1000).toFixed(1))
      },
      orphanWorkersAtExit: countOcrWorkerProcesses(),
      mongooseReadyState: mongoose.connection.readyState
    };
    console.log('===OCR_LINUX_BASELINE_JSON===');
    console.log(JSON.stringify(results, null, 2));
  } else if (MODE === 'stability') {
    const frontJpg = loadFix('front_clean.jpg');
    const backJpg = loadFix('back_clean.jpg');
    const twoPdf = loadFix('two_page.pdf');
    const highResJpg = loadFix('high_res.jpg');

    const ocrLatencies = [];
    const apiLatencies = [];
    const uploadLatencies = [];
    const samples = [];
    let ocrOk = 0;
    let ocr503 = 0;
    let ocrErr = 0;
    let apiErr = 0;
    let docErr = 0;

    const endMs = Date.now() + STABILITY_SECONDS * 1000;
    let iter = 0;
    let lastSampleMs = 0;

    while (Date.now() < endMs) {
      iter++;
      // Mixed realistic cycle: front JPG, back JPG, two-page PDF, high-res JPG, 2-client overlap
      const pick = iter % 5;
      if (pick === 0) {
        const pair = await Promise.all([
          uploadOcrHttp({ buffer: frontJpg, filename: 'mix_f.jpg', mimeType: 'image/jpeg', pageType: 'front' }),
          uploadOcrHttp({ buffer: backJpg, filename: 'mix_b.jpg', mimeType: 'image/jpeg', pageType: 'back' })
        ]);
        for (const r of pair) {
          ocrLatencies.push(r.latencyMs);
          if (r.status === 200 && r.json?.data?.success) ocrOk++;
          else if (r.status === 503) ocr503++;
          else ocrErr++;
        }
      } else if (pick === 3) {
        const r = await uploadOcrHttp({ buffer: twoPdf, filename: 'mix_2p.pdf', mimeType: 'application/pdf', pageType: 'front' });
        ocrLatencies.push(r.latencyMs);
        if (r.status === 200 && r.json?.data?.success) ocrOk++;
        else if (r.status === 503) ocr503++;
        else ocrErr++;
      } else if (pick === 4) {
        const r = await uploadOcrHttp({ buffer: highResJpg, filename: 'mix_hi.jpg', mimeType: 'image/jpeg', pageType: 'front' });
        ocrLatencies.push(r.latencyMs);
        if (r.status === 200 && r.json?.data?.success) ocrOk++;
        else if (r.status === 503) ocr503++;
        else ocrErr++;
      } else {
        const r = await uploadOcrHttp({ buffer: frontJpg, filename: 'mix_f1.jpg', mimeType: 'image/jpeg', pageType: 'front' });
        ocrLatencies.push(r.latencyMs);
        if (r.status === 200 && r.json?.data?.success) ocrOk++;
        else if (r.status === 503) ocr503++;
        else ocrErr++;
      }

      // Interleaved API & bounded doc upload traffic
      const a1 = await apiGet('/api/v1/visas', iter);
      apiLatencies.push(a1.latencyMs);
      if (a1.status !== 200) apiErr++;
      if (iter % 3 === 0) {
        const d1 = await uploadSupportingDocHttp(frontJpg, `stab_doc_${iter}.jpg`);
        uploadLatencies.push(d1.latencyMs);
        if (d1.status !== 201) docErr++;
      }

      if (Date.now() - lastSampleMs >= 60000 || Date.now() >= endMs) {
        lastSampleMs = Date.now();
        const m = getCgroupMetrics();
        const orphans = countOcrWorkerProcesses();
        const snap = {
          elapsedSec: Math.round((STABILITY_SECONDS * 1000 - Math.max(0, endMs - Date.now())) / 1000),
          iter,
          ocrOk,
          ocr503,
          ocrErr,
          apiErr,
          docErr,
          orphans,
          ...m
        };
        samples.push(snap);
        console.log('STABILITY_SAMPLE', JSON.stringify(snap));
      }

      // Brief pacing pause to emulate sustained steady customer arrival
      await new Promise((r) => setTimeout(r, 400));
    }

    elHistogram.disable();
    const cpuDelta = process.cpuUsage(startCpu);
    console.log('===OCR_LINUX_STABILITY_JSON===');
    console.log(
      JSON.stringify(
        {
          mode: 'stability',
          durationSec: STABILITY_SECONDS,
          ocrStats: { ok: ocrOk, busy503: ocr503, err: ocrErr, latency: summarizeLatencies(ocrLatencies) },
          apiStats: { err: apiErr, latency: summarizeLatencies(apiLatencies) },
          docUploadStats: { err: docErr, latency: summarizeLatencies(uploadLatencies) },
          endMem: getCgroupMetrics(),
          eventLoopDelayMs: {
            p50: Number((elHistogram.percentile(50) / 1e6).toFixed(2)),
            p95: Number((elHistogram.percentile(95) / 1e6).toFixed(2)),
            max: Number((elHistogram.max / 1e6).toFixed(2))
          },
          parentCpuMs: {
            user: Number((cpuDelta.user / 1000).toFixed(1)),
            system: Number((cpuDelta.system / 1000).toFixed(1))
          },
          orphanWorkersAtExit: countOcrWorkerProcesses(),
          samplesCount: samples.length,
          firstSample: samples[0] || null,
          lastSample: samples[samples.length - 1] || null
        },
        null,
        2
      )
    );
  }
} finally {
  server.close();
}
