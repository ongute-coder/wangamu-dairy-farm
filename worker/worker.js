/* Free sync service for Wangamu Dairy Farm on Cloudflare Workers + KV.
 * Paste this whole file into a new Worker. Needs: a KV binding named FARM_KV and a
 * secret named FARM_SYNC_TOKEN. Stores only cleaned farm records. No IPs or device info are saved. */
const EPOCH = '1970-01-01T00:00:00.000Z';
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const str = (v, max = 300) => String(v ?? '').slice(0, max);
const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const date = (v) => (DATE_RE.test(String(v || '')) ? String(v) : '');
const stamp = (v) => (Number.isFinite(Date.parse(v)) ? new Date(v).toISOString() : EPOCH);
const idOk = (v) => typeof v === 'string' && v.length > 0 && v.length <= 80;
const flag = (x) => (x && x.deleted ? { deleted: true } : {});
function cleanCow(c) {
  if (!c || !idOk(c.id) || !str(c.name).trim()) return null;
  return { id: c.id, name: str(c.name, 50), breed: str(c.breed, 60), birthDate: date(c.birthDate), births: Math.max(0, Math.floor(num(c.births))), serviceDate: date(c.serviceDate), serviceMethod: ['Bull', 'AI'].includes(c.serviceMethod) ? c.serviceMethod : '',
    medications: (Array.isArray(c.medications) ? c.medications : []).slice(0, 500).filter((m) => m && idOk(m.id) && str(m.note).trim()).map((m) => ({ id: m.id, date: date(m.date), note: str(m.note, 250), updatedAt: stamp(m.updatedAt) })),
    ...(c.archived ? { archived: true } : {}), ...flag(c), updatedAt: stamp(c.updatedAt) };
}
function cleanMilking(m) {
  if (!m || !idOk(m.id) || !idOk(m.cowId) || !date(m.date)) return null;
  const litres = Math.max(0, num(m.litres)); const sold = m.soldLitres === undefined || m.soldLitres === null ? litres : Math.min(litres, Math.max(0, num(m.soldLitres)));
  return { id: m.id, cowId: m.cowId, date: m.date, session: str(m.session, 20), litres, soldLitres: sold, ...flag(m), updatedAt: stamp(m.updatedAt) };
}
function cleanExpense(e) {
  if (!e || !idOk(e.id) || !date(e.date)) return null;
  return { id: e.id, date: e.date, category: str(e.category, 30), description: str(e.description, 80), amount: Math.max(0, num(e.amount)), ...flag(e), updatedAt: stamp(e.updatedAt) };
}
const emptyFarm = () => ({ cows: [], milkings: [], expenses: [], price: 55, currency: 'KES', priceUpdatedAt: EPOCH });
function cleanFarm(f) {
  if (!f || !Array.isArray(f.cows) || !Array.isArray(f.milkings) || !Array.isArray(f.expenses)) return null;
  const list = (a, fn) => a.slice(0, 200000).map(fn).filter(Boolean);
  return { cows: list(f.cows, cleanCow), milkings: list(f.milkings, cleanMilking), expenses: list(f.expenses, cleanExpense), price: Math.max(0, num(f.price)), currency: ['KES', 'UGX', 'TZS', 'USD'].includes(f.currency) ? f.currency : 'KES', priceUpdatedAt: stamp(f.priceUpdatedAt) };
}
function mergeFarms(current, incoming) {
  const out = { ...current };
  for (const key of ['cows', 'milkings', 'expenses']) {
    const map = new Map((current[key] || []).map((x) => [x.id, x]));
    for (const x of incoming[key] || []) { const old = map.get(x.id); if (!old || Date.parse(x.updatedAt) >= Date.parse(old.updatedAt)) map.set(x.id, x); }
    out[key] = [...map.values()];
  }
  if (Date.parse(incoming.priceUpdatedAt) >= Date.parse(current.priceUpdatedAt)) { out.price = incoming.price; out.currency = incoming.currency; out.priceUpdatedAt = incoming.priceUpdatedAt; }
  return out;
}
const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, PUT, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type, X-Farm-Sync-Token', 'Access-Control-Max-Age': '600' };
const json = (status, data) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...CORS } });
async function tokenOk(given, secret) {
  if (!secret || secret.length < 8) return false;
  const enc = new TextEncoder(); const [a, b] = await Promise.all([crypto.subtle.digest('SHA-256', enc.encode(given || '')), crypto.subtle.digest('SHA-256', enc.encode(secret))]);
  const x = new Uint8Array(a), y = new Uint8Array(b); let diff = 0; for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i]; return diff === 0;
}
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
    if (url.pathname === '/' ) return new Response('Wangamu Dairy Farm sync service is running.', { headers: { 'Content-Type': 'text/plain', ...CORS } });
    if (url.pathname !== '/api/records') return json(404, { error: 'Not found' });
    if (!env.FARM_KV) return json(500, { error: 'Storage is not connected. Add the FARM_KV binding.' });
    if (!(await tokenOk(request.headers.get('X-Farm-Sync-Token'), env.FARM_SYNC_TOKEN))) return json(401, { error: 'Invalid sync code' });
    const read = async () => cleanFarm(await env.FARM_KV.get('farm', 'json')) || emptyFarm();
    if (request.method === 'GET') return json(200, { farm: await read() });
    if (request.method === 'PUT') {
      const text = await request.text(); if (text.length > 8_000_000) return json(413, { error: 'Too much data' });
      let incoming; try { incoming = cleanFarm(JSON.parse(text).farm); } catch { return json(400, { error: 'Invalid JSON body' }); }
      if (!incoming) return json(400, { error: 'Invalid farm data' });
      const current = await read(); const farm = mergeFarms(current, incoming);
      const next = JSON.stringify(farm); if (next !== JSON.stringify(current)) await env.FARM_KV.put('farm', next); // KV free plan allows ~1000 writes a day
      return json(200, { farm });
    }
    return json(405, { error: 'Method not allowed' });
  },
};
