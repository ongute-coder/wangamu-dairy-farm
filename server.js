'use strict';
/* Wangamu Dairy Farm: web app + sync service (Node.js 18+, no packages needed).
 * Privacy: the server never logs IP addresses or device details and stores only
 * cleaned farm records (see www/farm-core.js). */
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const Core = require('./www/farm-core.js');

const WWW = path.join(__dirname, 'www');
const DATA_FILE = process.env.FARM_DATA_FILE || path.join(__dirname, 'farm-records.json');
const PORT = Number(process.env.PORT || 4173);
const TOKEN = process.env.FARM_SYNC_TOKEN;
if (!TOKEN || TOKEN.length < 8) { console.error('Set FARM_SYNC_TOKEN to a private code of at least 8 characters before starting.'); process.exit(1); }
const types = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png' };
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest();
const tokenOk = (given) => crypto.timingSafeEqual(sha(given || ''), sha(TOKEN));
function readFarm() { try { return Core.cleanFarm(JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')).farm) || Core.emptyFarm(); } catch { return Core.emptyFarm(); } }
function writeFarm(farm) { const tmp = `${DATA_FILE}.${crypto.randomUUID()}.tmp`; fs.writeFileSync(tmp, JSON.stringify({ updatedAt: new Date().toISOString(), farm })); fs.renameSync(tmp, DATA_FILE); }
const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, PUT, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type, X-Farm-Sync-Token', 'Access-Control-Max-Age': '600' };
function send(res, status, data, headers = {}) { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...headers }); res.end(JSON.stringify(data)); }

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname === '/api/records') {
    const api = (s, d) => send(res, s, d, cors);
    if (req.method === 'OPTIONS') { res.writeHead(204, cors); return res.end(); }
    if (!tokenOk(req.headers['x-farm-sync-token'])) return api(401, { error: 'Invalid sync code' });
    if (req.method === 'GET') return api(200, { farm: readFarm() });
    if (req.method === 'PUT') {
      const chunks = []; let size = 0; let tooBig = false;
      req.on('data', (c) => { size += c.length; if (size > 8_000_000) { tooBig = true; req.destroy(); } else chunks.push(c); });
      req.on('close', () => { if (tooBig && !res.writableEnded) api(413, { error: 'Too much data' }); });
      req.on('end', () => {
        try {
          const incoming = Core.cleanFarm(JSON.parse(Buffer.concat(chunks).toString('utf8')).farm);
          if (!incoming) return api(400, { error: 'Invalid farm data' });
          const current = readFarm(); const farm = Core.mergeFarms(current, incoming); if (JSON.stringify(farm) !== JSON.stringify(current)) writeFarm(farm); return api(200, { farm });
        } catch { return api(400, { error: 'Invalid JSON body' }); }
      });
      return;
    }
    return api(405, { error: 'Method not allowed' });
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, { error: 'Method not allowed' });
  let requested; try { requested = decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname); } catch { return send(res, 400, { error: 'Bad request' }); }
  const file = path.resolve(WWW, `.${requested}`);
  if (!file.startsWith(WWW + path.sep)) return send(res, 403, { error: 'Forbidden' });
  fs.readFile(file, (err, data) => {
    if (err) return send(res, 404, { error: 'Not found' });
    const base = path.basename(file);
    res.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream', 'X-Content-Type-Options': 'nosniff', 'Cache-Control': base === 'index.html' || base === 'sw.js' ? 'no-cache' : 'public, max-age=3600' });
    res.end(req.method === 'HEAD' ? undefined : data);
  });
});
server.listen(PORT, '0.0.0.0', () => console.log(`Wangamu Dairy Farm running on http://localhost:${PORT}`));
