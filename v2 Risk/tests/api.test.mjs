// Black-box API tests. The real server/index.js is started as a child process with
// an in-memory Supabase fake preloaded, so no network or database is needed.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const serverDir = path.resolve(here, '../server');
const BASE = 'http://localhost:3001';
const ENV = {
  PATH: process.env.PATH, ALLOWED_ORIGINS: 'https://risk.infopaceindia.co.in',
  ADMIN_KEY: 'test-admin-key', APP_SECRET: 'test-app-secret',
  RAZORPAY_KEY_ID: 'rzp_test_x', RAZORPAY_KEY_SECRET: 'rzp_secret', FRONTEND_URL: 'https://front.example',
  SUPABASE_URL: 'http://fake', SUPABASE_SERVICE_ROLE_KEY: 'fake',
};
let proc;
const post = (p, body, headers = {}) => fetch(BASE + p, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
const META = { name: 'Test User', email: 'test@example.com', companyName: 'Acme', stage: 'seed', vertical: 'fintech', usesAi: false, physicalProduct: false };

before(async () => {
  proc = spawn(process.execPath, ['--require', path.join(here, 'helpers/mock-supabase.cjs'), 'index.js'], { cwd: serverDir, env: ENV, stdio: 'pipe' });
  for (let i = 0; i < 50; i++) { try { await fetch(BASE + '/api/user/x'); return; } catch { await new Promise(r => setTimeout(r, 100)); } }
  throw new Error('server did not start');
});
after(() => proc && proc.kill());

test('TC-API-01 /api/start returns a session id', async () => {
  const r = await post('/api/start', META);
  const j = await r.json();
  assert.equal(r.status, 200); assert.match(j.sessionId, /^[0-9a-f-]{36}$/);
});

test('TC-API-02 /api/respond rejects an unknown session (404)', async () => {
  const r = await post('/api/respond', { sessionId: 'nope', domain: 'hr', questionIndex: 0, value: 3 });
  assert.equal(r.status, 404);
});

let complete;
test('TC-API-03 happy path: start → respond ×N → complete returns score, rating, ids and upload token', async () => {
  const { sessionId } = await (await post('/api/start', META)).json();
  for (const d of ['strategic', 'financial', 'hr']) for (let i = 0; i < 4; i++) await post('/api/respond', { sessionId, domain: d, questionIndex: i, value: 4 });
  const r = await post('/api/complete', { sessionId });
  complete = await r.json();
  assert.equal(r.status, 200);
  assert.ok(Number.isInteger(complete.score)); assert.ok(complete.rating); assert.ok(complete.assessmentId); assert.ok(complete.uploadToken);
});

test('TC-API-04 /api/complete is idempotent-safe: session is deleted after completion', async () => {
  const { sessionId } = await (await post('/api/start', META)).json();
  await post('/api/respond', { sessionId, domain: 'hr', questionIndex: 0, value: 3 });
  assert.equal((await post('/api/complete', { sessionId })).status, 200);
  assert.equal((await post('/api/complete', { sessionId })).status, 404);
});

test('TC-API-05 /api/complete falls back to body metadata/responses when the in-memory session is gone (server restart)', async () => {
  const r = await post('/api/complete', { sessionId: 'lost', metadata: META, responses: [{ domain: 'hr', value: 2 }] });
  assert.equal(r.status, 200);
});

test('TC-API-06 /api/complete rejects invalid email (400)', async () => {
  const r = await post('/api/complete', { sessionId: 'x', metadata: { ...META, email: 'not-an-email' }, responses: [] });
  assert.equal(r.status, 400);
});

test('TC-API-07 /api/complete rejects missing name / company (400)', async () => {
  assert.equal((await post('/api/complete', { sessionId: 'x', metadata: { ...META, name: '' }, responses: [] })).status, 400);
  assert.equal((await post('/api/complete', { sessionId: 'x', metadata: { ...META, companyName: '' }, responses: [] })).status, 400);
});

test('TC-API-08 /api/complete rejects >500 responses (400)', async () => {
  const responses = Array.from({ length: 501 }, () => ({ domain: 'hr', value: 3 }));
  assert.equal((await post('/api/complete', { sessionId: 'x', metadata: META, responses })).status, 400);
});

test('TC-API-09 /api/complete with no data returns 404', async () => {
  assert.equal((await post('/api/complete', { sessionId: 'ghost' })).status, 404);
});

test('TC-API-10 request body over 1 MB is refused', async () => {
  const r = await post('/api/start', { blob: 'x'.repeat(1_200_000) });
  assert.ok(r.status === 413 || r.status === 500, `status ${r.status}`);
});

test('TC-SEC-01 admin endpoint rejects missing / wrong key (401)', async () => {
  assert.equal((await fetch(BASE + '/api/admin/assessments')).status, 401);
  assert.equal((await fetch(BASE + '/api/admin/assessments', { headers: { 'x-admin-key': 'wrong' } })).status, 401);
});

test('TC-SEC-02 admin endpoint accepts the right key via header and lists assessments', async () => {
  const r = await fetch(BASE + '/api/admin/assessments', { headers: { 'x-admin-key': 'test-admin-key' } });
  const j = await r.json();
  assert.equal(r.status, 200); assert.ok(j.count >= 1);
});

test('TC-SEC-03 CORS: disallowed origin is rejected, allowlisted origin gets ACAO header', async () => {
  const bad = await fetch(BASE + '/api/user/x', { headers: { Origin: 'https://evil.example' } });
  assert.ok(!bad.headers.get('access-control-allow-origin'));
  assert.equal(bad.ok, false);
  const good = await fetch(BASE + '/api/user/x', { headers: { Origin: 'https://risk.infopaceindia.co.in' } });
  assert.equal(good.headers.get('access-control-allow-origin'), 'https://risk.infopaceindia.co.in');
});

test('TC-SEC-04 security headers present (helmet)', async () => {
  const r = await fetch(BASE + '/api/user/x');
  assert.ok(r.headers.get('x-content-type-options') === 'nosniff');
  assert.ok(!r.headers.get('x-powered-by'));
});

test('TC-SEC-05 /api/upload-dashboard-image rejects missing/forged token (401)', async () => {
  const body = { email: META.email, assessmentId: complete.assessmentId, imageBase64: 'AAAA', filename: 'a.jpg' };
  assert.equal((await post('/api/upload-dashboard-image', { ...body, token: 'forged.token' })).status, 401);
  assert.equal((await post('/api/upload-dashboard-image', body)).status, 401);
});

test('TC-SEC-06 /api/upload-dashboard-image accepts the genuine token; rejects it for a different email', async () => {
  const body = { email: META.email, assessmentId: complete.assessmentId, imageBase64: Buffer.from('jpgdata').toString('base64'), filename: '../../evil name.jpg', token: complete.uploadToken };
  const ok = await post('/api/upload-dashboard-image', body);
  const j = await ok.json();
  assert.equal(ok.status, 200); assert.ok(!j.path.includes('..'), `path ${j.path}`);
  assert.equal((await post('/api/upload-dashboard-image', { ...body, email: 'other@example.com' })).status, 401);
});

test('TC-SEC-07 expired upload token is rejected', async () => {
  const body64 = Buffer.from(JSON.stringify({ assessmentId: complete.assessmentId, email: META.email, exp: Date.now() - 1000 })).toString('base64url');
  const sig = crypto.createHmac('sha256', 'test-app-secret').update(body64).digest('base64url');
  const r = await post('/api/upload-dashboard-image', { email: META.email, assessmentId: complete.assessmentId, imageBase64: 'AAAA', filename: 'a.jpg', token: `${body64}.${sig}` });
  assert.equal(r.status, 401);
});

test('TC-SEC-08 /api/upload-pdf requires a paid session (402)', async () => {
  const r = await post('/api/upload-pdf', { email: META.email, assessmentId: 1, pdfBase64: 'AAAA', filename: 'r.pdf', sessionId: 'unpaid' });
  assert.equal(r.status, 402);
});

test('TC-PAY-01 /payment-status with a bad signature redirects to payment=failed', async () => {
  const r = await fetch(`${BASE}/payment-status?order_id=o1&payment_id=p1&signature=deadbeef`, { redirect: 'manual' });
  assert.equal(r.status, 302);
  assert.match(r.headers.get('location'), /payment=failed/);
});

test('TC-PAY-02 /payment-status with a valid HMAC signature redirects to payment=success', async () => {
  const sig = crypto.createHmac('sha256', 'rzp_secret').update('o2|p2').digest('hex');
  const r = await fetch(`${BASE}/payment-status?order_id=o2&payment_id=p2&signature=${sig}`, { redirect: 'manual' });
  assert.match(r.headers.get('location'), /payment=success/);
});

test('TC-PAY-03 /payment-status with missing params redirects to payment=failed', async () => {
  const r = await fetch(`${BASE}/payment-status`, { redirect: 'manual' });
  assert.match(r.headers.get('location'), /payment=failed/);
});

test('TC-PAY-04 unpaid session reports paid:false', async () => {
  const j = await (await fetch(`${BASE}/api/session/never-paid/payment`)).json();
  assert.equal(j.paid, false);
});

test('TC-PRIV-01 profile lookup by email is unauthenticated (documents known exposure D-05)', { todo: 'DEFECT D-05: anyone who knows an email can read that profile and results' }, async () => {
  const r = await fetch(`${BASE}/api/user/${encodeURIComponent(META.email)}`);
  assert.notEqual(r.status, 200, 'profile returned without any authentication');
});

test('TC-PRIV-02 assessment history by email is unauthenticated (documents known exposure D-05)', { todo: 'DEFECT D-05' }, async () => {
  const r = await fetch(`${BASE}/api/user/${encodeURIComponent(META.email)}/assessments`);
  assert.notEqual(r.status, 200, 'assessment history returned without authentication');
});

test('TC-PRIV-03 assessment by numeric id is unauthenticated (documents known exposure D-05)', { todo: 'DEFECT D-05' }, async () => {
  const r = await fetch(`${BASE}/api/assessment/${complete.assessmentId}`);
  assert.notEqual(r.status, 200, 'assessment returned without authentication');
});

test('TC-SEC-09 rate limiting: sensitive route throttles after 40 requests / 15 min', async () => {
  let last;
  for (let i = 0; i < 45; i++) last = await post('/api/upload-pdf', { email: 'bad' });
  assert.equal(last.status, 429);
});
