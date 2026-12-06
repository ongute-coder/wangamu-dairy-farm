'use strict';
/* Wangamu Dairy Farm - works fully offline. Data is saved on the device and,
 * if a sync server is connected, merged between devices. No names, device ids
 * or locations are ever stored with a record. */
const FARM_KEY = 'wangamu-dairy-farm-v1';
const SETTINGS_KEY = 'wangamu-sync-settings-v1';
const Core = window.FarmCore;
const $ = (id) => document.getElementById(id);
const pad = (n) => String(n).padStart(2, '0');
const localDate = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
let today = localDate();
const now = () => new Date().toISOString();
const id = () => (window.crypto && crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`);
const fmt = (n, digits = 1) => new Intl.NumberFormat('en', { maximumFractionDigits: digits, minimumFractionDigits: digits }).format(n || 0);
const money = (n, cur = 'KES') => `${cur} ${new Intl.NumberFormat('en', { maximumFractionDigits: 0 }).format(Math.round(n || 0))}`;
const escapeHtml = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const dateLabel = (d, opts = { month: 'short', day: 'numeric' }) => new Intl.DateTimeFormat('en', opts).format(new Date(`${d}T00:00:00`));
const sum = (arr, f) => arr.reduce((s, x) => s + (Number(f(x)) || 0), 0);
const sold = (m) => Number(m.soldLitres ?? m.litres) || 0;

let period = 'today';
let syncing = false;
let syncTimer;
let farm = readFarm();
let settings = readSettings();

/* ---------- storage ---------- */
function readSettings() {
  try { return { url: '', token: '', email: '', ...JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}') }; } catch { return { url: '', token: '', email: '' }; }
}
function saveSettings() { try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch {} }
function readFarm() {
  try {
    const raw = JSON.parse(localStorage.getItem(FARM_KEY) || 'null');
    const clean = Core.cleanFarm(raw);
    if (clean) return clean;
    // Keep records from the earliest daily-summary version of the app.
    const old = JSON.parse(localStorage.getItem('fieldnote-dairy-records-v1') || '[]');
    if (Array.isArray(old) && old.length) {
      const f = Core.emptyFarm(); const cowId = 'legacy-farm-total';
      f.cows = [{ id: cowId, name: 'Older farm totals', breed: 'Farm total', birthDate: '', births: 0, serviceDate: '', serviceMethod: '', medications: [], updatedAt: now() }];
      f.milkings = old.filter((r) => r.date).map((r) => ({ id: id(), cowId, date: r.date, session: 'Daily total', litres: Number(r.litres) || 0, soldLitres: Number(r.litres) || 0, updatedAt: now() }));
      f.expenses = old.filter((r) => r.date && Number(r.feed) > 0).map((r) => ({ id: id(), date: r.date, category: 'Feed', description: 'Feed cost from previous daily record', amount: Number(r.feed) || 0, updatedAt: now() }));
      f.price = Number(old.at(-1)?.price) || 55;
      return Core.cleanFarm(f);
    }
  } catch {}
  return Core.emptyFarm();
}
function saveLocal() { try { localStorage.setItem(FARM_KEY, JSON.stringify(farm)); } catch { toast('Could not save on this device. Free some phone storage.'); } }
const live = (k) => farm[k].filter((x) => !x.deleted);
const cowName = (cowId) => farm.cows.find((c) => c.id === cowId)?.name || 'Unknown cow';

/* ---------- periods ---------- */
function rangeFor(p) {
  const end = new Date(`${today}T00:00:00`); const n = p === 'today' ? 1 : p === 'week' ? 7 : 30;
  const start = new Date(end); start.setDate(start.getDate() - n + 1);
  return { start: localDate(start), end: today, n };
}
const inPeriod = (d, p = period) => { const r = rangeFor(p); return d >= r.start && d <= r.end; };
const periodName = (p) => (p === 'today' ? 'Today' : p === 'week' ? 'Last 7 days' : 'Last 30 days');

/* ---------- rendering ---------- */
function toast(msg) {
  const t = $('toast'); t.textContent = msg; t.hidden = false; clearTimeout(toast.t);
  toast.t = setTimeout(() => { t.hidden = true; }, 3500);
}
function milkGroups(list) {
  const map = new Map();
  for (const m of list) {
    const k = `${m.date}|${m.cowId}`; const v = map.get(k) || { date: m.date, cowId: m.cowId, litres: 0, entries: 0 };
    v.litres += Number(m.litres) || 0; v.entries++; map.set(k, v);
  }
  return [...map.values()].sort((a, b) => b.date.localeCompare(a.date) || cowName(a.cowId).localeCompare(cowName(b.cowId)));
}
function render() {
  document.querySelectorAll('.currency-label').forEach((el) => { el.textContent = farm.currency; });
  $('header-price').textContent = `${farm.currency} ${fmt(farm.price, 2)} / L`;
  $('current-price-inline').textContent = `${farm.currency} ${fmt(farm.price, 2)} / litre`;
  renderOverview(); renderMilk(); renderHerd(); renderExpenses();
}
function renderOverview() {
  const milkings = live('milkings').filter((m) => inPeriod(m.date));
  const expenses = live('expenses').filter((e) => inPeriod(e.date));
  const total = sum(milkings, (m) => m.litres); const income = sum(milkings, sold) * farm.price; const costs = sum(expenses, (e) => e.amount);
  $('today-date').textContent = new Intl.DateTimeFormat('en', { weekday: 'long', month: 'long', day: 'numeric' }).format(new Date());
  $('range-label').textContent = periodName(period);
  $('metric-milk').textContent = fmt(total);
  $('milk-note').textContent = milkings.length ? `${milkings.length} ${milkings.length === 1 ? 'milking entry' : 'milking entries'}` : 'Add a milking to begin';
  $('metric-income').textContent = fmt(income, 0); $('metric-expense').textContent = fmt(costs, 0); $('metric-profit').textContent = fmt(income - costs, 0);
  const todays = milkGroups(live('milkings').filter((m) => m.date === today));
  $('today-cow-list').innerHTML = todays.map((g) => `<div class="today-cow-row"><span class="cow-avatar-small">${escapeHtml(cowName(g.cowId).slice(0, 1).toUpperCase())}</span><span class="today-cow-name"><b>${escapeHtml(cowName(g.cowId))}</b><small>${g.entries} ${g.entries === 1 ? 'milking' : 'milkings'} today</small></span><strong>${fmt(g.litres)} L</strong></div>`).join('');
  $('today-empty').hidden = todays.length > 0; $('today-cow-list').hidden = todays.length === 0;
  renderChart();
}
function renderChart() {
  const mode = $('chart-mode').value; const end = new Date(`${today}T00:00:00`); const days = [];
  for (let n = 6; n >= 0; n--) {
    const d = new Date(end); d.setDate(d.getDate() - n); const key = localDate(d);
    const e = live('milkings').filter((m) => m.date === key); const litres = sum(e, (m) => m.litres);
    days.push({ date: key, litres, value: mode === 'sales' ? sum(e, sold) * farm.price : litres });
  }
  const cap = Math.ceil(Math.max(5, ...days.map((d) => d.value)) / 5) * 5; const sales = mode === 'sales';
  $('chart-top').textContent = sales ? `${farm.currency} ${fmt(cap, 0)}` : `${fmt(cap, 0)} L`;
  $('chart-mid').textContent = sales ? `${farm.currency} ${fmt(cap / 2, 0)}` : `${fmt(cap / 2, 0)} L`;
  $('chart-bottom').textContent = sales ? `${farm.currency} 0` : '0 L';
  $('chart-columns').innerHTML = days.map((d) => `<div class="chart-bar-wrap" title="${dateLabel(d.date)}: ${sales ? money(d.value, farm.currency) : fmt(d.litres) + ' L'}"><div class="chart-bar ${d.date === today ? 'today' : ''}" style="height:${Math.max(d.value ? 3 : 1, (d.value / cap) * 100)}%"></div></div>`).join('');
  $('chart-legend-label').textContent = sales ? 'Sales value' : 'Milk collected';
  $('chart-summary').textContent = sales ? `${money(sum(days, (d) => d.value), farm.currency)} sales value in 7 days` : `${fmt(sum(days, (d) => d.litres))} litres in 7 days`;
  $('chart-xlabels').innerHTML = days.map((d) => `<span>${dateLabel(d.date)}</span>`).join('');
}
const delBtn = (kind, rid, label) => `<button class="row-delete" data-del="${kind}" data-id="${escapeHtml(rid)}" aria-label="Delete ${escapeHtml(label)}">✕</button>`;
function renderMilk() {
  const all = live('milkings').filter((m) => inPeriod(m.date)).sort((a, b) => b.date.localeCompare(a.date));
  const filter = $('milk-filter').value;
  const activeCows = live('cows');
  $('milk-filter').innerHTML = '<option value="all">All cows</option>' + activeCows.map((c) => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.name)}</option>`).join('');
  if (filter !== 'all' && activeCows.some((c) => c.id === filter)) $('milk-filter').value = filter;
  const f = $('milk-filter').value; const list = f === 'all' ? all : all.filter((m) => m.cowId === f);
  const ids = new Set(all.map((m) => m.cowId));
  $('milk-total-title').textContent = `${fmt(sum(all, (m) => m.litres))} litres`;
  $('milk-cow-count').textContent = `${ids.size} ${ids.size === 1 ? 'cow' : 'cows'}`;
  $('milk-value-title').textContent = money(sum(all, sold) * farm.price, farm.currency);
  $('milk-entry-list').innerHTML = list.slice(0, 150).map((m) => `<div class="entry-row has-delete"><div class="entry-icon milk-entry-icon">◉</div><div class="entry-main"><b>${escapeHtml(cowName(m.cowId))} <span class="session-tag">${escapeHtml(m.session)}</span></b><small>${dateLabel(m.date, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })}</small></div><div class="entry-detail"><b>${fmt(m.litres)} L milked</b><small>${fmt(sold(m))} L sold · ${money(sold(m) * farm.price, farm.currency)}</small></div>${delBtn('milkings', m.id, 'milking')}</div>`).join('');
  $('milk-empty').hidden = list.length > 0;
}
function age(d) {
  if (!d) return 'Age not entered';
  const born = new Date(`${d}T00:00:00`); const n = new Date();
  let months = (n.getFullYear() - born.getFullYear()) * 12 + n.getMonth() - born.getMonth(); if (n.getDate() < born.getDate()) months--;
  if (months < 0) return 'Birth date is in the future';
  const y = Math.floor(months / 12), r = months % 12;
  return y ? `${y} ${y === 1 ? 'year' : 'years'}${r ? ` ${r} mo` : ''}` : `${months} months`;
}
function renderHerd() {
  const cows = live('cows').filter((c) => !c.archived).sort((a, b) => a.name.localeCompare(b.name));
  $('herd-count').textContent = `${cows.length} ${cows.length === 1 ? 'cow' : 'cows'}`; $('herd-empty').hidden = cows.length > 0;
  $('cow-list').innerHTML = cows.map((c) => {
    const todays = live('milkings').filter((m) => m.cowId === c.id && m.date === today);
    const meds = (c.medications || []).slice().sort((a, b) => a.date.localeCompare(b.date)).slice(-3);
    const medText = meds.length ? meds.map((m) => `${m.date ? dateLabel(m.date) : ''} · ${escapeHtml(m.note)}`).join('<br>') : 'No medicine recorded';
    const served = c.serviceDate ? `${dateLabel(c.serviceDate)} · ${escapeHtml(c.serviceMethod || 'Method not recorded')}` : 'Service date not entered';
    return `<article class="cow-card"><div class="cow-card-top"><span class="cow-avatar">${escapeHtml(c.name.slice(0, 1).toUpperCase())}</span><div class="cow-name"><h2>${escapeHtml(c.name)}</h2><span>${escapeHtml(c.breed || 'Type not entered')}</span></div><button class="card-more" data-edit-cow="${escapeHtml(c.id)}" aria-label="Edit ${escapeHtml(c.name)} details">✎</button></div><div class="cow-today"><span>Milk today</span><b>${fmt(sum(todays, (m) => m.litres))} L</b><small>${todays.length} milkings</small></div><div class="cow-details"><div><small>Age</small><b>${age(c.birthDate)}</b></div><div><small>Calves born</small><b>${Number(c.births) || 0}</b></div><div class="wide-detail"><small>Last served</small><b>${served}</b></div><div class="wide-detail"><small>Medicine / care</small><b>${medText}</b></div></div><div class="cow-actions"><button class="primary-button" data-milk-cow="${escapeHtml(c.id)}">＋ Record milk</button><button class="outline-button" data-edit-cow="${escapeHtml(c.id)}">Update details</button></div></article>`;
  }).join('');
}
function renderExpenses() {
  const filter = $('expense-filter').value; const all = live('expenses').sort((a, b) => b.date.localeCompare(a.date));
  const list = filter === 'all' ? all : all.filter((e) => e.category === filter);
  $('expense-total-title').textContent = money(sum(all.filter((e) => inPeriod(e.date)), (e) => e.amount), farm.currency);
  const icon = { Feed: '♧', 'Worker pay': '♙', Medicine: '＋' };
  $('expense-list').innerHTML = list.slice(0, 150).map((e) => `<div class="entry-row has-delete"><div class="entry-icon expense-entry-icon">${icon[e.category] || '▤'}</div><div class="entry-main"><b>${escapeHtml(e.category)}</b><small>${escapeHtml(e.description || 'Farm expense')} · ${dateLabel(e.date, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })}</small></div><div class="entry-detail"><b>${money(e.amount, farm.currency)}</b></div>${delBtn('expenses', e.id, 'expense')}</div>`).join('');
  $('expense-empty').hidden = list.length > 0;
}

/* ---------- sync ---------- */
function setSyncState(state, message) {
  $('sync-status').className = `sync-pill ${state || ''}`; $('sync-status').innerHTML = `<i></i><span>${escapeHtml(message)}</span>`;
  $('footer-sync-dot').className = state || '';
  $('footer-sync-label').textContent = state === 'synced' ? 'All devices synced' : state === 'error' ? 'Sync unavailable' : 'Saved on this device';
}
function mergeIn(remote) {
  const clean = Core.cleanFarm(remote); if (!clean) return;
  farm = Core.mergeFarms(farm, clean); saveLocal(); render();
}
const hasSync = () => Boolean(settings.url && settings.token);
let dirty = true; // true = this device has changes the server has not seen yet
async function syncNow(manual) {
  if (!hasSync() || syncing) return;
  if (!navigator.onLine) { setSyncState('', 'Offline - saved on this device'); if (manual) $('settings-status').textContent = 'No internet right now. Your records are safe on this device and will sync later.'; return; }
  syncing = true; setSyncState('syncing', 'Syncing farm records'); let ok = false;
  const ctl = new AbortController(); const timer = setTimeout(() => ctl.abort(), 20000);
  try {
    const base = settings.url.replace(/\/$/, '');
    const headers = { 'Content-Type': 'application/json', 'X-Farm-Sync-Token': settings.token };
    const res = await fetch(`${base}/api/records`, { headers, signal: ctl.signal });
    if (!res.ok) throw new Error(res.status === 401 ? 'The sync code is not correct' : 'Could not reach the sync server');
    mergeIn((await res.json()).farm);
    if (dirty) { // only send when something changed here (saves data, battery and free server limits)
      dirty = false;
      const put = await fetch(`${base}/api/records`, { method: 'PUT', headers, body: JSON.stringify({ farm }), signal: ctl.signal });
      if (!put.ok) { dirty = true; throw new Error('Could not save farm records to the server'); }
      mergeIn((await put.json()).farm);
    }
    ok = true; setSyncState('synced', 'All devices synced'); $('settings-status').textContent = 'Connected. Records are shared between your devices.';
  } catch (e) {
    dirty = true; setSyncState('error', 'Sync unavailable');
    $('settings-status').textContent = `${e.name === 'AbortError' ? 'The server took too long to answer' : e.message}. Your records remain saved on this device.`;
  } finally { clearTimeout(timer); syncing = false; if (ok && dirty) setTimeout(syncNow, 1500); }
}
function queueSync() {
  dirty = true; saveLocal(); render();
  if (hasSync()) { setSyncState('syncing', 'Changes waiting'); clearTimeout(syncTimer); syncTimer = setTimeout(syncNow, 400); }
}
const b64 = { enc: (o) => btoa(unescape(encodeURIComponent(JSON.stringify(o)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''), dec: (s) => JSON.parse(decodeURIComponent(escape(atob(s.replace(/-/g, '+').replace(/_/g, '/'))))) };
function joinLink() { return `${location.origin}${location.pathname}#join=${b64.enc({ u: settings.url, t: settings.token })}`; }
function handleJoinHash() {
  const m = /^#join=(.+)$/.exec(location.hash); if (!m) return;
  history.replaceState(null, '', location.pathname + location.search);
  try {
    const { u, t } = b64.dec(m[1]); new URL(u);
    if (typeof t === 'string' && t && confirm('Connect this device to your farm sync so records are shared with your other devices?')) {
      settings.url = u.replace(/\/$/, ''); settings.token = t; saveSettings(); toast('Connected. Syncing now...'); syncNow();
    }
  } catch { toast('That setup link is not valid.'); }
}

/* ---------- reports ---------- */
function reportData(p) {
  const r = rangeFor(p);
  const milk = live('milkings').filter((m) => inPeriod(m.date, p)).sort((a, b) => a.date.localeCompare(b.date));
  const exp = live('expenses').filter((e) => inPeriod(e.date, p)).sort((a, b) => a.date.localeCompare(b.date));
  const litres = sum(milk, (m) => m.litres), soldL = sum(milk, sold), income = soldL * farm.price, costs = sum(exp, (e) => e.amount);
  const perCow = new Map(); for (const m of milk) perCow.set(m.cowId, (perCow.get(m.cowId) || 0) + (Number(m.litres) || 0));
  const byCat = new Map(); for (const e of exp) byCat.set(e.category, (byCat.get(e.category) || 0) + (Number(e.amount) || 0));
  const full = { year: 'numeric', month: 'short', day: 'numeric' };
  const range = r.n === 1 ? dateLabel(r.end, full) : `${dateLabel(r.start, full)} to ${dateLabel(r.end, full)}`;
  const cur = farm.currency;
  const lines = [`Wangamu Dairy Farm - ${periodName(p)} report`, range, '',
    `Milk collected: ${fmt(litres)} L`, `Milk sold: ${fmt(soldL)} L (at ${cur} ${fmt(farm.price, 2)} per litre)`,
    `Estimated milk income: ${money(income, cur)}`, `Farm expenses: ${money(costs, cur)}`,
    ...[...byCat].map(([c, v]) => `   - ${c}: ${money(v, cur)}`), `Estimated profit: ${money(income - costs, cur)}`, ''];
  if (perCow.size) { lines.push('Milk per cow:'); for (const [cid, v] of [...perCow].sort((a, b) => b[1] - a[1])) lines.push(`   - ${cowName(cid)}: ${fmt(v)} L`); lines.push(''); }
  lines.push(`Cows on the farm: ${live('cows').filter((c) => !c.archived).length}`);
  return { text: lines.join('\n'), milk, exp, range };
}
const csvCell = (v) => { let s = String(v ?? ''); if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
function reportCsv(p) {
  const d = reportData(p); const cur = farm.currency;
  const rows = [['Type', 'Date', 'Cow', 'Milking or category', 'Description', 'Litres collected', 'Litres sold', `Amount (${cur})`]];
  for (const m of d.milk) rows.push(['Milk', m.date, cowName(m.cowId), m.session, '', m.litres, sold(m), Math.round(sold(m) * farm.price * 100) / 100]);
  for (const e of d.exp) rows.push(['Expense', e.date, '', e.category, e.description, '', '', e.amount]);
  return '﻿' + rows.map((r) => r.map(csvCell).join(',')).join('\r\n');
}
const reportFileName = (p, ext) => `Wangamu-Dairy-${p === 'today' ? 'Today' : p === 'week' ? '7-days' : '30-days'}-${today}.${ext}`;
const plugin = (n) => window.Capacitor?.Plugins?.[n];
async function shareFile(name, mime, text, title, body) {
  const cap = window.Capacitor?.isNativePlatform?.();
  if (cap && plugin('Filesystem') && plugin('Share')) {
    const w = await plugin('Filesystem').writeFile({ path: name, data: text, directory: 'CACHE', encoding: 'utf8' });
    await plugin('Share').share({ title, text: body || title, files: [w.uri], dialogTitle: 'Send file' }); return true;
  }
  const file = new File([text], name, { type: mime });
  if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], title, text: body || title }); return true; }
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: mime })); a.download = name;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); return false;
}
const emailOk = (v) => /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/.test(v);
function openReport() {
  $('report-period').value = period; $('report-email').value = settings.email || ''; $('report-error').textContent = ''; refreshReport(); openModal('report-modal');
}
function refreshReport() { $('report-text').textContent = reportData($('report-period').value).text; }
function mailtoUrl(to, p) {
  let body = reportData(p).text;
  if (body.length > 1500) body = `${body.slice(0, body.lastIndexOf('\n', 1500))}\n...\n(Full list: use "Send spreadsheet file" in the app.)`;
  const subject = `Wangamu Dairy Farm report - ${periodName(p)} (${today})`;
  return `mailto:${to}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}
function emailReport() {
  const to = $('report-email').value.trim();
  if (to && !emailOk(to)) { $('report-error').textContent = 'That email address does not look right.'; return; }
  if (to !== settings.email) { settings.email = to; saveSettings(); }
  window.location.href = mailtoUrl(to, $('report-period').value);
}

/* ---------- backup ---------- */
async function exportBackup() {
  const name = `Wangamu-Dairy-backup-${today}.json`;
  try { const shared = await shareFile(name, 'application/json', JSON.stringify({ farm }), 'Wangamu Dairy Farm backup'); toast(shared ? 'Backup ready to send.' : 'Backup file downloaded.'); } catch (e) { if (e.name !== 'AbortError') toast('Could not create the backup.'); }
}
function importBackup(file) {
  const reader = new FileReader();
  reader.onload = () => {
    try { const data = JSON.parse(reader.result); const clean = Core.cleanFarm(data.farm || data); if (!clean) throw new Error(); mergeIn(clean); queueSync(); toast(`Added ${clean.milkings.length} milk records, ${clean.cows.length} cows and ${clean.expenses.length} expenses.`); } catch { toast('That file is not a Wangamu Dairy backup.'); }
  };
  reader.readAsText(file);
}

/* ---------- screens and forms ---------- */
function openModal(which) { const m = $(which); m.hidden = false; m.querySelector('input:not([type=hidden]):not([type=file]),select,textarea')?.focus(); }
function switchView(name) {
  document.querySelectorAll('.view').forEach((v) => v.classList.toggle('active', v.id === `view-${name}`));
  document.querySelectorAll('[data-view]').forEach((b) => b.classList.toggle('active', b.dataset.view === name));
  window.scrollTo({ top: 0 });
}
function startMilking(cowId = '') {
  const cows = live('cows').filter((c) => !c.archived);
  $('milking-cow').innerHTML = '<option value="">Choose a cow</option>' + cows.map((c) => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.name)}</option>`).join('');
  $('milking-form').reset(); $('milking-date').value = today; $('milking-cow').value = cowId;
  $('milking-price-hint').textContent = `${farm.currency} ${fmt(farm.price, 2)} per litre`; $('milking-preview').textContent = money(0, farm.currency);
  $('milking-error').textContent = ''; $('milking-no-cows').hidden = cows.length > 0; $('save-milking').disabled = cows.length === 0; openModal('milking-modal');
}
function startCow(cowId = '') {
  const form = $('cow-form'); form.reset(); $('cow-error').textContent = '';
  const old = farm.cows.find((c) => c.id === cowId && !c.deleted);
  $('cow-delete').hidden = !old;
  if (old) {
    const last = (old.medications || []).slice().sort((a, b) => a.date.localeCompare(b.date)).at(-1);
    $('cow-title').textContent = `Update ${old.name}`; const e = form.elements;
    e.id.value = old.id; e.name.value = old.name; e.breed.value = old.breed || ''; e.birthDate.value = old.birthDate || ''; e.births.value = old.births ?? 0;
    e.serviceDate.value = old.serviceDate || ''; e.serviceMethod.value = old.serviceMethod || ''; e.medicationDate.value = today; e.medication.value = '';
    $('last-medicine').textContent = last ? `Last medicine: ${dateLabel(last.date)} - ${last.note}` : ''; $('last-medicine').hidden = !last;
  } else { $('cow-title').textContent = 'Add a cow'; form.elements.id.value = ''; form.elements.births.value = 0; form.elements.medicationDate.value = today; $('last-medicine').hidden = true; }
  openModal('cow-modal');
}
function startExpense() { $('expense-form').reset(); $('expense-date').value = today; $('expense-error').textContent = ''; openModal('expense-modal'); }
function updateMilkingPreview() {
  const f = new FormData($('milking-form')); const raw = f.get('soldLitres');
  $('milking-preview').textContent = money((raw === '' ? Number(f.get('litres')) || 0 : Number(raw) || 0) * farm.price, farm.currency);
}
function updatePricePreview() { const f = new FormData($('price-form')); $('price-preview').textContent = `${f.get('currency') || farm.currency} ${fmt(Number(f.get('price')) || 0, 2)} / L`; }

document.querySelectorAll('[data-view]').forEach((b) => b.addEventListener('click', () => switchView(b.dataset.view)));
document.querySelectorAll('[data-goto]').forEach((b) => b.addEventListener('click', () => switchView(b.dataset.goto)));
document.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => { b.closest('.modal-backdrop').hidden = true; }));
document.querySelectorAll('.modal-backdrop').forEach((m) => m.addEventListener('click', (e) => { if (e.target === m) m.hidden = true; }));
document.querySelectorAll('[data-open]').forEach((b) => b.addEventListener('click', () => {
  if (b.dataset.open === 'milking-modal') startMilking(); else if (b.dataset.open === 'cow-modal') startCow(); else if (b.dataset.open === 'expense-modal') startExpense(); else openModal(b.dataset.open);
}));
document.querySelectorAll('.period').forEach((b) => b.addEventListener('click', () => {
  period = b.dataset.period; document.querySelectorAll('.period').forEach((x) => x.classList.toggle('active', x.dataset.period === period)); render();
}));
['quick-milk', 'today-add', 'action-milk', 'milk-add'].forEach((n) => $(n).addEventListener('click', () => startMilking()));
['action-cow', 'cow-add'].forEach((n) => $(n).addEventListener('click', () => startCow()));
['action-expense', 'expense-add'].forEach((n) => $(n).addEventListener('click', startExpense));
['price-open', 'price-open-inline'].forEach((n) => $(n).addEventListener('click', () => { const f = $('price-form'); f.elements.price.value = farm.price; f.elements.currency.value = farm.currency; updatePricePreview(); openModal('price-modal'); }));
['report-open', 'report-open-top'].forEach((n) => $(n).addEventListener('click', openReport));
$('milk-filter').addEventListener('change', renderMilk); $('expense-filter').addEventListener('change', renderExpenses); $('chart-mode').addEventListener('change', renderChart);
document.addEventListener('click', (e) => {
  const milk = e.target.closest('[data-milk-cow]'); if (milk) startMilking(milk.dataset.milkCow);
  const edit = e.target.closest('[data-edit-cow]'); if (edit) startCow(edit.dataset.editCow);
  const del = e.target.closest('[data-del]');
  if (del) {
    const rec = farm[del.dataset.del].find((x) => x.id === del.dataset.id);
    if (rec && confirm(del.dataset.del === 'milkings' ? 'Delete this milk record?' : 'Delete this expense?')) { rec.deleted = true; rec.updatedAt = now(); queueSync(); toast('Deleted.'); }
  }
});
$('milking-form').elements.litres.addEventListener('input', updateMilkingPreview); $('milking-form').elements.soldLitres.addEventListener('input', updateMilkingPreview);
$('milking-form').addEventListener('submit', (e) => {
  e.preventDefault(); const f = new FormData(e.currentTarget); const litres = Number(f.get('litres'));
  if (!f.get('cowId') || !(litres > 0)) { $('milking-error').textContent = 'Choose a cow and enter litres greater than zero.'; return; }
  const raw = f.get('soldLitres'); const s = raw === '' ? litres : Number(raw);
  if (!(s >= 0) || s > litres) { $('milking-error').textContent = 'Litres sold must be between zero and litres collected.'; return; }
  farm.milkings.push({ id: id(), cowId: f.get('cowId'), date: f.get('date'), session: f.get('session'), litres, soldLitres: s, updatedAt: now() });
  queueSync(); $('milking-modal').hidden = true; toast('Milk saved.');
});
$('cow-form').addEventListener('submit', (e) => {
  e.preventDefault(); const f = new FormData(e.currentTarget); const cowId = f.get('id') || id(); const old = farm.cows.find((c) => c.id === cowId);
  const meds = (old?.medications || []).slice(); const note = String(f.get('medication') || '').trim(); const medDate = f.get('medicationDate');
  if (note && !medDate) { $('cow-error').textContent = 'Add the date the medicine was given.'; return; }
  if (note) meds.push({ id: id(), date: medDate, note, updatedAt: now() });
  const cow = { id: cowId, name: String(f.get('name')).trim(), breed: String(f.get('breed')).trim(), birthDate: f.get('birthDate'), births: Number(f.get('births')) || 0, serviceDate: f.get('serviceDate'), serviceMethod: f.get('serviceMethod'), medications: meds, updatedAt: now() };
  farm.cows = [cow, ...farm.cows.filter((c) => c.id !== cowId)]; queueSync(); $('cow-modal').hidden = true; toast('Cow saved.');
});
$('cow-delete').addEventListener('click', () => {
  const cow = farm.cows.find((c) => c.id === $('cow-form').elements.id.value); if (!cow) return;
  if (confirm(`Remove ${cow.name} from the list? Her past milk records stay in your totals.`)) { cow.archived = true; cow.updatedAt = now(); queueSync(); $('cow-modal').hidden = true; toast('Cow removed.'); }
});
$('expense-form').addEventListener('submit', (e) => {
  e.preventDefault(); const f = new FormData(e.currentTarget); const amount = Number(f.get('amount'));
  if (!(amount > 0)) { $('expense-error').textContent = 'Enter an amount greater than zero.'; return; }
  farm.expenses.push({ id: id(), category: f.get('category'), description: String(f.get('description')).trim(), amount, date: f.get('date'), updatedAt: now() });
  queueSync(); $('expense-modal').hidden = true; toast('Expense saved.');
});
$('price-form').elements.price.addEventListener('input', updatePricePreview); $('price-form').elements.currency.addEventListener('change', updatePricePreview);
$('price-form').addEventListener('submit', (e) => {
  e.preventDefault(); const f = new FormData(e.currentTarget); farm.price = Math.max(0, Number(f.get('price')) || 0); farm.currency = f.get('currency'); farm.priceUpdatedAt = now(); queueSync(); $('price-modal').hidden = true;
});
$('report-period').addEventListener('change', refreshReport);
$('report-email-btn').addEventListener('click', emailReport);
$('report-file-btn').addEventListener('click', async () => {
  const p = $('report-period').value;
  try { const shared = await shareFile(reportFileName(p, 'csv'), 'text/csv', reportCsv(p), `Wangamu Dairy Farm report - ${periodName(p)}`, reportData(p).text); toast(shared ? 'Choose where to send the file.' : 'Spreadsheet file downloaded.'); } catch (e) { if (e.name !== 'AbortError') $('report-error').textContent = 'Could not share the file.'; }
});
$('report-copy-btn').addEventListener('click', async () => {
  try { await navigator.clipboard.writeText($('report-text').textContent); toast('Report copied. Paste it into WhatsApp or a message.'); } catch { const r = document.createRange(); r.selectNodeContents($('report-text')); const s = getSelection(); s.removeAllRanges(); s.addRange(r); toast('Press and hold to copy the selected text.'); }
});

/* ---------- settings ---------- */
$('settings-open').addEventListener('click', () => {
  $('sync-url').value = settings.url || ''; $('sync-token').value = settings.token || '';
  $('settings-status').textContent = hasSync() ? 'Sync is on.' : 'Saved on this device only. No sync server connected.'; $('share-link-btn').hidden = !hasSync(); openModal('settings-modal');
});
$('connect-sync').addEventListener('click', async () => {
  const url = $('sync-url').value.trim().replace(/\/$/, ''); const token = $('sync-token').value.trim();
  if (!url || !token) { $('settings-status').textContent = 'Enter both the server address and the sync code.'; return; }
  try { const u = new URL(url); if (!/^https?:$/.test(u.protocol)) throw 0; } catch { $('settings-status').textContent = 'Enter a valid server address starting with https://'; return; }
  settings.url = url; settings.token = token; saveSettings(); await syncNow(true);
  if ($('sync-status').classList.contains('synced')) { $('share-link-btn').hidden = false; toast('Connected. Records are now shared.'); }
});
$('disconnect-sync').addEventListener('click', () => { settings.url = ''; settings.token = ''; saveSettings(); setSyncState('', 'Saved on this device'); $('settings-modal').hidden = true; toast('This device now works on its own.'); });
$('share-link-btn').addEventListener('click', async () => {
  // Inside the Android app the page address is the phone itself, so share the details as text instead of a link.
  const native = Boolean(window.Capacitor?.isNativePlatform?.());
  const text = native ? `Wangamu Dairy Farm sync. In the app open the gear, then enter:\nSync address: ${settings.url}\nSync code: ${settings.token}` : 'Open this link on the new phone or laptop to connect it to the farm records:';
  const link = native ? '' : joinLink();
  const copy = async () => { try { await navigator.clipboard.writeText(native ? text : link); toast('Copied. Paste it in a message to the other device.'); } catch { prompt('Copy this:', native ? text : link); } };
  try {
    if (native && plugin('Share')) await plugin('Share').share({ title: 'Wangamu Dairy Farm', text });
    else if (navigator.share) await navigator.share({ title: 'Wangamu Dairy Farm', text, ...(link ? { url: link } : {}) });
    else await copy();
  } catch (e) { if (e.name !== 'AbortError' && e.message !== 'Share canceled') await copy(); }
});
$('backup-export').addEventListener('click', exportBackup);
$('backup-import').addEventListener('change', (e) => { const f = e.target.files[0]; if (f) importBackup(f); e.target.value = ''; });
let installEvent;
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installEvent = e; $('install-app').hidden = false; });
window.addEventListener('appinstalled', () => { $('install-app').hidden = true; toast('App installed.'); });
$('install-app').addEventListener('click', async () => { if (!installEvent) return; installEvent.prompt(); await installEvent.userChoice; installEvent = null; $('install-app').hidden = true; });
$('install-help').hidden = !/iphone|ipad|ipod/i.test(navigator.userAgent) || window.matchMedia('(display-mode: standalone)').matches;

/* ---------- start ---------- */
function refreshToday() { const t = localDate(); if (t !== today) { today = t; render(); } }
handleJoinHash(); window.addEventListener('hashchange', handleJoinHash);
setSyncState('', 'Saved on this device');
if (hasSync()) { setSyncState('syncing', 'Connecting to farm records'); syncNow(); }
window.addEventListener('focus', () => { refreshToday(); syncNow(); });
window.addEventListener('online', () => syncNow());
setInterval(() => { refreshToday(); syncNow(); }, 60000);
render();
if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) window.addEventListener('load', () => navigator.serviceWorker.register('./sw.js').catch(() => {}));
