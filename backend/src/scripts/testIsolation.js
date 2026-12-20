/**
 * Reusable Fail-Closed Test Isolation Utility
 *
 * Call `installFailClosedIsolation()` BEFORE importing any backend module that reads
 * `environment.js`, `dotenv`, Mongoose, storage clients, Razorpay, Resend, or SMS services.
 *
 * Guarantees:
 *  - Disables dotenv loading so local `.env` / `.env.render` files cannot restore real credentials.
 *  - Populates synthetic non-secret credentials strictly in memory.
 *  - Blocks outbound network calls (`fetch`, `http`, `https`, `net`, `tls`) fail-closed.
 *  - Optionally mocks `S3Client.prototype.send` in memory so R2/S3 branches are testable offline.
 */

import crypto from 'node:crypto';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import tls from 'node:tls';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const backendRequire = createRequire(path.resolve(__dirname, '../../package.json'));

export class FatalIsolationError extends Error {
  constructor(message) {
    super(`[TEST_ISOLATION_BLOCKED] ${message}`);
    this.name = 'FatalIsolationError';
  }
}

let activeIsolation = null;

export function installFailClosedIsolation({ mockS3 = true } = {}) {
  if (activeIsolation) return activeIsolation;

  // 1. Neutralize dotenv before any module calls dotenv.config()
  const dotenv = backendRequire('dotenv');
  const origDotenvConfig = dotenv.config;
  const origDotenvConfigDotenv = dotenv.configDotenv;
  const origDotenvParse = dotenv.parse;
  const noopDotenv = () => ({ parsed: {} });
  dotenv.config = noopDotenv;
  if (typeof dotenv.configDotenv === 'function') dotenv.configDotenv = noopDotenv;
  if (typeof dotenv.parse === 'function') dotenv.parse = () => ({});

  // 2. Populate synthetic non-secret configuration strictly in memory
  const prevEnv = { ...process.env };
  process.env.NODE_ENV = 'test';
  process.env.FIELD_ENCRYPTION_KEY = crypto.randomBytes(32).toString('base64');
  process.env.MONGODB_URI = 'mongodb://127.0.0.1:0/isolated-mock-only';
  process.env.JWT_ACCESS_SECRET = 'isolated_test_jwt_access_secret_only_32b';
  process.env.JWT_REFRESH_SECRET = 'isolated_test_jwt_refresh_secret_only_32b';
  process.env.STORAGE_PROVIDER = 'local';
  process.env.STORAGE_BUCKET = 'isolated-mock-bucket';
  process.env.STORAGE_ENDPOINT = '';
  process.env.STORAGE_ACCESS_KEY_ID = '';
  process.env.STORAGE_SECRET_ACCESS_KEY = '';
  process.env.R2_ACCOUNT_ID = '';
  process.env.R2_ACCESS_KEY_ID = '';
  process.env.R2_SECRET_ACCESS_KEY = '';
  process.env.R2_BUCKET_NAME = '';
  process.env.RAZORPAY_KEY_ID = '';
  process.env.RAZORPAY_KEY_SECRET = '';
  process.env.RESEND_API_KEY = '';
  process.env.SMS_PROVIDER = 'SIMULATION';

  // 3. Block outbound network calls fail-closed
  const origFetch = globalThis.fetch;
  const origHttpReq = http.request;
  const origHttpGet = http.get;
  const origHttpsReq = https.request;
  const origHttpsGet = https.get;
  const origNetConnect = net.Socket.prototype.connect;
  const origTlsConnect = tls.connect;

  const blockNet = (label) => () => {
    throw new FatalIsolationError(`Blocked unexpected outbound ${label} attempt during isolated test.`);
  };

  globalThis.fetch = async (url) => {
    throw new FatalIsolationError(`Blocked unexpected fetch(${String(url)})`);
  };
  http.request = blockNet('http.request');
  http.get = blockNet('http.get');
  https.request = blockNet('https.request');
  https.get = blockNet('https.get');
  net.Socket.prototype.connect = blockNet('net.Socket.connect');
  tls.connect = blockNet('tls.connect');

  // 4. Optional in-memory S3Client mock so cloud storage branches execute safely offline
  const capturedS3Commands = [];
  let origS3Send = null;
  let S3ClientCtor = null;
  if (mockS3) {
    const s3Pkg = backendRequire('@aws-sdk/client-s3');
    S3ClientCtor = s3Pkg.S3Client;
    origS3Send = S3ClientCtor.prototype.send;
    S3ClientCtor.prototype.send = async function mockS3Send(cmd) {
      capturedS3Commands.push({
        name: cmd?.constructor?.name || 'UnknownCommand',
        input: cmd?.input || {}
      });
      return { ETag: '"isolated-mock-etag"' };
    };
  }

  const restore = () => {
    dotenv.config = origDotenvConfig;
    if (typeof origDotenvConfigDotenv === 'function') dotenv.configDotenv = origDotenvConfigDotenv;
    if (typeof origDotenvParse === 'function') dotenv.parse = origDotenvParse;

    globalThis.fetch = origFetch;
    http.request = origHttpReq;
    http.get = origHttpGet;
    https.request = origHttpsReq;
    https.get = origHttpsGet;
    net.Socket.prototype.connect = origNetConnect;
    tls.connect = origTlsConnect;

    if (S3ClientCtor && origS3Send) {
      S3ClientCtor.prototype.send = origS3Send;
    }

    for (const key of Object.keys(process.env)) {
      if (!(key in prevEnv)) delete process.env[key];
    }
    Object.assign(process.env, prevEnv);
    activeIsolation = null;
  };

  activeIsolation = { capturedS3Commands, restore };
  return activeIsolation;
}

export default installFailClosedIsolation;
