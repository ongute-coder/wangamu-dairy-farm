import { spawn } from 'node:child_process';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import worker from '../worker/worker.js';

const T = 'test-token-12345';
const farm = (o = {}) => ({ cows: [], milkings: [], expenses: [], price: 55, currency: 'KES', priceUpdatedAt: '2026-01-01T00:00:00.000Z', ...o });
const cow = (id, name, at) => ({ id, name, breed: 'Friesian', birthDate: '2022-01-01', births: 1, serviceDate: '', serviceMethod: '', medications: [], updatedAt: at });
const milk = (id, at, extra = {}) => ({ id, cowId: 'c1', date: '2026-12-06', session: 'Morning', litres: 8, soldLitres: 8, updatedAt: at, ...extra });

async function suite(name, call) {
  // 1. auth
  assert.equal((await call('GET', null, 'wrong')).status, 401, `${name}: bad token rejected`);
  assert.equal((await call('GET', null, '')).status, 401, `${name}: empty token rejected`);
  // 2. empty then device A writes
  let r = await call('GET'); assert.equal((await r.json()).farm.cows.length, 0);
  await call('PUT', { farm: farm({ cows: [cow('c1', 'Nyota', '2026-12-01T00:00:00Z')], milkings: [milk('m1', '2026-12-06T05:00:00Z')] }) });
  // 3. device B (stale, never saw A) writes its own record: both survive
  r = await call('PUT', { farm: farm({ milkings: [milk('m2', '2026-12-06T06:00:00Z', { litres: 5, soldLitres: 5 })] }) });
  let f = (await r.json()).farm; assert.deepEqual(f.milkings.map((m) => m.id).sort(), ['m1', 'm2'], `${name}: records from two devices merged`);
  // 4. delete (tombstone) propagates and newest edit wins
  r = await call('PUT', { farm: farm({ milkings: [milk('m1', '2026-12-06T07:00:00Z', { deleted: true })] }) });
  f = (await r.json()).farm; assert.equal(f.milkings.find((m) => m.id === 'm1').deleted, true);
  r = await call('PUT', { farm: farm({ milkings: [milk('m1', '2026-12-06T04:00:00Z', { litres: 99 })] }) });
  f = (await r.json()).farm; assert.equal(f.milkings.find((m) => m.id === 'm1').deleted, true, `${name}: older edit cannot undo newer delete`);
  // 5. anonymity: identifying extras are never stored
  r = await call('PUT', { farm: farm({ milkings: [milk('m3', '2026-12-06T08:00:00Z', { deviceId: 'PHONE-123', ip: '1.2.3.4', userAgent: 'Pixel', location: 'x', recordedBy: 'Bob' })] }) });
  f = (await r.json()).farm; const m3 = f.milkings.find((m) => m.id === 'm3');
  assert.deepEqual(Object.keys(m3).sort(), ['cowId', 'date', 'id', 'litres', 'session', 'soldLitres', 'updatedAt'], `${name}: only farm fields kept`);
  assert.ok(!JSON.stringify(f).match(/PHONE-123|1\.2\.3\.4|Pixel|Bob/), `${name}: no device info anywhere`);
  // 6. junk is rejected / sanitised
  assert.equal((await call('PUT', { farm: { cows: 'x' } })).status, 400);
  r = await call('PUT', { farm: farm({ milkings: [{ id: 'bad', cowId: 'c1', date: 'not-a-date', litres: 5 }, milk('m4', '2026-12-06T09:00:00Z', { litres: -5, soldLitres: 50 })] }) });
  f = (await r.json()).farm; assert.ok(!f.milkings.find((m) => m.id === 'bad')); const m4 = f.milkings.find((m) => m.id === 'm4'); assert.equal(m4.litres, 0); assert.equal(m4.soldLitres, 0);
  console.log(`PASS ${name}`);
}

// --- Node server ---
const file = `/tmp/farm-test-${process.pid}.json`;
const port = 4900 + (process.pid % 90);
const srv = spawn('node', ['server.js'], { env: { ...process.env, PORT: port, FARM_SYNC_TOKEN: T, FARM_DATA_FILE: file }, stdio: 'pipe' });
let logs = ''; srv.stdout.on('data', (d) => (logs += d)); srv.stderr.on('data', (d) => (logs += d));
await new Promise((r) => setTimeout(r, 700));
const base = `http://127.0.0.1:${port}`;
try {
  await suite('node-server', (method, body, token = T) => fetch(`${base}/api/records`, { method, headers: { 'Content-Type': 'application/json', 'X-Farm-Sync-Token': token }, body: body ? JSON.stringify(body) : undefined }));
  const html = await fetch(base + '/'); assert.equal(html.status, 200); assert.match(await html.text(), /Wangamu Dairy Farm/);
  assert.equal((await fetch(base + '/server.js')).status, 404, 'server source is not downloadable');
  assert.ok([403, 404].includes((await fetch(base + '/..%2fserver.js')).status), 'path traversal blocked');
  assert.equal((await fetch(base + '/farm-core.js')).status, 200);
  const pre = await fetch(`${base}/api/records`, { method: 'OPTIONS', headers: { Origin: 'https://localhost' } }); assert.equal(pre.status, 204); assert.equal(pre.headers.get('access-control-allow-origin'), '*');
  assert.ok(!/1\.2\.3\.4|127\.0\.0\.1/.test(logs), 'server logs contain no IPs');
  assert.ok(!/PHONE-123/.test(fs.readFileSync(file, 'utf8')), 'stored file has no device info');
  console.log('PASS server static files, CORS, no-IP logs');
} finally { srv.kill(); fs.rmSync(file, { force: true }); }

// --- Cloudflare worker with a fake KV ---
const store = new Map();
const env = { FARM_SYNC_TOKEN: T, FARM_KV: { get: async (k, t) => (store.has(k) ? (t === 'json' ? JSON.parse(store.get(k)) : store.get(k)) : null), put: async (k, v) => void store.set(k, v) } };
await suite('cloudflare-worker', (method, body, token = T) => worker.fetch(new Request('https://x.workers.dev/api/records', { method, headers: { 'Content-Type': 'application/json', 'X-Farm-Sync-Token': token }, body: body ? JSON.stringify(body) : undefined }), env));
assert.equal((await worker.fetch(new Request('https://x.workers.dev/api/records', { headers: { 'X-Farm-Sync-Token': T } }), { ...env, FARM_SYNC_TOKEN: '' })).status, 401, 'worker refuses to run without a configured secret');
console.log('PASS worker refuses with no secret');

// Unchanged data must not cause a storage write (free KV plan limit)
let writes = 0; const kv2 = new Map();
const env2 = { FARM_SYNC_TOKEN: T, FARM_KV: { get: async (k, t) => (kv2.has(k) ? JSON.parse(kv2.get(k)) : null), put: async (k, v) => { writes++; kv2.set(k, v); } } };
const put = () => worker.fetch(new Request('https://x.workers.dev/api/records', { method: 'PUT', headers: { 'X-Farm-Sync-Token': T }, body: JSON.stringify({ farm: farm({ cows: [cow('c1', 'Nyota', '2026-12-01T00:00:00Z')] }) }) }), env2);
await put(); await put(); await put(); assert.equal(writes, 1, 'identical syncs write once');
console.log('PASS no repeat writes for unchanged data');
