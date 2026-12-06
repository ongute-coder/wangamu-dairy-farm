/* Shared data rules for Wangamu Dairy Farm.
 * Used by the app (browser), the Node sync server and tested in Node.
 * Records carry ONLY farm facts: no name, device id, IP address or location.
 * Anything not listed below is dropped when data is cleaned. */
(function (root) {
  'use strict';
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
    return {
      id: c.id, name: str(c.name, 50), breed: str(c.breed, 60), birthDate: date(c.birthDate),
      births: Math.max(0, Math.floor(num(c.births))), serviceDate: date(c.serviceDate),
      serviceMethod: ['Bull', 'AI'].includes(c.serviceMethod) ? c.serviceMethod : '',
      medications: (Array.isArray(c.medications) ? c.medications : []).slice(0, 500)
        .filter((m) => m && idOk(m.id) && str(m.note).trim())
        .map((m) => ({ id: m.id, date: date(m.date), note: str(m.note, 250), updatedAt: stamp(m.updatedAt) })),
      ...(c.archived ? { archived: true } : {}), ...flag(c), updatedAt: stamp(c.updatedAt),
    };
  }
  function cleanMilking(m) {
    if (!m || !idOk(m.id) || !idOk(m.cowId) || !date(m.date)) return null;
    const litres = Math.max(0, num(m.litres));
    const sold = m.soldLitres === undefined || m.soldLitres === null ? litres : Math.min(litres, Math.max(0, num(m.soldLitres)));
    return { id: m.id, cowId: m.cowId, date: m.date, session: str(m.session, 20), litres, soldLitres: sold, ...flag(m), updatedAt: stamp(m.updatedAt) };
  }
  function cleanExpense(e) {
    if (!e || !idOk(e.id) || !date(e.date)) return null;
    return { id: e.id, date: e.date, category: str(e.category, 30), description: str(e.description, 80), amount: Math.max(0, num(e.amount)), ...flag(e), updatedAt: stamp(e.updatedAt) };
  }
  function emptyFarm() {
    return { cows: [], milkings: [], expenses: [], price: 55, currency: 'KES', priceUpdatedAt: EPOCH };
  }
  /** Returns a clean farm object, or null if the input is not farm data at all. */
  function cleanFarm(f) {
    if (!f || !Array.isArray(f.cows) || !Array.isArray(f.milkings) || !Array.isArray(f.expenses)) return null;
    const list = (arr, fn) => arr.slice(0, 200000).map(fn).filter(Boolean);
    return {
      cows: list(f.cows, cleanCow), milkings: list(f.milkings, cleanMilking), expenses: list(f.expenses, cleanExpense),
      price: Math.max(0, num(f.price)), currency: ['KES', 'UGX', 'TZS', 'USD'].includes(f.currency) ? f.currency : 'KES',
      priceUpdatedAt: stamp(f.priceUpdatedAt),
    };
  }
  /** Merge two clean farms: the most recently edited copy of each record wins. Ties keep `incoming`. */
  function mergeFarms(current, incoming) {
    const out = { ...current };
    for (const key of ['cows', 'milkings', 'expenses']) {
      const map = new Map((current[key] || []).map((x) => [x.id, x]));
      for (const x of incoming[key] || []) {
        const old = map.get(x.id);
        if (!old || Date.parse(x.updatedAt) >= Date.parse(old.updatedAt)) map.set(x.id, x);
      }
      out[key] = [...map.values()];
    }
    if (Date.parse(incoming.priceUpdatedAt) >= Date.parse(current.priceUpdatedAt)) {
      out.price = incoming.price; out.currency = incoming.currency; out.priceUpdatedAt = incoming.priceUpdatedAt;
    }
    return out;
  }

  const api = { EPOCH, cleanFarm, mergeFarms, emptyFarm };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.FarmCore = api;
})(typeof self !== 'undefined' ? self : globalThis);
