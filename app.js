'use strict';

(function () {
  const STORE_KEY = 'waterline-v1';
  const MAX_IMPORT_BYTES = 5 * 1024 * 1024;
  const BACKUP_NUDGE_DAYS = 30;
  const LEDGERS = ['everyday', 'home', 'vacation'];
  const LEDGER_NAMES = { everyday: 'Diario', home: 'Hogar', vacation: 'Vacaciones' };
  // A trip ledger has one budget for the whole trip instead of one per month: the trip crosses months.
  const isTrip = (ledger) => ledger === 'vacation';
  const PALETTE = ['#2E7D5B', '#2F6FB0', '#8A6D1F', '#7A4FA0', '#B0456B', '#B5651D', '#3D7F8C', '#5E6B9E', '#9C5A3C', '#5B6A62'];
  const DEFAULT_CATEGORIES = [
    // Starting budgets add up to $300 a month (250 everyday + 50 home); the owner edits them in settings.
    ['everyday', 'Comida', '#2E7D5B', 100],
    ['everyday', 'Transporte', '#2F6FB0', 30],
    ['everyday', 'Servicios y cuentas', '#8A6D1F', 50],
    ['everyday', 'Salud', '#7A4FA0', 25],
    ['everyday', 'Personal', '#B0456B', 15],
    ['everyday', 'Salidas', '#B5651D', 15],
    ['everyday', 'Educación', '#3D7F8C', 5],
    ['everyday', 'Otros', '#5B6A62', 10],
    ['home', 'Plomería', '#2F6FB0', 10],
    ['home', 'Electricidad', '#8A6D1F', 10],
    ['home', 'Electrodomésticos', '#5E6B9E', 10],
    ['home', 'Pintura y albañilería', '#9C5A3C', 10],
    ['home', 'Jardín y limpieza', '#2E7D5B', 5],
    ['home', 'Otras reparaciones', '#5B6A62', 5],
  ];

  // Trip categories from the vacation plan. Budgets start at 0 on purpose: this code is public, so the
  // owner types the amounts in settings and they stay on the device.
  const VACATION_CATEGORIES = [
    ['vacation', 'Carnes', '#9C5A3C', 0],
    ['vacation', 'Lácteos y huevos', '#2F6FB0', 0],
    ['vacation', 'Despensa', '#8A6D1F', 0],
    ['vacation', 'Vegetales', '#2E7D5B', 0],
    ['vacation', 'Hallacas', '#B5651D', 0],
    ['vacation', 'Postres', '#B0456B', 0],
    ['vacation', 'Frutas', '#7A4FA0', 0],
    ['vacation', 'Panadería', '#5E6B9E', 0],
    ['vacation', 'Bebidas', '#3D7F8C', 0],
  ];
  // Trip costs beyond the food plan, added in version 3. Budgets start at 0 for the same reason.
  const TRIP_EXTRAS = [
    ['vacation', 'Comidas en la calle', '#5B6A62', 0],
    ['vacation', 'Transporte', '#2F6FB0', 0],
    ['vacation', 'Combustible', '#8A6D1F', 0],
    ['vacation', 'Alojamiento', '#7A4FA0', 0],
    ['vacation', 'Paseos', '#2E7D5B', 0],
  ];

  const ID_RE = /^[A-Za-z0-9-]{1,64}$/;
  const LIST_KIND = 'waterline-shopping-list';
  const MAX_ITEMS = 2000;
  const COLOR_RE = /^#[0-9A-Fa-f]{6}$/;

  /* ---------- Formatting and parsing ---------- */

  const usdFmt = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
  const numFmt = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const rateFmt = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 4 });
  const timeFmt = new Intl.DateTimeFormat('es-VE', { hour: 'numeric', minute: '2-digit' });
  const fmtUSD = (n) => usdFmt.format(n);
  const fmtBs = (n) => numFmt.format(n) + ' Bs';
  const fmtAmount = (amount, currency) => (currency === 'USD' ? fmtUSD(amount) : fmtBs(amount));
  const round2 = (n) => Math.round(n * 100) / 100;
  const round3 = (n) => Math.round(n * 1000) / 1000;
  const pad = (n) => String(n).padStart(2, '0');

  function isoFromDate(d) {
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }
  function todayISO() { return isoFromDate(new Date()); }
  function monthOf(iso) { return iso.slice(0, 7); }
  function shiftMonth(month, delta) {
    const [y, m] = month.split('-').map(Number);
    const d = new Date(y, m - 1 + delta, 1);
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
  }
  function monthLabel(month, style = 'long') {
    const [y, m] = month.split('-').map(Number);
    const text = new Date(y, m - 1, 1).toLocaleDateString('es-VE', { month: style, year: 'numeric' });
    return text.charAt(0).toUpperCase() + text.slice(1);
  }
  function monthName(month) {
    const [y, m] = month.split('-').map(Number);
    return new Date(y, m - 1, 1).toLocaleDateString('es-VE', { month: 'long' });
  }
  function dayLabel(iso) {
    if (iso === todayISO()) return 'Hoy';
    const y = new Date();
    y.setDate(y.getDate() - 1);
    if (iso === isoFromDate(y)) return 'Ayer';
    const [Y, M, D] = iso.split('-').map(Number);
    const text = new Date(Y, M - 1, D).toLocaleDateString('es-VE', { weekday: 'short', month: 'short', day: 'numeric' });
    return text.charAt(0).toUpperCase() + text.slice(1);
  }
  function isValidISODate(s) {
    if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
    const [Y, M, D] = s.split('-').map(Number);
    const d = new Date(Y, M - 1, D);
    return Y >= 1900 && Y <= 2200 && d.getFullYear() === Y && d.getMonth() === M - 1 && d.getDate() === D;
  }
  function daysSince(isoTime) {
    const then = new Date(isoTime);
    const a = new Date(then.getFullYear(), then.getMonth(), then.getDate());
    const now = new Date();
    const b = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    return Math.round((b - a) / 86400000);
  }

  /**
   * Accepts "1,048.50", "1.048,50", "20", "20,5", "$ 12". A single separator
   * followed by exactly three digits is read as thousands when asked to.
   */
  function parseNumber(raw, { maxDecimals = 2, threeDigitIsThousands = true } = {}) {
    let s = String(raw == null ? '' : raw).replace(/\s/g, '');
    s = s.replace(/^(\$|usd|bs\.?)/i, '').replace(/(usd|bs\.?)$/i, '');
    if (!/^\d[\d.,]*$/.test(s)) return NaN;
    const hasDot = s.includes('.');
    const hasComma = s.includes(',');
    let normalized;
    if (hasDot && hasComma) {
      const dec = s.lastIndexOf('.') > s.lastIndexOf(',') ? '.' : ',';
      const thou = dec === '.' ? ',' : '.';
      const parts = s.split(dec);
      if (parts.length !== 2) return NaN;
      normalized = parts[0].split(thou).join('') + '.' + parts[1];
    } else if (hasDot || hasComma) {
      const parts = s.split(hasDot ? '.' : ',');
      if (parts.length > 2) {
        if (parts.slice(1).some((p) => p.length !== 3)) return NaN;
        normalized = parts.join('');
      } else if (parts[1].length === 3 && threeDigitIsThousands) {
        normalized = parts.join('');
      } else {
        normalized = parts[0] + '.' + parts[1];
      }
    } else {
      normalized = s;
    }
    if (!/^\d+(\.\d*)?$/.test(normalized)) return NaN;
    if ((normalized.split('.')[1] || '').length > maxDecimals) return NaN;
    return Number(normalized);
  }

  /* ---------- State ---------- */

  function uid() {
    if (window.crypto && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
    const b = crypto.getRandomValues(new Uint8Array(16));
    return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  }

  const seedCategories = (rows) => rows.map(([ledger, name, color, budget]) => ({ id: uid(), ledger, name, color, budget }));

  function defaultState() {
    return {
      version: 3,
      rate: { bsPerUsd: null, updatedAt: null },
      lastExportAt: null,
      categories: seedCategories([...DEFAULT_CATEGORIES, ...VACATION_CATEGORIES, ...TRIP_EXTRAS]),
      expenses: [],
      funds: [],
      items: [],
      pending: [],
    };
  }

  const isNum = (n, min, max) => typeof n === 'number' && Number.isFinite(n) && n >= min && n <= max;
  const cleanText = (s, max) => (typeof s === 'string' ? s.replace(/[\u0000-\u001F\u007F]/g, ' ').trim().slice(0, max) : '');
  const isTime = (s) => typeof s === 'string' && s.length <= 40 && !Number.isNaN(Date.parse(s));

  /** Validates untrusted data (storage or an imported file). Never trusts shape or types. */
  function sanitizeState(raw) {
    if (!raw || typeof raw !== 'object' || ![1, 2, 3].includes(raw.version)) return null;
    const out = { version: 3, rate: { bsPerUsd: null, updatedAt: null }, lastExportAt: null, categories: [], expenses: [], funds: [], items: [], pending: [] };
    let dropped = 0;
    if (raw.rate && typeof raw.rate === 'object') {
      if (isNum(raw.rate.bsPerUsd, 0.0001, 1e9)) out.rate.bsPerUsd = raw.rate.bsPerUsd;
      if (isTime(raw.rate.updatedAt)) out.rate.updatedAt = new Date(raw.rate.updatedAt).toISOString();
    }
    if (isTime(raw.lastExportAt)) out.lastExportAt = new Date(raw.lastExportAt).toISOString();

    const catIds = new Set();
    for (const c of Array.isArray(raw.categories) ? raw.categories.slice(0, 200) : []) {
      const name = c && cleanText(c.name, 40);
      if (!c || !ID_RE.test(c.id) || catIds.has(c.id) || !LEDGERS.includes(c.ledger) || !COLOR_RE.test(c.color) || !isNum(c.budget, 0, 1e9) || !name) {
        dropped++;
        continue;
      }
      catIds.add(c.id);
      out.categories.push({ id: c.id, ledger: c.ledger, name, color: c.color, budget: round2(c.budget) });
    }
    if (!out.categories.length) return null;
    // Version 1 had no vacation ledger: add the trip plan once. After each migration, a deleted category stays deleted.
    if (raw.version === 1 && !out.categories.some((c) => c.ledger === 'vacation')) {
      out.categories.push(...seedCategories(VACATION_CATEGORIES));
    }
    // Before version 3 there were no trip categories beyond food: add the missing ones once.
    if (raw.version < 3) {
      const have = new Set(out.categories.map((c) => `${c.ledger}|${c.name.toLowerCase()}`));
      out.categories.push(...seedCategories(TRIP_EXTRAS.filter(([ledger, name]) => !have.has(`${ledger}|${name.toLowerCase()}`))));
    }

    const ledgerOf = new Map(out.categories.map((c) => [c.id, c.ledger]));
    // Shopping list products are optional: copies saved before the list existed have none.
    const itemIds = new Set();
    for (const i of Array.isArray(raw.items) ? raw.items.slice(0, MAX_ITEMS) : []) {
      const name = i && cleanText(i.name, 60);
      if (!i || !ID_RE.test(i.id) || itemIds.has(i.id) || ledgerOf.get(i.categoryId) !== 'vacation' || !isNum(i.budget, 0, 1e9) || !name) {
        dropped++;
        continue;
      }
      itemIds.add(i.id);
      const item = { id: i.id, categoryId: i.categoryId, name, qty: cleanText(i.qty, 30), budget: round2(i.budget) };
      if (i.done === true) item.done = true; // closed by hand with less than planned
      out.items.push(item);
    }
    const expIds = new Set();
    for (const e of Array.isArray(raw.expenses) ? raw.expenses.slice(0, 100000) : []) {
      const ok = e && ID_RE.test(e.id) && !expIds.has(e.id) && ledgerOf.get(e.categoryId) === e.ledger &&
        isNum(e.amount, 0.01, 1e12) && (e.currency === 'USD' || e.currency === 'VES') && isValidISODate(e.date);
      const rate = e && isNum(e.rate, 0.0001, 1e9) ? e.rate : null;
      if (!ok || (e.currency === 'VES' && rate === null)) {
        dropped++;
        continue;
      }
      expIds.add(e.id);
      const record = {
        id: e.id, ledger: e.ledger, categoryId: e.categoryId, amount: round2(e.amount), currency: e.currency,
        rate, date: e.date, note: cleanText(e.note, 120), provider: cleanText(e.provider, 60),
      };
      // A payment for a list product keeps its link only while the product exists.
      if (itemIds.has(e.itemId)) {
        record.itemId = e.itemId;
        if (isNum(e.qty, 0.001, 1e9)) record.qty = round3(e.qty); // how much of the product this payment bought
      }
      out.expenses.push(record);
    }
    // Funds are optional: backups made before balances existed have none.
    const fundIds = new Set();
    for (const f of Array.isArray(raw.funds) ? raw.funds.slice(0, 20000) : []) {
      const rate = f && isNum(f.rate, 0.0001, 1e9) ? f.rate : null;
      const ok = f && ID_RE.test(f.id) && !fundIds.has(f.id) && isNum(f.amount, 0.01, 1e12) &&
        (f.currency === 'USD' || f.currency === 'VES') && isValidISODate(f.date) && !(f.currency === 'VES' && rate === null);
      if (!ok) {
        dropped++;
        continue;
      }
      fundIds.add(f.id);
      out.funds.push({ id: f.id, amount: round2(f.amount), currency: f.currency, rate, date: f.date, note: cleanText(f.note, 120) });
    }
    // Expenses jotted without a category are optional too: copies made before quick entry have none.
    const pendingIds = new Set();
    for (const q of Array.isArray(raw.pending) ? raw.pending.slice(0, 5000) : []) {
      const rate = q && isNum(q.rate, 0.0001, 1e9) ? q.rate : null;
      const ok = q && ID_RE.test(q.id) && !pendingIds.has(q.id) && isNum(q.amount, 0.01, 1e12) &&
        (q.currency === 'USD' || q.currency === 'VES') && isValidISODate(q.date) && !(q.currency === 'VES' && rate === null);
      if (!ok) {
        dropped++;
        continue;
      }
      pendingIds.add(q.id);
      out.pending.push({
        id: q.id, amount: round2(q.amount), currency: q.currency, rate, date: q.date,
        createdAt: isTime(q.createdAt) ? new Date(q.createdAt).toISOString() : null, note: cleanText(q.note, 120),
      });
    }
    return { state: out, dropped };
  }

  let storageOk = true;
  let state = load();

  function load() {
    let text = null;
    try {
      text = localStorage.getItem(STORE_KEY);
    } catch (err) {
      storageOk = false;
      return defaultState();
    }
    if (!text) return defaultState();
    try {
      const result = sanitizeState(JSON.parse(text));
      if (result) return result.state;
    } catch (err) { /* fall through to recovery */ }
    try { localStorage.setItem(`${STORE_KEY}-unreadable-${Date.now()}`, text); } catch (err) { /* ignore */ }
    queueMicrotask(() => toast('No se pudieron leer los datos guardados. Se guardó una copia y la app empezó de cero.'));
    return defaultState();
  }

  function persist(options = {}) {
    if (!storageOk) return false;
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(state));
      if (!options.fromSync) scheduleSync();
      return true;
    } catch (err) {
      toast('No se pudo guardar. El almacenamiento del navegador está lleno o bloqueado. Exporta una copia de seguridad ahora.');
      return false;
    }
  }

  const usdOf = (e) => (e.currency === 'USD' ? e.amount : e.amount / e.rate);
  const catById = (id) => state.categories.find((c) => c.id === id);
  const catsOf = (ledger) => state.categories.filter((c) => c.ledger === ledger);
  const expensesIn = (month, ledger) => state.expenses.filter((e) => monthOf(e.date) === month && (!ledger || e.ledger === ledger));
  /** Expenses a ledger's budget counts: the whole trip for a trip ledger, otherwise one month. */
  const budgetExpenses = (ledger, month) => (isTrip(ledger) ? state.expenses.filter((e) => e.ledger === ledger) : expensesIn(month, ledger));
  const sumUSD = (list) => list.reduce((t, e) => t + usdOf(e), 0);
  /** Account balance across all time and every ledger: funds added minus everything spent, classified or not. */
  const balanceUSD = () => sumUSD(state.funds) - sumUSD(state.expenses) - sumUSD(state.pending);

  /* ---------- Shopping list ---------- */
  // What was paid is never stored on a product: it is the sum of the expenses linked to it, so editing,
  // deleting or undoing a payment updates the comparison by itself.
  const itemById = (id) => state.items.find((i) => i.id === id);
  const paymentsOf = (itemId) => state.expenses.filter((e) => e.itemId === itemId);

  const qtyFmt = new Intl.NumberFormat('es-VE', { maximumFractionDigits: 3 });
  /** Quantities in the list use a decimal comma ("1,429 kg" is not a thousand). */
  const parseQty = (raw) => parseNumber(raw, { maxDecimals: 3, threeDigitIsThousands: false });
  /** "13,4 kg" -> { n: 13.4, unit: 'kg' }, or null when the plan has no number. */
  function plannedQty(item) {
    const m = /^([\d.,]+)\s*(.*)$/.exec(item.qty || '');
    const n = m ? parseQty(m[1]) : NaN;
    return n > 0 ? { n, unit: m[2] || '' } : null;
  }

  /**
   * One product against its plan. A purchase of part of the quantity is compared with that part of the
   * budget. A payment without a quantity (saved before quantities existed) counts as the whole product.
   */
  function itemProgress(i, payments) {
    const plan = plannedQty(i);
    const paid = payments.reduce((t, e) => t + usdOf(e), 0);
    const started = payments.length > 0;
    let qty = 0;
    let fraction = 0;
    if (started && (!plan || payments.some((e) => !(e.qty > 0)))) {
      qty = plan ? plan.n : 0;
      fraction = 1;
    } else if (started) {
      qty = round3(payments.reduce((t, e) => t + e.qty, 0));
      fraction = qty / plan.n;
    }
    const complete = started && (i.done === true || fraction >= 0.9995);
    return {
      i, plan, payments, paid, started, qty, complete, partial: started && !complete,
      bought: complete, // kept for the totals below
      compare: i.budget * fraction, // what the plan says the bought quantity costs
      remaining: complete ? 0 : i.budget * Math.max(0, 1 - fraction),
    };
  }

  function listStats() {
    const byItem = new Map();
    for (const e of state.expenses) {
      if (!e.itemId) continue;
      if (!byItem.has(e.itemId)) byItem.set(e.itemId, []);
      byItem.get(e.itemId).push(e);
    }
    const rows = state.items.map((i) => itemProgress(i, byItem.get(i.id) || []));
    const started = rows.filter((r) => r.started);
    return {
      rows,
      budget: rows.reduce((t, r) => t + r.i.budget, 0),
      startedCount: started.length,
      completeCount: rows.filter((r) => r.complete).length,
      partialCount: rows.filter((r) => r.partial).length,
      compare: started.reduce((t, r) => t + r.compare, 0),
      paid: started.reduce((t, r) => t + r.paid, 0),
      remaining: rows.reduce((t, r) => t + r.remaining, 0),
    };
  }
  const pctFmt = new Intl.NumberFormat('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  /** "+$6.43" or "−$3.57" (difference = paid − budget). */
  const fmtDiff = (d) => (d > 0.004 ? `+${fmtUSD(d)}` : d < -0.004 ? `−${fmtUSD(-d)}` : fmtUSD(0));
  const fmtPct = (paid, budget) => (budget > 0 ? `${pctFmt.format(Math.abs((paid - budget) / budget) * 100)}%` : '');
  const diffClass = (d) => (d > 0.004 ? 'is-over' : d < -0.004 ? 'is-under' : 'is-even');

  /** Where the market is heading: the variance so far applied to what is still to buy. */
  function projectionText(st) {
    if (!st.startedCount) return 'Todavía no compraste nada de la lista. Cuando registres lo que pagas, aquí verás si vas arriba o abajo del presupuesto.';
    if (!(st.compare > 0)) return `Llevas ${fmtUSD(st.paid)} pagados en productos sin presupuesto.`;
    const ratio = st.paid / st.compare;
    const projected = st.paid + st.remaining * ratio;
    const pct = pctFmt.format(Math.abs(ratio - 1) * 100);
    const where = Math.abs(ratio - 1) < 0.0005 ? 'Vas justo en el presupuesto'
      : `Vas ${pct}% ${ratio > 1 ? 'arriba' : 'abajo'} del presupuesto`;
    const rest = st.completeCount === st.rows.length
      ? `Compraste todo: el mercado costó ${fmtUSD(st.paid)}, frente a ${fmtUSD(st.budget)} presupuestados.`
      : `Si sigue así, el mercado terminaría en ${fmtUSD(projected)}, frente a ${fmtUSD(st.budget)} presupuestados.`;
    return `${where} en lo que compraste (${st.startedCount} de ${st.rows.length} productos). ${rest}`;
  }

  /* ---------- Sync with the owner's server (optional) ---------- */
  // Local saving never waits for the server. With a key on this device, every change is sent to
  // /api/state and merged with the other devices' changes (see sync.js).
  const SYNC_META = `${STORE_KEY}-sync`; // { rev, base }: the last copy this device and the server agreed on
  const SYNC_SECRET = `${STORE_KEY}-key`; // the access key typed on this device
  const SYNC_MESSAGES = {
    off: 'Sin conectar. Tus datos están solo en este dispositivo.',
    syncing: 'Sincronizando…',
    offline: 'Sin conexión. Se sincroniza cuando vuelva la señal.',
    badkey: 'La clave no es correcta. Escríbela de nuevo.',
    locked: 'Demasiados intentos con una clave incorrecta. Espera 15 minutos.',
    error: 'No se pudo sincronizar. Se reintentará más tarde.',
  };
  const sync = { status: 'off', lastAt: null, running: null, again: false, timer: 0, available: null };

  function readSecret() {
    try { return localStorage.getItem(SYNC_SECRET) || ''; } catch (err) { return ''; }
  }
  const syncEnabled = () => /^https?:$/.test(location.protocol) && Boolean(readSecret());
  const normalized = (s) => { const r = sanitizeState(s); return r ? r.state : s; };

  function readSyncMeta() {
    try {
      const meta = JSON.parse(localStorage.getItem(SYNC_META) || 'null');
      if (meta && Number.isInteger(meta.rev) && meta.rev >= 0) {
        const base = meta.base ? sanitizeState(meta.base) : null;
        return { rev: meta.rev, base: base ? base.state : null };
      }
    } catch (err) { /* start over */ }
    return { rev: 0, base: null };
  }
  function writeSyncMeta(rev, base) {
    try { localStorage.setItem(SYNC_META, JSON.stringify({ rev, base })); } catch (err) { /* next sync retries */ }
  }
  function forgetSync() {
    try {
      localStorage.removeItem(SYNC_SECRET);
      localStorage.removeItem(SYNC_META);
    } catch (err) { /* ignore */ }
  }

  function setSync(status) {
    const before = sync.status;
    sync.status = status;
    if (status === 'ok') sync.lastAt = new Date();
    // A wrong key is forgotten at once, so it cannot keep failing and lock the account.
    if (status === 'badkey') { try { localStorage.removeItem(SYNC_SECRET); } catch (err) { /* ignore */ } }
    if (status !== before && (status === 'badkey' || status === 'locked')) toast(SYNC_MESSAGES[status]);
    renderSyncStatus();
  }
  function syncMessage() {
    if (sync.status === 'ok' && sync.lastAt) {
      return `Sincronizado a las ${sync.lastAt.toLocaleTimeString('es-VE', { hour: 'numeric', minute: '2-digit' })}.`;
    }
    return SYNC_MESSAGES[sync.status] || SYNC_MESSAGES.off;
  }
  function renderSyncStatus() {
    const line = document.getElementById('syncStatus');
    if (line) line.textContent = syncMessage();
  }

  async function api(method, body) {
    const headers = { authorization: `Bearer ${readSecret()}` };
    if (body) headers['content-type'] = 'application/json';
    const res = await fetch('/api/state', { method, headers, cache: 'no-store', body: body ? JSON.stringify(body) : undefined });
    let data = null;
    try { data = await res.json(); } catch (err) { /* empty or not JSON */ }
    return { status: res.status, data };
  }

  /** Puts the merged copy on screen, keeping any change the owner made while the network call ran. */
  function adoptMerged(merged, before) {
    const current = normalized(state);
    const next = WaterlineSync.sameState(current, before) ? merged : WaterlineSync.merge3(before, current, merged);
    if (!WaterlineSync.sameState(next, current)) {
      state = next;
      persist({ fromSync: true });
      render();
    }
    if (!WaterlineSync.sameState(next, merged)) sync.again = true;
  }

  async function syncOnce() {
    for (let attempt = 0; attempt < 3; attempt++) {
      const before = normalized(state);
      let got;
      try { got = await api('GET'); } catch (err) { return setSync('offline'); }
      if (got.status === 401) return setSync('badkey');
      if (got.status === 429) return setSync('locked');
      if (got.status !== 200 || !got.data || !Number.isInteger(got.data.rev)) return setSync('error');
      const parsed = got.data.state ? sanitizeState(got.data.state) : null;
      if (got.data.state && !parsed) return setSync('error');
      const remote = parsed ? parsed.state : null;
      const meta = readSyncMeta();
      let merged = before;
      if (remote) merged = meta.base ? WaterlineSync.merge3(meta.base, before, remote) : WaterlineSync.firstSync(before, remote);
      if (remote && WaterlineSync.sameState(merged, remote)) {
        writeSyncMeta(got.data.rev, remote);
        adoptMerged(remote, before);
        return setSync('ok');
      }
      let put;
      try { put = await api('PUT', { rev: got.data.rev, state: merged }); } catch (err) { return setSync('offline'); }
      if (put.status === 409) continue; // another device saved first: merge again on top of it
      if (put.status === 401) return setSync('badkey');
      if (put.status === 429) return setSync('locked');
      if (put.status !== 200 || !put.data || !Number.isInteger(put.data.rev)) return setSync('error');
      writeSyncMeta(put.data.rev, merged);
      adoptMerged(merged, before);
      return setSync('ok');
    }
    return setSync('error');
  }

  function syncNow() {
    if (!syncEnabled()) return Promise.resolve();
    if (sync.running) { sync.again = true; return sync.running; }
    if (sync.status !== 'ok') { sync.status = 'syncing'; renderSyncStatus(); }
    sync.running = (async () => {
      try {
        do { sync.again = false; await syncOnce(); } while (sync.again && sync.status === 'ok');
      } finally {
        sync.running = null;
      }
    })();
    return sync.running;
  }
  /**
   * Is there a server behind this page? On GitHub Pages or any static host there is none (404).
   * HEAD gets 405 from the real handler without counting as a failed key.
   */
  async function probeSync() {
    if (!/^https?:$/.test(location.protocol)) { sync.available = false; return; }
    try {
      const res = await fetch('/api/state', { method: 'HEAD', cache: 'no-store' });
      sync.available = res.status !== 404;
    } catch (err) {
      return; // offline: ask again next time the app opens
    }
    if ($('#settingsDialog').open) renderSettings();
  }

  function scheduleSync() {
    if (!syncEnabled()) return;
    clearTimeout(sync.timer);
    sync.timer = setTimeout(syncNow, 1200);
  }

  async function connectSync(input, errorP) {
    const key = input.value.trim();
    if (key.length < 12) {
      errorP.textContent = 'La clave tiene al menos 12 caracteres.';
      errorP.hidden = false;
      input.focus();
      return;
    }
    try {
      localStorage.setItem(SYNC_SECRET, key);
      localStorage.removeItem(SYNC_META);
    } catch (err) {
      toast('Este navegador no deja guardar la clave.');
      return;
    }
    await syncNow();
    renderSettings();
    if (sync.status === 'ok') toast('Dispositivo conectado');
  }

  /* ---------- DOM helpers (text only, never HTML) ---------- */

  const $ = (sel) => document.querySelector(sel);
  function el(tag, attrs, ...children) {
    const node = document.createElement(tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (v == null || v === false) continue;
        if (k === 'class') node.className = v;
        else if (k === 'text') node.textContent = v;
        else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
        else node.setAttribute(k, v === true ? '' : String(v));
      }
    }
    for (const child of children.flat()) {
      if (child == null || child === false) continue;
      node.append(child instanceof Node ? child : document.createTextNode(String(child)));
    }
    return node;
  }
  function icon(name) {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('aria-hidden', 'true');
    const use = document.createElementNS(ns, 'use');
    use.setAttribute('href', `#i-${name}`);
    svg.append(use);
    return svg;
  }
  function dot(color) {
    const d = el('span', { class: 'dot', 'aria-hidden': 'true' });
    d.style.setProperty('--c', color);
    return d;
  }

  /** A thin strip in the category color at the foot of its gauge; the water itself stays tannin brown. */
  function bandOf(color) {
    const b = el('span', { class: 'g-band', 'aria-hidden': 'true' });
    b.style.setProperty('--c', color);
    return b;
  }

  let toastTimer = 0;
  function toast(message, action) {
    const t = $('#toast');
    // A modal dialog makes everything outside it inert, so the toast lives inside the open one.
    const openDialogs = document.querySelectorAll('dialog[open]');
    const host = openDialogs.length ? openDialogs[openDialogs.length - 1] : document.body;
    if (t.parentNode !== host) host.append(t);
    t.replaceChildren(el('span', { text: message }));
    if (action) {
      t.append(el('button', { type: 'button', text: action.label, onclick: () => { hideToast(); action.run(); } }));
    }
    t.classList.add('is-on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(hideToast, action ? 6000 : 3500);
  }
  function hideToast() { $('#toast').classList.remove('is-on'); }

  /* ---------- View state ---------- */

  const ui = { tab: 'everyday', month: monthOf(todayISO()), filterCat: null, search: '' };
  const lastLevels = new Map();

  const gaugeScroll = new Map(); // where each ledger's row of gauges was scrolled to

  function render() {
    renderHeader();
    renderTabs();
    const panel = $('#panel');
    // The panel is rebuilt on every change: keep the gauge row's position and the focused gauge.
    const oldRow = panel.querySelector('.gauges');
    if (oldRow) gaugeScroll.set(oldRow.dataset.row, oldRow.scrollLeft);
    const focusedCat = document.activeElement && document.activeElement.closest && document.activeElement.closest('.gauge')
      ? document.activeElement.dataset.cat : null;
    panel.setAttribute('aria-labelledby', `tab-${ui.tab}`);
    panel.replaceChildren(ui.tab === 'history' ? historyView() : ledgerView(ui.tab));
    const row = panel.querySelector('.gauges');
    if (row && gaugeScroll.has(ui.tab)) row.scrollLeft = gaugeScroll.get(ui.tab);
    if (focusedCat) {
      const again = panel.querySelector(`.gauge[data-cat="${focusedCat}"]`);
      if (again) again.focus({ preventScroll: true });
    }
    if ($('#balanceDialog').open) renderBalance(); // a fund edited from the balance sheet shows there at once
  }

  function renderHeader() {
    $('#monthLabel').textContent = monthLabel(ui.month);
    const figure = $('#figure');
    if (ui.tab === 'history') {
      const totals = LEDGERS.map((l) => [l, sumUSD(expensesIn(ui.month, l))]);
      $('#figureLabel').textContent = 'Gastado este mes';
      figure.textContent = fmtUSD(totals.reduce((t, [, v]) => t + v, 0));
      figure.classList.remove('is-over');
      $('#figureSub').textContent = totals.map(([l, v]) => `${LEDGER_NAMES[l]} ${fmtUSD(v)}`).join(' · ');
    } else {
      const trip = isTrip(ui.tab);
      const budget = catsOf(ui.tab).reduce((t, c) => t + c.budget, 0);
      const spent = sumUSD(budgetExpenses(ui.tab, ui.month));
      const left = budget - spent;
      $('#figureLabel').textContent = trip
        ? (left >= 0 ? 'Queda para el viaje' : 'Excedido en el viaje')
        : (left >= 0 ? 'Queda este mes' : 'Excedido este mes');
      figure.textContent = fmtUSD(Math.abs(left));
      figure.classList.toggle('is-over', left < 0);
      const overNames = gaugeStats(ui.tab, ui.month).filter((g) => g.over).map((g) => g.c.name);
      const sub = $('#figureSub');
      sub.replaceChildren(`${fmtUSD(spent)} gastado de ${fmtUSD(budget)}`);
      if (overNames.length) {
        sub.append(' · ', el('b', { class: 'over-note', text: `${overNames.length} excedida${overNames.length === 1 ? '' : 's'}: ${overNames.join(', ')}` }));
      } else {
        sub.append(` · ${LEDGER_NAMES[ui.tab]}`);
      }
    }

    const balance = balanceUSD();
    const overdrawn = balance < -0.004;
    $('#balanceValue').textContent = overdrawn ? `−${fmtUSD(-balance)}` : fmtUSD(balance);
    $('#balance').classList.toggle('is-over', overdrawn);
    $('#balanceNote').textContent = !state.funds.length ? 'Agrega tus fondos iniciales' : overdrawn ? 'En negativo' : 'Disponible';

    const waiting = state.pending.length;
    const pendingChip = $('#pendingChip');
    pendingChip.hidden = !waiting;
    pendingChip.replaceChildren();
    if (waiting) {
      pendingChip.append(icon('inbox'), el('b', { text: `${waiting} ${waiting === 1 ? 'gasto' : 'gastos'} por clasificar` }),
        ` · ${fmtUSD(sumUSD(state.pending))} · Clasificar`);
    }

    const chip = $('#rateChip');
    const r = state.rate;
    chip.replaceChildren();
    chip.classList.remove('is-stale');
    if (!r.bsPerUsd) {
      chip.classList.add('is-stale');
      chip.append(icon('alert'), 'Define la tasa de cambio');
    } else {
      const age = r.updatedAt ? daysSince(r.updatedAt) : Infinity;
      const ageText = age <= 0 ? 'actualizada hoy' : age === 1 ? 'de hace 1 día · actualizar' : `de hace ${age} días · actualizar`;
      if (age > 0) {
        chip.classList.add('is-stale');
        chip.append(icon('alert'));
      }
      chip.append('1 USD = ', el('b', { text: `${rateFmt.format(r.bsPerUsd)} Bs` }), ` · ${ageText}`);
    }
    chip.setAttribute('aria-label', `${chip.textContent}. Cambiar la tasa de cambio`);

    const needsBackup = state.expenses.length >= 10 &&
      (!state.lastExportAt || daysSince(state.lastExportAt) >= BACKUP_NUDGE_DAYS);
    $('#backupBadge').hidden = !needsBackup;
    $('#openSettings').setAttribute('aria-label', needsBackup ? 'Ajustes, presupuestos y copia de seguridad (se recomienda hacer una copia)' : 'Ajustes, presupuestos y copia de seguridad');
  }

  function renderTabs() {
    document.querySelectorAll('.tab').forEach((t) => {
      const on = t.dataset.tab === ui.tab;
      t.setAttribute('aria-selected', String(on));
      t.tabIndex = on ? 0 : -1;
    });
  }

  /** Per-category budget state for one ledger (one month, or the whole trip). Over-budget categories come first. */
  function gaugeStats(ledger, month) {
    const spentBy = new Map();
    for (const e of budgetExpenses(ledger, month)) spentBy.set(e.categoryId, (spentBy.get(e.categoryId) || 0) + usdOf(e));
    const stats = catsOf(ledger).map((c, order) => {
      const left = c.budget - (spentBy.get(c.id) || 0);
      return { c, left, over: left < -0.004, order };
    });
    return stats.sort((a, b) => (a.over === b.over ? (a.over ? a.left - b.left : a.order - b.order) : a.over ? -1 : 1));
  }

  function ledgerView(ledger) {
    const frag = document.createDocumentFragment();
    const cats = catsOf(ledger);
    const trip = isTrip(ledger);
    const monthExp = budgetExpenses(ledger, ui.month);

    if (ui.filterCat && !cats.some((c) => c.id === ui.filterCat)) ui.filterCat = null;

    const gauges = el('div', { class: 'gauges', 'data-row': ledger, role: 'group', 'aria-label': `Presupuestos de ${LEDGER_NAMES[ledger]}. Elige uno para filtrar la lista.` });
    const pending = [];
    for (const { c, left, over } of gaugeStats(ledger, ui.month)) {
      const level = c.budget > 0 ? Math.min(1, Math.max(0, left / c.budget)) : 0;
      const water = el('div', { class: 'water' });
      const staff = el('div', { class: 'staff', 'aria-hidden': 'true' }, water);
      const valueText = over ? `${fmtUSD(-left)} excedido` : `${fmtUSD(left)} disponible`;
      const btn = el('button', {
        type: 'button',
        class: 'gauge' + (over ? ' is-over' : '') + (c.budget === 0 ? ' is-unset' : '') + (level === 0 ? ' is-empty' : ''),
        'aria-pressed': String(ui.filterCat === c.id),
        'data-cat': c.id,
        'aria-label': `${c.name}: ${valueText}${c.budget > 0 ? ` de ${fmtUSD(c.budget)}` : ', sin presupuesto'}`,
        onclick: () => { ui.filterCat = ui.filterCat === c.id ? null : c.id; render(); },
      },
      staff,
      bandOf(c.color),
      el('span', { class: 'g-name' }, dot(c.color), c.name),
      el('span', { class: 'g-val', text: over ? `−${fmtUSD(-left)}` : fmtUSD(left) }),
      el('span', { class: 'g-of', text: c.budget > 0 ? `de ${fmtUSD(c.budget)}` : 'Sin presupuesto' }));
      gauges.append(btn);

      const key = `${ledger}:${c.id}`;
      const from = lastLevels.has(key) ? lastLevels.get(key) : level;
      water.style.height = `${from * 100}%`;
      if (from !== level) pending.push(() => { water.style.height = `${level * 100}%`; });
      lastLevels.set(key, level);
    }
    if (pending.length) requestAnimationFrame(() => requestAnimationFrame(() => pending.forEach((f) => f())));
    frag.append(gauges);
    frag.append(el('div', { class: 'report-row' },
      el('button', { type: 'button', class: 'btn btn-secondary', id: 'shareReport', onclick: () => openReport(ledger) }, icon('share'), 'Compartir informe')));
    if (trip) frag.append(listCard());

    const filtered = ui.filterCat ? monthExp.filter((e) => e.categoryId === ui.filterCat) : monthExp;
    const head = el('div', { class: 'section-head' },
      el('h2', { text: ui.filterCat ? `${catById(ui.filterCat).name} ${trip ? 'en el viaje' : 'este mes'}` : (trip ? 'Gastos del viaje' : 'Este mes') }));
    if (ui.filterCat) {
      head.append(el('button', { type: 'button', class: 'link-btn', text: 'Ver todo', onclick: () => { ui.filterCat = null; render(); } }));
    }
    frag.append(head, entryList(filtered, false, ledger));
    return frag;
  }

  /** The shopping list at a glance: budget, paid, difference and where the total is heading. */
  function listCard() {
    if (!state.items.length) {
      return el('section', { class: 'list-card is-empty', 'aria-labelledby': 'listCardTitle' },
        el('h2', { id: 'listCardTitle', text: 'Lista de compras' }),
        el('p', { text: 'Carga tu lista para anotar lo que pagas por cada producto y compararlo con el presupuesto.' }),
        el('button', { type: 'button', class: 'btn btn-secondary', text: 'Cargar la lista', onclick: () => openSettings('setList') }));
    }
    const st = listStats();
    const diff = st.paid - st.compare;
    const figure = (label, value, cls) => el('div', { class: 'lc-fig' }, el('span', { class: 'lc-label', text: label }), el('span', { class: `lc-value ${cls || ''}`, text: value }));
    return el('section', { class: 'list-card', 'aria-labelledby': 'listCardTitle' },
      el('div', { class: 'lc-head' },
        el('h2', { id: 'listCardTitle', text: 'Lista de compras' }),
        el('span', { class: 'lc-count', text: `${st.completeCount} de ${st.rows.length} comprados${st.partialCount ? ` · ${st.partialCount} en partes` : ''}` })),
      el('div', { class: 'lc-figs' },
        figure('Presupuesto', fmtUSD(st.budget)),
        figure('Pagado', fmtUSD(st.paid)),
        figure('Diferencia', st.startedCount ? fmtDiff(diff) : '—', st.startedCount ? diffClass(diff) : '')),
      el('p', { class: 'lc-proj', id: 'listProjection', text: projectionText(st) }),
      el('button', { type: 'button', class: 'btn btn-primary btn-block', id: 'listOpen', text: 'Ver lista de compras', onclick: () => { listView.itemId = null; openList(); } }));
  }

  /** Which product the list sheet shows in detail, if any. */
  const listView = { itemId: null };

  function openList() {
    renderList();
    const d = $('#listDialog');
    if (!d.open) d.showModal();
  }

  /** Lower case without accents, so "lacteos" finds "Lácteos". */
  const fold = (text) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

  function renderList() {
    const pick = $('#listPick');
    pick.hidden = !classifying;
    pick.textContent = classifying
      ? `Elige el producto para «${classifying.note || 'Sin nota'}» · ${fmtAmount(classifying.amount, classifying.currency)}`
      : '';
    const st = listStats();
    const body = $('#listBody');
    const detail = listView.itemId && st.rows.find((r) => r.i.id === listView.itemId);
    $('#listSearch').closest('.search').hidden = Boolean(detail);
    if (detail) { body.replaceChildren(itemDetail(detail)); body.scrollTop = 0; return; }
    listView.itemId = null;
    const scroll = body.scrollTop;
    const query = fold($('#listSearch').value.trim());
    const terms = query.split(/\s+/).filter(Boolean);
    // Every typed word must start a word of the product or its category: "pollo" finds chicken, not "Repollo".
    const matches = (r) => {
      if (!terms.length) return true;
      const c = catById(r.i.categoryId);
      const words = fold(`${r.i.name} ${c ? c.name : ''}`).split(/[^a-z0-9]+/);
      return terms.every((t) => words.some((w) => w.startsWith(t)));
    };
    const shown = st.rows.filter(matches);
    const parts = query ? [] : [el('p', { class: 'lc-proj', text: projectionText(st) })];
    if (query && !shown.length) {
      parts.push(el('div', { class: 'empty' }, el('strong', { text: 'Ningún producto coincide.' }), 'Prueba con otra palabra, por ejemplo una parte del nombre.'));
    }
    const groups = new Map();
    for (const r of shown) {
      if (!groups.has(r.i.categoryId)) groups.set(r.i.categoryId, []);
      groups.get(r.i.categoryId).push(r);
    }
    for (const [catId, rows] of groups) {
      const c = catById(catId);
      const bought = rows.filter((r) => r.started);
      const budget = rows.reduce((t, r) => t + r.i.budget, 0);
      const paid = bought.reduce((t, r) => t + r.paid, 0);
      const diff = paid - bought.reduce((t, r) => t + r.compare, 0);
      parts.push(el('div', { class: 'list-cat' },
        el('h3', null, dot(c ? c.color : '#5B6A62'), c ? c.name : 'Sin categoría'),
        el('span', { class: 'list-cat-sum' }, `${fmtUSD(paid)} de ${fmtUSD(budget)}`,
          bought.length ? el('span', { class: `i-diff ${diffClass(diff)}`, text: fmtDiff(diff) }) : null)));
      const wrap = el('div', { class: 'items' });
      for (const r of rows) {
        const d = r.paid - r.compare;
        const pct = fmtPct(r.paid, r.compare);
        const progress = r.plan ? `${qtyFmt.format(r.qty)} de ${qtyFmt.format(r.plan.n)} ${r.plan.unit}`.trim() : r.i.qty;
        const right = r.started
          ? el('span', { class: 'i-amt' }, el('span', { class: 'i-paid', text: fmtUSD(r.paid) }),
            el('span', { class: `i-diff ${diffClass(d)}`, text: pct ? `${fmtDiff(d)} · ${pct}` : fmtDiff(d) }))
          : el('span', { class: 'i-amt' }, el('span', { class: 'i-budget', text: fmtUSD(r.i.budget) }), el('span', { class: 'i-state', text: 'Pendiente' }));
        wrap.append(el('button', {
          type: 'button', class: `item-row${r.complete ? ' is-bought' : r.partial ? ' is-partial' : ''}${r.started ? ` ${diffClass(d)}` : ''}`, 'data-item': r.i.id,
          'aria-label': r.started
            ? `${r.i.name}: ${r.partial ? `comprado ${progress}, ` : ''}pagado ${fmtUSD(r.paid)}, diferencia ${fmtDiff(d)}. Ver sus compras`
            : `${r.i.name}, ${r.i.qty}: presupuesto ${fmtUSD(r.i.budget)}. Anotar lo pagado`,
          onclick: () => buyItem(r),
        },
        el('span', { class: 'i-check', 'aria-hidden': 'true' }, r.complete ? icon('check') : null),
        el('span', { class: 'i-main' }, el('span', { class: 'i-name', text: r.i.name }),
          el('span', { class: 'i-qty', text: r.partial ? `${progress} comprados` : r.started ? `${r.i.qty} · presupuesto ${fmtUSD(r.i.budget)}` : r.i.qty })),
        right));
      }
      parts.push(wrap);
    }
    if (!query) parts.push(el('button', { type: 'button', class: 'btn btn-secondary btn-block', text: 'Exportar la lista con lo pagado (CSV)', onclick: exportListCSV }));
    body.replaceChildren(...parts);
    body.scrollTop = scroll;
  }

  /** A product not bought yet opens a new payment for the whole quantity; one with purchases shows them. */
  function buyItem(r) {
    if (r.started) {
      listView.itemId = r.i.id;
      renderList();
      return;
    }
    listView.itemId = null;
    $('#listDialog').close();
    openExpense(null, r.i, true);
  }

  function itemDetail(r) {
    const { i, plan } = r;
    const unitPrice = (usd, n) => (plan && n > 0 ? `${fmtUSD(usd / n)} por ${plan.unit || 'unidad'}` : '');
    const d = r.paid - r.compare;
    const status = r.complete ? (i.done ? 'Completo (cerrado a mano)' : 'Completo') : 'En partes';
    const lines = [
      el('p', { text: `Plan: ${i.qty} por ${fmtUSD(i.budget)}${plan ? ` (${unitPrice(i.budget, plan.n)})` : ''}.` }),
      plan ? el('p', null, el('b', { text: `Comprado: ${qtyFmt.format(r.qty)} de ${qtyFmt.format(plan.n)} ${plan.unit}`.trim() }), ` · ${status}`) : el('p', { text: status }),
      el('p', null, `Según el plan, eso cuesta ${fmtUSD(r.compare)}. Pagaste ${fmtUSD(r.paid)}: `,
        el('b', { class: `i-diff-inline ${diffClass(d)}`, text: `${fmtDiff(d)}${r.compare > 0 ? ` (${fmtPct(r.paid, r.compare)})` : ''}` }), '.'),
      plan && r.qty > 0 ? el('p', { text: `Precio real: ${unitPrice(r.paid, r.qty)}.` }) : null,
    ];
    const pays = el('div', { class: 'pays' });
    for (const e of [...r.payments].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))) {
      pays.append(el('button', {
        type: 'button', class: 'pay-row', onclick: () => { $('#listDialog').close(); openExpense(e, null, true); },
        'aria-label': `Compra del ${dayLabel(e.date)}, ${e.qty ? `${qtyFmt.format(e.qty)} ${plan ? plan.unit : ''}, ` : ''}${fmtAmount(e.amount, e.currency)}. Editar`,
      },
      el('span', { class: 'e-main' }, el('span', { class: 'e-title', text: e.qty && plan ? `${qtyFmt.format(e.qty)} ${plan.unit}` : 'Compra' }), el('span', { class: 'e-meta', text: dayLabel(e.date) })),
      el('span', { class: 'e-amt' }, el('span', { class: 'e-primary', text: fmtAmount(e.amount, e.currency) }))));
    }
    const doneBtn = r.started && !r.complete
      ? el('button', { type: 'button', class: 'btn btn-secondary btn-block', id: 'markDone', text: 'Dar por completo', onclick: () => setDone(i, true) })
      : i.done ? el('button', { type: 'button', class: 'btn btn-secondary btn-block', id: 'markDone', text: 'Volver a abrir (faltó comprar)', onclick: () => setDone(i, false) }) : null;
    return el('div', { id: 'itemDetail', class: 'item-detail' },
      el('button', { type: 'button', class: 'link-btn', id: 'backToList', text: '← Volver a la lista', onclick: () => { listView.itemId = null; renderList(); } }),
      el('h3', { text: i.name }),
      ...lines,
      el('h4', { text: 'Compras' }),
      pays,
      el('button', {
        type: 'button', class: `btn ${r.complete ? 'btn-secondary' : 'btn-primary'} btn-block`, id: 'addPurchase', text: 'Agregar otra compra',
        onclick: () => { $('#listDialog').close(); openExpense(null, i, true); },
      }),
      doneBtn);
  }

  function setDone(item, done) {
    const target = itemById(item.id);
    if (!target) return;
    if (done) target.done = true;
    else delete target.done;
    persist();
    renderList();
    render();
  }

  function entryList(list, showLedger, ledger) {
    const wrap = el('div', { class: 'entries' });
    if (!list.length) {
      const where = ui.search ? 'Ningún gasto coincide con esa búsqueda.'
        : isTrip(ledger) ? 'Aún no hay gastos del viaje.' : `Aún no hay gastos en ${monthName(ui.month)}.`;
      const what = ledger === 'home' ? 'una reparación o un mantenimiento' : isTrip(ledger) ? 'la primera compra del viaje' : 'el primero';
      wrap.append(el('div', { class: 'empty' },
        el('strong', { text: where }),
        ui.search ? 'Prueba otra palabra o borra la búsqueda.' : `Toca “Agregar gasto” para registrar ${what}.`));
      return wrap;
    }
    const sorted = [...list].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
    let currentDay = null;
    let dayTotal = null;
    for (const e of sorted) {
      if (e.date !== currentDay) {
        currentDay = e.date;
        const dayList = sorted.filter((x) => x.date === currentDay);
        dayTotal = el('span', { text: fmtUSD(sumUSD(dayList)) });
        wrap.append(el('div', { class: 'day' }, el('span', { text: dayLabel(currentDay) }), dayTotal));
      }
      const c = catById(e.categoryId);
      // When the title already falls back to the category, the meta line does not repeat it.
      const meta = [e.note && c ? c.name : null, e.provider, showLedger || !e.note ? LEDGER_NAMES[e.ledger] : null].filter(Boolean).join(' · ');
      const secondary = e.currency === 'VES' ? `≈ ${fmtUSD(usdOf(e))}` : e.rate ? `≈ ${fmtBs(e.amount * e.rate)}` : '';
      wrap.append(el('button', {
        type: 'button', class: 'entry', onclick: () => openExpense(e),
        'aria-label': `${e.note || (c ? c.name : 'Gasto')}, ${fmtAmount(e.amount, e.currency)}, ${meta}. Editar`,
      },
      dot(c ? c.color : '#5B6A62'),
      el('span', { class: 'e-main' }, el('span', { class: 'e-title', text: e.note || (c ? c.name : 'Gasto') }), el('span', { class: 'e-meta', text: meta })),
      el('span', { class: 'e-amt' }, el('span', { class: 'e-primary', text: fmtAmount(e.amount, e.currency) }), secondary && el('span', { class: 'e-secondary', text: secondary }))));
    }
    return wrap;
  }

  function historyView() {
    const frag = document.createDocumentFragment();
    const input = el('input', {
      class: 'input', type: 'search', id: 'searchInput', placeholder: 'Buscar notas, proveedores, categorías',
      'aria-label': 'Buscar en este mes', autocomplete: 'off', value: ui.search,
    });
    input.addEventListener('input', () => {
      ui.search = input.value;
      const list = frag.ownerDocument.querySelector('#historyList');
      list.replaceChildren(entryList(filterSearch(expensesIn(ui.month)), true));
    });
    frag.append(el('div', { class: 'search' }, icon('search'), input));

    const table = el('table', null,
      el('thead', null, el('tr', null, ['Mes', ...LEDGERS.map((l) => LEDGER_NAMES[l]), 'Total'].map((h) => el('th', { scope: 'col', text: h })))));
    const tbody = el('tbody');
    for (let i = 5; i >= 0; i--) {
      const m = shiftMonth(ui.month, -i);
      const lists = LEDGERS.map((l) => expensesIn(m, l));
      // A month with no records shows a dash, so it never reads as recorded zero spending.
      const cell = (list) => (list.length ? el('td', { text: fmtUSD(sumUSD(list)) }) : el('td', { class: 'is-none', text: '—', 'aria-label': 'Sin registros' }));
      tbody.append(el('tr', { class: i === 0 ? 'is-current' : null },
        el('th', { scope: 'row', text: monthLabel(m, 'short').replace('.', '').replace(' de ', ' ') }), lists.map(cell), cell(lists.flat())));
    }
    table.append(tbody);
    frag.append(el('div', { class: 'section-head' }, el('h2', { text: 'Últimos seis meses (USD)' })), el('div', { class: 'table-wrap' }, table));
    const monthFunds = state.funds.filter((f) => monthOf(f.date) === ui.month).sort((a, b) => (a.date < b.date ? 1 : -1));
    frag.append(el('div', { class: 'section-head' }, el('h2', { text: 'Fondos agregados este mes' }),
      el('span', { class: 'section-total', text: fmtUSD(sumUSD(monthFunds)) })));
    const fundsWrap = el('div', { class: 'entries' });
    if (!monthFunds.length) {
      fundsWrap.append(el('div', { class: 'empty' }, el('strong', { text: 'No se agregaron fondos este mes.' }), 'Usa “Agregar fondos” arriba para registrar el dinero que entra.'));
    }
    for (const f of monthFunds) fundsWrap.append(fundEntry(f));
    frag.append(fundsWrap);
    frag.append(el('div', { class: 'section-head' }, el('h2', { text: 'Todos los gastos del mes' })));
    frag.append(el('div', { id: 'historyList' }, entryList(filterSearch(expensesIn(ui.month)), true)));
    return frag;
  }

  /** One fund as a row that opens it to edit; history and the balance sheet both use it. */
  function fundEntry(f, withYear) {
    const secondary = f.currency === 'VES' ? `≈ ${fmtUSD(usdOf(f))}` : f.rate ? `≈ ${fmtBs(f.amount * f.rate)}` : '';
    const when = withYear ? `${dayLabel(f.date)} ${f.date.slice(0, 4)}` : dayLabel(f.date);
    return el('button', {
      type: 'button', class: 'entry entry-fund', onclick: () => openFunds(f),
      'aria-label': `${f.note || 'Fondos'}, más ${fmtAmount(f.amount, f.currency)}, ${when}. Editar`,
    },
    el('span', { class: 'fund-mark', 'aria-hidden': 'true' }, icon('plus')),
    el('span', { class: 'e-main' }, el('span', { class: 'e-title', text: f.note || 'Fondos agregados' }), el('span', { class: 'e-meta', text: when })),
    el('span', { class: 'e-amt' }, el('span', { class: 'e-primary', text: `+${fmtAmount(f.amount, f.currency)}` }), secondary && el('span', { class: 'e-secondary', text: secondary })));
  }

  /* ---------- Balance sheet ---------- */

  function openBalance() {
    renderBalance();
    const d = $('#balanceDialog');
    if (!d.open) d.showModal();
  }

  /** How the balance adds up, and every fund ever added. */
  function renderBalance() {
    const added = sumUSD(state.funds);
    const spent = sumUSD(state.expenses);
    const waiting = sumUSD(state.pending);
    const balance = added - spent - waiting;
    const line = (label, value, cls) => el('div', { class: `bal-line ${cls || ''}` }, el('span', { text: label }), el('span', { class: 'bal-val', text: value }));
    const sum = el('div', { class: 'bal-sum' },
      line('Fondos agregados', `+${fmtUSD(added)}`),
      line('Gastos clasificados', `−${fmtUSD(spent)}`),
      state.pending.length ? line('Por clasificar', `−${fmtUSD(waiting)}`) : null,
      line('Saldo', balance < -0.004 ? `−${fmtUSD(-balance)}` : fmtUSD(balance), `is-total${balance < -0.004 ? ' is-over' : ''}`));
    const funds = [...state.funds].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
    const list = el('div', { class: 'entries bal-funds' });
    if (!funds.length) list.append(el('div', { class: 'empty' }, el('strong', { text: 'Todavía no agregaste fondos.' }), 'Registra aquí el dinero con el que cuentas para que el saldo sea real.'));
    for (const f of funds) list.append(fundEntry(f, true));
    $('#balanceBody').replaceChildren(
      el('p', { class: 'hint bal-intro', text: 'Todo en USD; los montos en Bs se convierten con la tasa que tenían ese día.' }),
      sum,
      el('div', { class: 'section-head' }, el('h2', { text: `Fondos agregados (${funds.length})` }), el('span', { class: 'section-total', text: fmtUSD(added) })),
      list,
      el('button', { type: 'button', class: 'btn btn-secondary btn-block', id: 'balanceAddFunds', onclick: () => openFunds(null) }, icon('plus'), 'Agregar fondos'));
  }

  function filterSearch(list) {
    const q = ui.search.trim().toLowerCase();
    if (!q) return list;
    return list.filter((e) => {
      const c = catById(e.categoryId);
      return [e.note, e.provider, c && c.name, LEDGER_NAMES[e.ledger]].some((s) => s && s.toLowerCase().includes(q));
    });
  }

  /* ---------- Report image ---------- */
  // Pictures of one section to send by WhatsApp or keep: drawn on the device, read-only, never uploaded.
  // Each picture is one phone screen (9:16) with text at the app's own sizes, so nothing needs zooming.

  const REPORT_W = 400;       // logical width, about a phone's width in CSS pixels
  const REPORT_H = 711;       // 9:16
  const REPORT_SCALE = 2.7;   // 1080 x 1920 pixels
  const REPORT_P = 20;
  const REPORT_FOOT = 34;     // footer on every page
  const REPORT_CONT = 40;     // header strip on the pages after the first
  const REPORT_MAX_ROWS = 80;
  const RC = { shell: '#1F4B3A', shellInk: '#F2F4F1', shellInk2: '#C3D8CC', gold: '#F5CD6B', ink: '#17211C', ink2: '#4A5A52', line: '#E4E9E5', paper: '#FFFFFF', ground: '#F2F4F1', red: '#A32615', green: '#1F4B3A', water: '#7A4E24' };
  const font = (size, weight = 400) => `${weight} ${size}px system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif`;

  /** Splits text into lines that fit a width. */
  function wrapText(ctx, text, width) {
    const lines = [];
    let line = '';
    for (const word of String(text).split(/\s+/)) {
      const next = line ? `${line} ${word}` : word;
      if (ctx.measureText(next).width > width && line) { lines.push(line); line = word; } else line = next;
    }
    if (line) lines.push(line);
    return lines;
  }
  /** Cuts text with an ellipsis so it fits a width. */
  function fitText(ctx, text, width) {
    if (ctx.measureText(text).width <= width) return text;
    let t = text;
    while (t.length > 1 && ctx.measureText(`${t}…`).width > width) t = t.slice(0, -1);
    return `${t}…`;
  }

  function reportModel(ledger) {
    const trip = isTrip(ledger);
    const expenses = [...budgetExpenses(ledger, ui.month)].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    const spentBy = new Map();
    for (const e of expenses) spentBy.set(e.categoryId, (spentBy.get(e.categoryId) || 0) + usdOf(e));
    const cats = catsOf(ledger).map((c) => ({ c, spent: spentBy.get(c.id) || 0 })).filter((r) => r.c.budget > 0 || r.spent > 0);
    const budget = catsOf(ledger).reduce((t, c) => t + c.budget, 0);
    const spent = sumUSD(expenses);
    return {
      ledger, trip, expenses, cats, budget, spent,
      period: trip ? 'Todo el viaje' : monthLabel(ui.month),
      generated: new Date().toLocaleDateString('es-VE', { day: 'numeric', month: 'long', year: 'numeric' }),
      list: trip && state.items.length ? listStats() : null,
    };
  }

  /**
   * Lays the whole report out as one long column in logical units. With ctx null it only measures.
   * Returns the height and the places where a page may end (between rows, never inside one).
   */
  function drawReport(ctx, m, measure) {
    const W = REPORT_W;
    const P = REPORT_P;
    const inner = W - 2 * P;
    const c = ctx || measure;
    const draw = Boolean(ctx);
    const breaks = [];
    let y = 0;
    const text = (t, x, yy, size, weight, color, align = 'left') => {
      if (!draw) return;
      ctx.font = font(size, weight);
      ctx.fillStyle = color;
      ctx.textAlign = align;
      ctx.fillText(t, x, yy);
    };
    const rect = (x, yy, w, h, color) => { if (draw) { ctx.fillStyle = color; ctx.fillRect(x, yy, w, h); } };
    const fit = (t, size, weight, width) => { c.font = font(size, weight); return fitText(c, t, width); };
    const widthOf = (t, size, weight) => { c.font = font(size, weight); return c.measureText(t).width; };

    // Header band
    rect(0, 0, W, 124, RC.shell);
    text('INFORME DE GASTOS', P, 32, 12, 700, RC.gold);
    text(fit(`${LEDGER_NAMES[m.ledger]} · ${m.period}`, 24, 700, inner), P, 64, 24, 700, RC.shellInk);
    text(`Generado el ${m.generated}`, P, 88, 13, 400, RC.shellInk2);
    text(fit(`Saldo disponible en la cuenta: ${fmtUSD(balanceUSD())}`, 13, 600, inner), P, 110, 13, 600, RC.shellInk2);
    y = 124;

    // Totals
    const left = m.budget - m.spent;
    const col = inner / 3;
    const fig = (label, value, i, color) => {
      text(label, P + col * i, y + 30, 13, 400, RC.ink2);
      text(fit(value, 20, 700, col - 6), P + col * i, y + 56, 20, 700, color);
    };
    fig('Presupuesto', fmtUSD(m.budget), 0, RC.ink);
    fig('Gastado', fmtUSD(m.spent), 1, RC.ink);
    fig(left >= 0 ? 'Queda' : 'Excedido', fmtUSD(Math.abs(left)), 2, left >= 0 ? RC.green : RC.red);
    const n = m.expenses.length;
    text(`${n} gasto${n === 1 ? '' : 's'} registrado${n === 1 ? '' : 's'}`, P, y + 82, 13, 400, RC.ink2);
    y += 98;
    breaks.push(y);

    // Categories: name and what is left, then spent of budget, then a bar of the share used
    y += 12;
    text('Por categoría', P, y + 22, 18, 700, RC.ink);
    y += 36;
    if (!m.cats.length) { text('Sin presupuestos ni gastos todavía.', P, y + 22, 15, 400, RC.ink2); y += 36; breaks.push(y); }
    for (const { c: cat, spent } of m.cats) {
      rect(P, y, inner, 1, RC.line);
      if (draw) { ctx.fillStyle = cat.color; ctx.beginPath(); ctx.arc(P + 5, y + 21, 5, 0, Math.PI * 2); ctx.fill(); }
      const rest = cat.budget - spent;
      const has = cat.budget > 0;
      const over = has && rest < -0.004;
      const right = has ? (over ? `−${fmtUSD(-rest)}` : fmtUSD(rest)) : fmtUSD(spent);
      const rw = widthOf(right, 17, 700);
      text(fit(cat.name, 17, 600, inner - 16 - rw - 12), P + 16, y + 27, 17, 600, RC.ink);
      text(right, P + inner, y + 27, 17, 700, over ? RC.red : RC.ink, 'right');
      text(has ? `Gastado ${fmtUSD(spent)} de ${fmtUSD(cat.budget)}` : 'Sin presupuesto', P + 16, y + 48, 14, 400, RC.ink2);
      text(has ? (over ? 'excedido' : 'queda') : 'gastado', P + inner, y + 48, 13, 400, RC.ink2, 'right');
      if (has) {
        rect(P + 16, y + 58, inner - 16, 5, RC.line);
        rect(P + 16, y + 58, (inner - 16) * Math.min(1, spent / cat.budget), 5, over ? RC.red : RC.water);
      }
      y += 74;
      breaks.push(y);
    }

    // Shopping list (trip only)
    if (m.list) {
      const st = m.list;
      y += 14;
      c.font = font(15, 400);
      const proj = wrapText(c, projectionText(st), inner - 28);
      const boxH = 118 + proj.length * 21;
      rect(P, y, inner, boxH, RC.ground);
      text('Lista de compras', P + 14, y + 30, 18, 700, RC.ink);
      text(`${st.completeCount} de ${st.rows.length} comprados${st.partialCount ? ` · ${st.partialCount} en partes` : ''}`, P + 14, y + 52, 13, 400, RC.ink2);
      const diff = st.paid - st.compare;
      const lcol = (inner - 28) / 3;
      const lfig = (label, value, i, color) => {
        text(label, P + 14 + lcol * i, y + 78, 12, 400, RC.ink2);
        text(fit(value, 18, 700, lcol - 6), P + 14 + lcol * i, y + 100, 18, 700, color);
      };
      lfig('Presupuesto', fmtUSD(st.budget), 0, RC.ink);
      lfig('Pagado', fmtUSD(st.paid), 1, RC.ink);
      lfig('Diferencia', st.startedCount ? fmtDiff(diff) : '—', 2, diff > 0.004 ? RC.red : diff < -0.004 ? RC.green : RC.ink);
      proj.forEach((line, i) => text(line, P + 14, y + 126 + i * 21, 15, 400, RC.ink));
      y += boxH;
      breaks.push(y);
    }

    // Expenses
    y += 16;
    text(m.trip ? 'Gastos del viaje' : 'Gastos del mes', P, y + 22, 18, 700, RC.ink);
    y += 36;
    if (!n) { text('Aún no hay gastos registrados.', P, y + 22, 15, 400, RC.ink2); y += 36; breaks.push(y); }
    const shown = m.expenses.slice(-REPORT_MAX_ROWS);
    if (shown.length < n) { text(`Se muestran los últimos ${shown.length} de ${n} gastos.`, P, y + 16, 13, 400, RC.ink2); y += 26; }
    for (const e of shown) {
      const cat = catById(e.categoryId);
      rect(P, y, inner, 1, RC.line);
      const amount = fmtAmount(e.amount, e.currency);
      const aw = widthOf(amount, 16, 700);
      text(fit(e.note || (cat ? cat.name : 'Gasto'), 16, 600, inner - aw - 12), P, y + 25, 16, 600, RC.ink);
      text(amount, P + inner, y + 25, 16, 700, RC.ink, 'right');
      const [Y, M, D] = e.date.split('-').map(Number);
      const date = new Date(Y, M - 1, D).toLocaleDateString('es-VE', { day: 'numeric', month: 'short' });
      const meta = [date, e.note && cat ? cat.name : null, e.provider].filter(Boolean).join(' · ');
      const usd = e.currency === 'VES' ? `≈ ${fmtUSD(usdOf(e))}` : '';
      const uw = usd ? widthOf(usd, 13, 400) + 10 : 0;
      text(fit(meta, 13, 400, inner - uw), P, y + 45, 13, 400, RC.ink2);
      if (usd) text(usd, P + inner, y + 45, 13, 400, RC.ink2, 'right');
      y += 58;
      breaks.push(y);
    }

    // Note
    y += 8;
    c.font = font(12, 400);
    const note = wrapText(c, 'Montos en USD. Los gastos en bolívares se convierten con la tasa de cada día.', inner);
    note.forEach((line, i) => text(line, P, y + 16 + i * 17, 12, 400, RC.ink2));
    y += 22 + note.length * 17;
    breaks.push(y);
    return { height: y, breaks };
  }

  /** Cuts the long column into page slices that end between rows. */
  function paginate(height, breaks) {
    const pages = [];
    let start = 0;
    while (start < height - 0.5) {
      const room = REPORT_H - REPORT_FOOT - (pages.length ? REPORT_CONT : 0);
      const limit = start + room;
      let end = height;
      if (limit < height) {
        const fits = breaks.filter((b) => b > start + 1 && b <= limit);
        end = fits.length ? Math.max(...fits) : limit;
      }
      pages.push([start, end]);
      start = end;
    }
    return pages;
  }

  function renderPage(m, slice, index, count, measure) {
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(REPORT_W * REPORT_SCALE);
    canvas.height = Math.round(REPORT_H * REPORT_SCALE);
    const ctx = canvas.getContext('2d');
    ctx.scale(REPORT_SCALE, REPORT_SCALE);
    ctx.fillStyle = RC.paper;
    ctx.fillRect(0, 0, REPORT_W, REPORT_H);
    const top = index ? REPORT_CONT : 0;
    if (index) {
      ctx.fillStyle = RC.shell;
      ctx.fillRect(0, 0, REPORT_W, REPORT_CONT);
      ctx.font = font(14, 600);
      ctx.fillStyle = RC.shellInk;
      ctx.textAlign = 'left';
      ctx.fillText(fitText(ctx, `${LEDGER_NAMES[m.ledger]} · ${m.period} (continuación)`, REPORT_W - 2 * REPORT_P), REPORT_P, 26);
    }
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, top, REPORT_W, slice[1] - slice[0]);
    ctx.clip();
    ctx.translate(0, top - slice[0]);
    drawReport(ctx, m, measure);
    ctx.restore();
    ctx.fillStyle = RC.ground;
    ctx.fillRect(0, REPORT_H - REPORT_FOOT, REPORT_W, REPORT_FOOT);
    ctx.font = font(12, 400);
    ctx.fillStyle = RC.ink2;
    ctx.textAlign = 'left';
    ctx.fillText('Waterline · informe de gastos', REPORT_P, REPORT_H - 13);
    ctx.textAlign = 'right';
    ctx.fillText(`Página ${index + 1} de ${count}`, REPORT_W - REPORT_P, REPORT_H - 13);
    return canvas;
  }

  const report = { files: [], title: '' };

  async function openReport(ledger) {
    const m = reportModel(ledger);
    const measure = document.createElement('canvas').getContext('2d');
    const { height, breaks } = drawReport(null, m, measure);
    const slices = paginate(height, breaks);
    const slug = fold(LEDGER_NAMES[ledger]).replace(/[^a-z0-9]+/g, '-');
    const base = `informe-${slug}-${m.trip ? 'viaje' : ui.month}-${todayISO()}`;
    report.title = `Informe de gastos: ${LEDGER_NAMES[ledger]}, ${m.period}`;
    report.files = [];
    const imgs = [];
    for (let i = 0; i < slices.length; i++) {
      const canvas = renderPage(m, slices[i], i, slices.length, measure);
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
      const name = slices.length > 1 ? `${base}-${i + 1}.png` : `${base}.png`;
      report.files.push(new File([blob], name, { type: 'image/png' }));
      imgs.push(el('img', {
        class: 'report-img',
        src: canvas.toDataURL('image/png'),
        alt: i === 0
          ? `${report.title}. Presupuesto ${fmtUSD(m.budget)}, gastado ${fmtUSD(m.spent)}. Página 1 de ${slices.length}.`
          : `${report.title}. Página ${i + 1} de ${slices.length}.`,
      }));
    }
    $('#reportPages').replaceChildren(...imgs);
    $('#reportHint').textContent = slices.length > 1
      ? `Son ${slices.length} imágenes del tamaño de la pantalla. No cambian ningún dato y no salen de tu celular hasta que las compartas.`
      : 'Una imagen del tamaño de la pantalla. No cambia ningún dato y no sale de tu celular hasta que la compartas.';
    const can = Boolean(navigator.canShare && navigator.share && navigator.canShare({ files: report.files }));
    $('#reportShare').hidden = !can;
    $('#reportSave').textContent = slices.length > 1 ? 'Guardar imágenes' : 'Guardar imagen';
    $('#reportDialog').showModal();
  }

  async function shareReport() {
    if (!report.files.length) return;
    try {
      await navigator.share({ files: report.files, title: report.title });
    } catch (err) {
      if (err && err.name !== 'AbortError') toast('No se pudo compartir. Usa “Guardar”.');
    }
  }

  async function saveReport() {
    for (const file of report.files) {
      const url = URL.createObjectURL(file);
      const a = el('a', { href: url, download: file.name });
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1500);
      await new Promise((resolve) => setTimeout(resolve, 400));
    }
    toast(report.files.length > 1 ? 'Imágenes guardadas en Descargas' : 'Imagen guardada en Descargas');
  }

  /* ---------- Expense sheet ---------- */

  const form = { ledger: 'everyday', currency: 'USD', editing: null, itemId: null, fromList: false, pending: null };

  function openExpense(existing, item, fromList) {
    // A jotted expense being classified: the form starts from what was written down.
    form.pending = !existing && classifying ? classifying : null;
    classifying = null;
    const jot = form.pending;
    form.editing = existing || null;
    form.itemId = existing ? existing.itemId || null : item ? item.id : null;
    form.fromList = Boolean(fromList);
    form.ledger = existing ? existing.ledger : LEDGERS.includes(ui.tab) ? ui.tab : 'everyday';
    let lastCurrency = 'USD';
    try { lastCurrency = localStorage.getItem(`${STORE_KEY}-currency`) === 'VES' ? 'VES' : 'USD'; } catch (err) { /* ignore */ }
    form.currency = existing ? existing.currency : jot ? jot.currency : lastCurrency;
    $('#expenseTitle').textContent = existing ? 'Editar gasto' : jot ? 'Clasificar gasto' : 'Agregar gasto';
    const startAmount = existing ? existing.amount : jot ? jot.amount : null;
    $('#amount').value = startAmount === null ? '' : numFmt.format(startAmount).replace(/,/g, '');
    $('#note').value = existing ? existing.note : item ? item.name : jot ? jot.note : '';
    $('#provider').value = existing ? existing.provider : '';
    $('#date').value = existing ? existing.date : jot ? jot.date : (ui.month === monthOf(todayISO()) ? todayISO() : `${ui.month}-01`);
    $('#deleteZone').hidden = !existing && !jot;
    const jotLine = $('#pendingLine');
    jotLine.hidden = !jot;
    jotLine.replaceChildren();
    if (jot) {
      jotLine.append(el('b', { text: `${jot.note || 'Sin nota'} · ${fmtAmount(jot.amount, jot.currency)}` }),
        ` · anotado ${dayLabel(jot.date).toLowerCase()}. Si fue de varias categorías, escribe solo la parte de esta: el resto queda por clasificar.`);
    }
    // A jotted amount keeps its currency and rate: they are what was paid.
    document.querySelectorAll('#expenseForm [data-cur]').forEach((b) => { b.disabled = Boolean(jot); });
    $('#moreFields').open = Boolean(existing && (existing.note || existing.provider));
    updateMoreSummary();
    resetDelete();
    clearErrors();
    if (item) form.ledger = 'vacation';
    // Quantity: a new purchase starts with what is still to buy; an edit shows what that payment bought.
    const linked = item || (existing && existing.itemId ? itemById(existing.itemId) : null);
    const plan = linked ? plannedQty(linked) : null;
    let startQty = '';
    if (existing && existing.qty) startQty = qtyFmt.format(existing.qty);
    else if (existing && plan) startQty = qtyFmt.format(plan.n); // older payment: it bought the whole product
    else if (plan) {
      const bought = paymentsOf(linked.id).reduce((t, e) => t + (e.qty > 0 ? e.qty : plan.n), 0);
      startQty = qtyFmt.format(round3(Math.max(plan.n - bought, 0)) || plan.n);
    }
    $('#itemQty').value = startQty;
    $('#qtyError').hidden = true;
    syncExpenseForm(existing ? existing.categoryId : item ? item.categoryId : ui.filterCat);
    $('#expenseDialog').showModal();
    $('#amount').focus();
  }

  function syncExpenseForm(selectedCat) {
    document.querySelectorAll('#expenseForm [data-ledger]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.ledger === form.ledger)));
    document.querySelectorAll('#expenseForm [data-cur]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.cur === form.currency)));
    $('#providerWrap').hidden = form.ledger !== 'home';
    // A list product belongs to the trip: moving the payment to another section drops the link.
    if (form.ledger !== 'vacation') form.itemId = null;
    const item = form.itemId ? itemById(form.itemId) : null;
    const line = $('#itemLine');
    line.hidden = !item;
    line.replaceChildren();
    const plan = item ? plannedQty(item) : null;
    $('#qtyWrap').hidden = !plan;
    if (plan) $('#qtyUnit').textContent = plan.unit;
    if (item) line.append(el('b', { text: item.name }), el('span', { id: 'itemCost' }));
    updateItemCost();
    updateMoreSummary();
    const chips = $('#catChips');
    const current = selectedCat || null;
    chips.replaceChildren(...catsOf(form.ledger).map((c) => el('label', { class: 'chip' },
      el('input', { type: 'radio', name: 'category', value: c.id, checked: c.id === current }),
      dot(c.color), c.name)));
    updateAmountHint();
  }

  /** What the plan says the typed quantity costs, so the real price can be compared at the till. */
  function updateItemCost() {
    const span = document.getElementById('itemCost');
    const item = form.itemId ? itemById(form.itemId) : null;
    if (!span || !item) return;
    const plan = plannedQty(item);
    const qty = plan ? parseQty($('#itemQty').value) : NaN;
    span.textContent = plan && qty > 0
      ? ` · plan: ${item.qty} por ${fmtUSD(item.budget)}. Según el plan, ${qtyFmt.format(qty)} ${plan.unit} cuestan ${fmtUSD(item.budget * qty / plan.n)}. Escribe lo que pagaste de verdad.`
      : ` · ${item.qty} · presupuesto ${fmtUSD(item.budget)}. Escribe lo que pagaste de verdad.`;
  }

  /** One collapsed line for the optional details, so quick add asks only amount and category. */
  function updateMoreSummary() {
    const date = $('#date').value;
    const parts = [isValidISODate(date) ? dayLabel(date) : 'Elige una fecha'];
    const note = $('#note').value.trim();
    const provider = $('#provider').value.trim();
    parts.push(note || (form.ledger === 'home' ? 'Agrega una nota o un proveedor' : 'Agrega una nota'));
    if (note && provider && form.ledger === 'home') parts.push(provider);
    $('#moreSummary').textContent = parts.join(' · ');
  }

  function updateAmountHint() {
    const hint = $('#amountHint');
    const amount = parseNumber($('#amount').value);
    const rate = form.pending ? form.pending.rate
      : form.editing && form.editing.currency === form.currency && form.editing.rate ? form.editing.rate : state.rate.bsPerUsd;
    hint.replaceChildren();
    if (form.currency === 'VES' && !rate) {
      hint.append('Los montos en Bs necesitan una tasa de cambio. ',
        el('button', { type: 'button', class: 'link-btn', text: 'Definir tasa', onclick: () => openRate() }));
      return;
    }
    if (!(amount > 0) || !rate) return;
    hint.textContent = form.currency === 'VES'
      ? `≈ ${fmtUSD(amount / rate)} a ${rateFmt.format(rate)} Bs por dólar`
      : `≈ ${fmtBs(amount * rate)} a ${rateFmt.format(rate)} Bs por dólar`;
  }

  function showError(id, message, input) {
    const p = $(id);
    p.textContent = message;
    p.hidden = false;
    if (input) input.setAttribute('aria-invalid', 'true');
  }
  function clearErrors() {
    ['#amountError', '#catError', '#dateError', '#qtyError'].forEach((id) => { $(id).hidden = true; });
    ['#amount', '#date', '#itemQty'].forEach((id) => $(id).removeAttribute('aria-invalid'));
  }

  function saveExpense(event) {
    event.preventDefault();
    clearErrors();
    const amountInput = $('#amount');
    const amount = parseNumber(amountInput.value);
    const checked = $('#catChips input:checked');
    const date = $('#date').value;
    const keepRate = form.editing && form.editing.currency === form.currency && form.editing.rate;
    const jot = form.pending ? state.pending.find((q) => q.id === form.pending.id) : null;
    const rate = jot ? jot.rate : keepRate ? form.editing.rate : state.rate.bsPerUsd;
    let firstBad = null;

    if (form.pending && !jot) {
      $('#expenseDialog').close();
      toast('Ese gasto ya no está por clasificar.');
      return;
    }
    if (!(amount >= 0.01 && amount <= 1e12)) {
      showError('#amountError', 'Escribe un monto mayor que cero, por ejemplo 12.50.', amountInput);
      firstBad = firstBad || amountInput;
    } else if (jot && amount > jot.amount + 0.004) {
      showError('#amountError', `La parte no puede ser mayor que lo que falta por clasificar (${fmtAmount(jot.amount, jot.currency)}).`, amountInput);
      firstBad = firstBad || amountInput;
    } else if (form.currency === 'VES' && !rate) {
      showError('#amountError', 'Define la tasa de cambio antes de guardar un monto en Bs.', amountInput);
      firstBad = firstBad || amountInput;
    }
    const linkedPlan = form.itemId && form.ledger === 'vacation' && itemById(form.itemId) ? plannedQty(itemById(form.itemId)) : null;
    const qty = linkedPlan ? parseQty($('#itemQty').value) : NaN;
    if (linkedPlan && !(qty >= 0.001 && qty <= 1e9)) {
      showError('#qtyError', `Escribe cuánto compraste, por ejemplo 5 ${linkedPlan.unit}.`, $('#itemQty'));
      firstBad = firstBad || $('#itemQty');
    }
    if (!checked) {
      showError('#catError', 'Elige una categoría.');
      firstBad = firstBad || $('#catChips input');
    }
    if (!isValidISODate(date)) {
      $('#moreFields').open = true;
      showError('#dateError', 'Elige una fecha válida.', $('#date'));
      firstBad = firstBad || $('#date');
    }
    if (firstBad) {
      firstBad.focus();
      return;
    }

    const record = {
      id: form.editing ? form.editing.id : uid(),
      ledger: form.ledger,
      categoryId: checked.value,
      amount: round2(amount),
      currency: form.currency,
      rate: rate || null,
      date,
      note: cleanText($('#note').value, 120),
      provider: form.ledger === 'home' ? cleanText($('#provider').value, 60) : '',
    };
    if (form.itemId && form.ledger === 'vacation' && itemById(form.itemId)) {
      record.itemId = form.itemId;
      if (plannedQty(itemById(form.itemId))) record.qty = round3(qty);
    }
    if (form.editing) {
      const i = state.expenses.findIndex((e) => e.id === form.editing.id);
      if (i >= 0) state.expenses[i] = record;
    } else {
      state.expenses.push(record);
    }
    // Classifying moves that part out of the jotted amount; what is left keeps waiting.
    let rest = 0;
    if (jot) {
      rest = round2(jot.amount - record.amount);
      const at = state.pending.findIndex((q) => q.id === jot.id);
      if (rest < 0.01) state.pending.splice(at, 1);
      else state.pending[at] = { ...jot, amount: rest };
    }
    if (!jot) { try { localStorage.setItem(`${STORE_KEY}-currency`, form.currency); } catch (err) { /* ignore */ } }
    const saved = persist();
    $('#expenseDialog').close();
    ui.tab = record.ledger;
    ui.month = monthOf(record.date);
    render();
    const cat = catById(record.categoryId);
    if (jot) {
      if (state.pending.length) openPending(); // back to what still waits
    } else if (form.fromList) { $('#listSearch').value = ''; openList(); } // back to the full list for the next product
    if (saved && jot) {
      toast(`Clasificado: ${fmtAmount(record.amount, record.currency)} en ${cat.name}` +
        (rest >= 0.01 ? `. Quedan ${fmtAmount(rest, record.currency)} de «${jot.note || 'Sin nota'}» por clasificar.` : ''));
    } else if (saved) toast(`${form.editing ? 'Actualizado' : 'Guardado'}: ${fmtAmount(record.amount, record.currency)} en ${cat.name}`);
    if (saved && navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  }

  let deleteTimer = 0;
  function resetDelete() {
    clearTimeout(deleteTimer);
    const b = $('#deleteExpense');
    b.classList.remove('is-armed');
    b.querySelector('span').textContent = form.pending ? 'Descartar anotación' : 'Eliminar gasto';
  }
  function deleteExpense() {
    const b = $('#deleteExpense');
    if (!b.classList.contains('is-armed')) {
      b.classList.add('is-armed');
      b.querySelector('span').textContent = 'Toca de nuevo para eliminar';
      deleteTimer = setTimeout(resetDelete, 4000);
      return;
    }
    if (form.pending) {
      const at = state.pending.findIndex((q) => q.id === form.pending.id);
      if (at < 0) return;
      const [gone] = state.pending.splice(at, 1);
      persist();
      $('#expenseDialog').close();
      render();
      if (state.pending.length) openPending();
      toast('Anotación descartada', {
        label: 'Deshacer',
        run: () => { state.pending.splice(Math.min(at, state.pending.length), 0, gone); persist(); render(); },
      });
      return;
    }
    const removed = form.editing;
    const index = state.expenses.findIndex((e) => e.id === removed.id);
    if (index < 0) return;
    state.expenses.splice(index, 1);
    persist();
    $('#expenseDialog').close();
    render();
    if (form.fromList) openList();
    toast('Gasto eliminado', {
      label: 'Deshacer',
      run: () => { state.expenses.splice(Math.min(index, state.expenses.length), 0, removed); persist(); render(); },
    });
  }

  /* ---------- Quick entry and "Por clasificar" ---------- */

  /** The jotted expense the next expense form classifies; set just before opening it or the list. */
  let classifying = null;
  const quickForm = { currency: 'USD' };

  function openQuick() {
    try { quickForm.currency = localStorage.getItem(`${STORE_KEY}-currency`) === 'VES' ? 'VES' : 'USD'; } catch (err) { /* ignore */ }
    $('#quickAmount').value = '';
    $('#quickNote').value = '';
    $('#quickError').hidden = true;
    $('#quickAmount').removeAttribute('aria-invalid');
    syncQuickCurrency();
    $('#quickDialog').showModal();
    $('#quickAmount').focus();
  }

  function syncQuickCurrency() {
    document.querySelectorAll('#quickForm [data-qcur]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.qcur === quickForm.currency)));
    const hint = $('#quickHint');
    const amount = parseNumber($('#quickAmount').value);
    const rate = state.rate.bsPerUsd;
    hint.replaceChildren();
    if (quickForm.currency === 'VES' && !rate) {
      hint.append('Los montos en Bs necesitan una tasa de cambio. ',
        el('button', { type: 'button', class: 'link-btn', text: 'Definir tasa', onclick: () => openRate() }));
    } else if (amount > 0 && quickForm.currency === 'VES') {
      hint.textContent = `≈ ${fmtUSD(amount / rate)} a ${rateFmt.format(rate)} Bs por dólar`;
    }
  }

  function saveQuick(event) {
    event.preventDefault();
    const input = $('#quickAmount');
    const amount = parseNumber(input.value);
    const rate = state.rate.bsPerUsd;
    const fail = (message) => {
      $('#quickError').textContent = message;
      $('#quickError').hidden = false;
      input.setAttribute('aria-invalid', 'true');
      input.focus();
    };
    if (!(amount >= 0.01 && amount <= 1e12)) return fail('Escribe un monto mayor que cero, por ejemplo 12.50.');
    if (quickForm.currency === 'VES' && !rate) return fail('Define la tasa de cambio antes de anotar un monto en Bs.');
    const record = {
      id: uid(), amount: round2(amount), currency: quickForm.currency, rate: rate || null,
      date: todayISO(), createdAt: new Date().toISOString(), note: cleanText($('#quickNote').value, 120),
    };
    state.pending.push(record);
    try { localStorage.setItem(`${STORE_KEY}-currency`, quickForm.currency); } catch (err) { /* ignore */ }
    const saved = persist();
    $('#quickDialog').close();
    render();
    if (saved) toast(`Anotado: ${fmtAmount(record.amount, record.currency)}${record.note ? ` · ${record.note}` : ''}. Clasifícalo cuando puedas.`);
    if (saved && navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  }

  function openPending() {
    $('#pendingSearch').value = '';
    renderPending();
    const d = $('#pendingDialog');
    if (!d.open) d.showModal();
  }

  function renderPending() {
    const body = $('#pendingBody');
    $('#pendingSearch').closest('.search').hidden = !state.pending.length;
    if (!state.pending.length) {
      body.replaceChildren(el('div', { class: 'empty' }, el('strong', { text: 'Todo clasificado.' }), 'Lo que anotes rápido aparece aquí hasta que le pongas categoría.'));
      return;
    }
    const total = sumUSD(state.pending);
    // Newest transaction first; on the same day, the one entered last.
    let list = [...state.pending].sort((a, b) => (b.date === a.date
      ? String(b.createdAt || '').localeCompare(String(a.createdAt || ''))
      : b.date.localeCompare(a.date)));
    // Approximate amount search: within 10% (at least 1) of the amount in its own currency or its USD value.
    const raw = $('#pendingSearch').value.trim();
    const wanted = raw ? parseNumber(raw) : NaN;
    let intro = `${state.pending.length} por clasificar · ${fmtUSD(total)}. Ya se descontaron de tu saldo; toca uno para elegir su categoría.`;
    if (raw && !(wanted > 0)) {
      intro = 'Escribe solo el monto, por ejemplo 2600.';
    } else if (wanted > 0) {
      const tolerance = Math.max(wanted * 0.1, 1);
      const gap = (q) => Math.min(Math.abs(q.amount - wanted), q.currency === 'VES' ? Math.abs(usdOf(q) - wanted) : Infinity);
      list = list.filter((q) => gap(q) <= tolerance).sort((a, b) => gap(a) - gap(b));
      if (!list.length) {
        body.replaceChildren(el('div', { class: 'empty' }, el('strong', { text: `Ningún gasto cerca de ${numFmt.format(wanted)}.` }), 'Prueba con otro monto, en bolívares o en dólares.'));
        return;
      }
      intro = `${list.length} cerca de ${numFmt.format(wanted)} · de ${state.pending.length} por clasificar. El más parecido va primero.`;
    }
    const rows = list.map((q) => {
      const when = dayLabel(q.date) + (q.createdAt ? ` · ${timeFmt.format(new Date(q.createdAt))}` : '');
      const open = el('button', { type: 'button', class: 'p-open', onclick: () => { classifying = q; $('#pendingDialog').close(); openExpense(null); } },
        el('span', { class: 'p-note', text: q.note || 'Sin nota' }),
        el('span', { class: 'p-amount', text: fmtAmount(q.amount, q.currency) }),
        el('span', { class: 'p-when', text: when }),
        q.currency === 'VES' ? el('span', { class: 'p-usd', text: `≈ ${fmtUSD(usdOf(q))}` }) : null);
      const fromList = state.items.length
        ? el('button', { type: 'button', class: 'p-list', text: 'Es de la lista de compras', onclick: () => {
          classifying = q;
          listView.itemId = null;
          $('#listSearch').value = '';
          $('#pendingDialog').close();
          openList();
        } })
        : null;
      return el('li', { class: 'pending-row', 'data-pending': q.id }, open, fromList);
    });
    body.replaceChildren(
      el('p', { class: 'hint pending-intro', text: intro }),
      el('ul', { class: 'pending-list' }, ...rows));
  }

  /* ---------- Funds sheet ---------- */

  const fundsForm = { currency: 'USD', editing: null };

  function openFunds(existing) {
    fundsForm.editing = existing || null;
    fundsForm.currency = existing ? existing.currency : 'USD';
    $('#fundsTitle').textContent = existing ? 'Editar fondos' : 'Agregar fondos';
    $('#fundsAmount').value = existing ? numFmt.format(existing.amount).replace(/,/g, '') : '';
    $('#fundsNote').value = existing ? existing.note : '';
    $('#fundsDate').value = existing ? existing.date : todayISO();
    $('#fundsDeleteZone').hidden = !existing;
    ['#fundsError', '#fundsDateError'].forEach((id) => { $(id).hidden = true; });
    ['#fundsAmount', '#fundsDate'].forEach((id) => $(id).removeAttribute('aria-invalid'));
    resetArmed($('#deleteFunds'), 'Eliminar este registro');
    syncFundsCurrency();
    $('#fundsDialog').showModal();
    $('#fundsAmount').focus();
  }

  function fundsRate() {
    const f = fundsForm.editing;
    return f && f.currency === fundsForm.currency && f.rate ? f.rate : state.rate.bsPerUsd;
  }

  function syncFundsCurrency() {
    document.querySelectorAll('#fundsForm [data-fcur]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.fcur === fundsForm.currency)));
    const hint = $('#fundsHint');
    const amount = parseNumber($('#fundsAmount').value);
    const rate = fundsRate();
    hint.replaceChildren();
    if (fundsForm.currency === 'VES' && !rate) {
      hint.append('Los montos en Bs necesitan una tasa de cambio. ', el('button', { type: 'button', class: 'link-btn', text: 'Definir tasa', onclick: () => openRate() }));
      return;
    }
    if (!(amount > 0)) {
      hint.textContent = `Saldo actual: ${fmtUSD(balanceUSD())}`;
      return;
    }
    const usd = fundsForm.currency === 'VES' ? amount / rate : amount;
    const delta = fundsForm.editing ? usd - usdOf(fundsForm.editing) : usd;
    hint.textContent = (fundsForm.currency === 'VES' ? `≈ ${fmtUSD(usd)} · ` : '') + `Saldo después de guardar: ${fmtUSD(balanceUSD() + delta)}`;
  }

  function saveFunds(event) {
    event.preventDefault();
    const input = $('#fundsAmount');
    const amount = parseNumber(input.value);
    const date = $('#fundsDate').value;
    const rate = fundsRate();
    let bad = null;
    if (!(amount >= 0.01 && amount <= 1e12)) {
      $('#fundsError').textContent = 'Escribe un monto mayor que cero, por ejemplo 300.';
      $('#fundsError').hidden = false;
      input.setAttribute('aria-invalid', 'true');
      bad = input;
    } else if (fundsForm.currency === 'VES' && !rate) {
      $('#fundsError').textContent = 'Define la tasa de cambio antes de agregar fondos en Bs.';
      $('#fundsError').hidden = false;
      bad = input;
    }
    if (!isValidISODate(date)) {
      $('#fundsDateError').textContent = 'Elige una fecha válida.';
      $('#fundsDateError').hidden = false;
      $('#fundsDate').setAttribute('aria-invalid', 'true');
      bad = bad || $('#fundsDate');
    }
    if (bad) { bad.focus(); return; }
    const record = {
      id: fundsForm.editing ? fundsForm.editing.id : uid(),
      amount: round2(amount),
      currency: fundsForm.currency,
      rate: rate || null,
      date,
      note: cleanText($('#fundsNote').value, 120),
    };
    if (fundsForm.editing) {
      const i = state.funds.findIndex((f) => f.id === fundsForm.editing.id);
      if (i >= 0) state.funds[i] = record;
    } else {
      state.funds.push(record);
    }
    const saved = persist();
    $('#fundsDialog').close();
    render();
    if (saved) toast(`${fundsForm.editing ? 'Actualizado' : 'Agregado'}: ${fmtAmount(record.amount, record.currency)} · saldo ${fmtUSD(balanceUSD())}`);
  }

  function resetArmed(btn, label) {
    btn.classList.remove('is-armed');
    btn.querySelector('span').textContent = label;
  }

  function deleteFunds() {
    const b = $('#deleteFunds');
    if (!b.classList.contains('is-armed')) {
      b.classList.add('is-armed');
      b.querySelector('span').textContent = 'Toca de nuevo para eliminar';
      setTimeout(() => resetArmed(b, 'Eliminar este registro'), 4000);
      return;
    }
    const removed = fundsForm.editing;
    const index = state.funds.findIndex((f) => f.id === removed.id);
    if (index < 0) return;
    state.funds.splice(index, 1);
    persist();
    $('#fundsDialog').close();
    render();
    toast('Registro de fondos eliminado', {
      label: 'Deshacer',
      run: () => { state.funds.splice(Math.min(index, state.funds.length), 0, removed); persist(); render(); },
    });
  }

  /* ---------- Rate sheet ---------- */

  function openRate() {
    const input = $('#rateInput');
    input.value = state.rate.bsPerUsd ? String(state.rate.bsPerUsd) : '';
    input.removeAttribute('aria-invalid');
    $('#rateError').hidden = true;
    $('#rateDialog').showModal();
    input.focus();
    input.select();
  }
  function saveRate(event) {
    event.preventDefault();
    const input = $('#rateInput');
    const value = parseNumber(input.value, { maxDecimals: 6, threeDigitIsThousands: false });
    if (!(value >= 0.0001 && value <= 1e9)) {
      $('#rateError').textContent = 'Escribe cuántos bolívares cuesta un dólar, por ejemplo 52.40.';
      $('#rateError').hidden = false;
      input.setAttribute('aria-invalid', 'true');
      input.focus();
      return;
    }
    state.rate = { bsPerUsd: value, updatedAt: new Date().toISOString() };
    persist();
    $('#rateDialog').close();
    render();
    if ($('#expenseDialog').open) updateAmountHint();
    if ($('#fundsDialog').open) syncFundsCurrency();
    toast(`Tasa guardada: 1 USD = ${rateFmt.format(value)} Bs`);
  }

  /* ---------- Settings sheet ---------- */

  function openSettings(sectionId) {
    renderSettings();
    $('#settingsDialog').showModal();
    const target = typeof sectionId === 'string' && document.getElementById(sectionId);
    if (target) target.scrollIntoView({ block: 'start' });
  }

  function renderSettings() {
    const body = $('#settingsBody');
    const used = new Map();
    for (const e of state.expenses) used.set(e.categoryId, (used.get(e.categoryId) || 0) + 1);

    const budgets = el('section', { class: 'set-section', 'aria-labelledby': 'setBudgets' },
      el('h3', { id: 'setBudgets', text: 'Presupuestos (USD)' }),
      el('p', { text: 'Cada monto se guarda solo al salir de su casilla. Diario y Hogar vuelven a este monto el día 1 de cada mes. Vacaciones es un solo presupuesto para todo el viaje.' }));
    // Each row saves on its own: the button at the end of a long list was easy to miss.
    budgets.addEventListener('change', (ev) => {
      const row = ev.target.closest('.cat-row');
      if (row) saveCategoryRow(row);
    });
    const errorP = el('p', { class: 'error', hidden: true, id: 'budgetError' });
    for (const ledger of LEDGERS) {
      budgets.append(el('p', { class: 'ledger-title', text: isTrip(ledger) ? `${LEDGER_NAMES[ledger]} (todo el viaje)` : `${LEDGER_NAMES[ledger]} (por mes)` }));
      for (const c of catsOf(ledger)) {
        const count = used.get(c.id) || 0;
        budgets.append(el('div', { class: 'cat-row', 'data-id': c.id },
          dot(c.color),
          el('input', { class: 'input name', value: c.name, maxlength: 40, 'aria-label': `Nombre de ${c.name}` }),
          el('input', { class: 'input budget', value: String(c.budget), inputmode: 'decimal', 'aria-label': `${isTrip(ledger) ? 'Presupuesto del viaje' : 'Presupuesto mensual'} de ${c.name} en USD` }),
          el('button', {
            type: 'button', class: 'icon-btn', 'aria-label': `Quitar ${c.name}`,
            onclick: (ev) => {
              const btn = ev.currentTarget;
              if (count) {
                toast(`${c.name} tiene ${count} gasto${count === 1 ? '' : 's'}. Muévelos o elimínalos primero.`);
                return;
              }
              const products = state.items.filter((i) => i.categoryId === c.id).length;
              if (products) {
                toast(`${c.name} tiene ${products} producto${products === 1 ? '' : 's'} en la lista de compras. Quita la lista primero.`);
                return;
              }
              if (catsOf(ledger).length <= 1) {
                toast('Cada sección necesita al menos una categoría.');
                return;
              }
              // Same two-step pattern as deleting an expense: first tap arms, second removes.
              if (!btn.classList.contains('is-armed')) {
                btn.classList.add('is-armed');
                btn.setAttribute('aria-label', `Toca de nuevo para quitar ${c.name}`);
                toast(`Toca la papelera otra vez para quitar ${c.name}`);
                setTimeout(() => {
                  btn.classList.remove('is-armed');
                  btn.setAttribute('aria-label', `Quitar ${c.name}`);
                }, 4000);
                return;
              }
              const index = state.categories.findIndex((x) => x.id === c.id);
              const removed = state.categories[index];
              state.categories.splice(index, 1);
              persist();
              renderSettings();
              render();
              toast(`Se quitó ${removed.name}`, {
                label: 'Deshacer',
                run: () => {
                  state.categories.splice(Math.min(index, state.categories.length), 0, removed);
                  persist();
                  if ($('#settingsDialog').open) renderSettings();
                  render();
                },
              });
            },
          }, icon('trash'))));
      }
    }
    budgets.append(errorP, el('button', { type: 'button', class: 'btn btn-primary btn-block', text: 'Guardar presupuestos', onclick: saveBudgets }));

    const newName = el('input', { class: 'input', maxlength: 40, placeholder: 'Nombre de la nueva categoría', 'aria-label': 'Nombre de la nueva categoría' });
    const newLedger = el('select', { class: 'input select', 'aria-label': 'Sección de la nueva categoría' },
      LEDGERS.map((l) => el('option', { value: l, text: LEDGER_NAMES[l] })));
    const addCat = el('section', { class: 'set-section', 'aria-labelledby': 'setAdd' },
      el('h3', { id: 'setAdd', text: 'Agregar una categoría' }),
      el('div', { class: 'add-cat' }, newName, newLedger,
        el('button', {
          type: 'button', class: 'btn btn-secondary', text: 'Agregar categoría',
          onclick: () => {
            const name = cleanText(newName.value, 40);
            if (!name) { toast('Escribe un nombre para la categoría.'); newName.focus(); return; }
            if (state.categories.some((c) => c.ledger === newLedger.value && c.name.toLowerCase() === name.toLowerCase())) {
              toast(`${name} ya existe en ${LEDGER_NAMES[newLedger.value]}.`);
              return;
            }
            const color = PALETTE[catsOf(newLedger.value).length % PALETTE.length];
            state.categories.push({ id: uid(), ledger: newLedger.value, name, color, budget: 0 });
            persist();
            renderSettings();
            render();
            toast(`Se agregó ${name}. Define su presupuesto arriba.`);
          },
        })));

    const listInput = el('input', { type: 'file', id: 'listFile', accept: 'application/json,.json', 'aria-label': 'Cargar la lista de compras desde un archivo' });
    listInput.addEventListener('change', () => importList(listInput));
    const list = el('section', { class: 'set-section', 'aria-labelledby': 'setList' },
      el('h3', { id: 'setList', text: 'Lista de compras' }),
      el('p', { text: state.items.length
        ? `Tienes ${state.items.length} productos en la lista. Cargar otra vez el archivo actualiza los productos sin perder lo que ya pagaste.`
        : 'Carga el archivo de tu lista (por ejemplo, “Lista de compras - Vacaciones.json” desde Google Drive). Queda guardada solo en este dispositivo. Las categorías de Vacaciones con presupuesto en 0 toman el total de sus productos.' }),
      el('div', { class: 'btn-row' },
        el('label', { class: 'btn btn-secondary file-label' }, state.items.length ? 'Actualizar la lista' : 'Cargar la lista', listInput),
        state.items.length ? el('button', { type: 'button', class: 'btn btn-secondary', id: 'removeList', onclick: removeList }, el('span', { text: 'Quitar la lista' })) : null));

    const last = state.lastExportAt ? `Última copia: ${new Date(state.lastExportAt).toLocaleDateString('es-VE', { month: 'short', day: 'numeric', year: 'numeric' })}.` : 'Aún no hay copias.';
    const fileInput = el('input', { type: 'file', accept: 'application/json,.json', 'aria-label': 'Restaurar desde un archivo de copia' });
    fileInput.addEventListener('change', () => importBackup(fileInput));
    const backup = el('section', { class: 'set-section', 'aria-labelledby': 'setBackup' },
      el('h3', { id: 'setBackup', text: 'Copia de seguridad' }),
      el('p', { text: `${readSecret() ? 'Tus datos están en este dispositivo y en tu servidor.' : 'Tus datos viven solo en este navegador, en este dispositivo.'} ${last} Exporta una copia con frecuencia y guárdala en Google Drive o en tu correo.` }),
      el('div', { class: 'btn-row' },
        el('button', { type: 'button', class: 'btn btn-secondary', text: 'Exportar copia', onclick: exportBackup }),
        el('label', { class: 'btn btn-secondary file-label' }, 'Restaurar copia', fileInput),
        el('button', { type: 'button', class: 'btn btn-secondary', text: 'Exportar CSV para Excel', onclick: exportCSV })),
      el('div', { id: 'restoreConfirm', class: 'restore-confirm', hidden: true, role: 'alert' }));

    const confirmInput = el('input', { class: 'input', autocomplete: 'off', placeholder: 'Escribe BORRAR', 'aria-label': 'Escribe BORRAR para confirmar' });
    const eraseBtn = el('button', { type: 'button', class: 'btn btn-danger', disabled: true, text: 'Borrar todos los datos', onclick: eraseAll });
    confirmInput.addEventListener('input', () => { eraseBtn.disabled = confirmInput.value.trim().toUpperCase() !== 'BORRAR'; });
    const danger = el('section', { class: 'set-section', 'aria-labelledby': 'setErase' },
      el('h3', { id: 'setErase', text: 'Borrar todos los datos' }),
      el('p', { text: readSecret()
        ? 'Elimina todos los gastos, los fondos, los presupuestos y la tasa de este dispositivo, de tu servidor y de tus otros dispositivos. Exporta una copia primero.'
        : 'Elimina de este dispositivo todos los gastos, los fondos, los presupuestos y la tasa. Exporta una copia primero.' }),
      el('div', { class: 'btn-row' }, confirmInput, eraseBtn));

    body.replaceChildren(...[syncSection(), budgets, addCat, list, backup, danger].filter(Boolean));
  }

  function syncSection() {
    // Only offered where a server exists (Netlify), or on a device that is already connected.
    if (!readSecret() && sync.available !== true) return null;
    const section = el('section', { class: 'set-section', 'aria-labelledby': 'setSync' }, el('h3', { id: 'setSync', text: 'Sincronización' }));
    if (readSecret()) {
      section.append(
        el('p', { id: 'syncStatus', role: 'status', text: syncMessage() }),
        el('div', { class: 'btn-row' },
          el('button', { type: 'button', class: 'btn btn-secondary', id: 'syncNow', text: 'Sincronizar ahora', onclick: () => syncNow() }),
          el('button', {
            type: 'button', class: 'btn btn-secondary', id: 'syncDisconnect', text: 'Desconectar este dispositivo',
            onclick: () => { forgetSync(); sync.status = 'off'; renderSettings(); toast('Dispositivo desconectado. Tus datos siguen aquí.'); },
          })));
      return section;
    }
    const input = el('input', { class: 'input', id: 'syncKey', type: 'password', autocomplete: 'current-password', maxlength: 200, 'aria-label': 'Clave de acceso', placeholder: 'Clave de acceso' });
    const errorP = el('p', { class: 'error', hidden: true, id: 'syncKeyError' });
    input.addEventListener('input', () => { errorP.hidden = true; });
    section.append(
      el('p', { text: 'Guarda tus datos en tu servidor para verlos en el celular y en la PC. Escribe la clave que configuraste en Netlify.' }),
      el('p', { id: 'syncStatus', role: 'status', hidden: sync.status === 'off', text: syncMessage() }),
      el('div', { class: 'btn-row' }, input,
        el('button', { type: 'button', class: 'btn btn-primary', id: 'syncConnect', text: 'Conectar', onclick: () => connectSync(input, errorP) })),
      errorP);
    return section;
  }

  /** Saves one category's name and budget when its field is left. Invalid input is marked and not saved. */
  function saveCategoryRow(row) {
    const c = catById(row.dataset.id);
    if (!c) return;
    const nameInput = row.querySelector('.name');
    const budgetInput = row.querySelector('.budget');
    const name = cleanText(nameInput.value, 40);
    const budget = parseNumber(budgetInput.value.trim() === '' ? '0' : budgetInput.value);
    nameInput.removeAttribute('aria-invalid');
    budgetInput.removeAttribute('aria-invalid');
    if (!name) {
      nameInput.setAttribute('aria-invalid', 'true');
      toast('Cada categoría necesita un nombre.');
      return;
    }
    if (!(budget >= 0 && budget <= 1e9)) {
      budgetInput.setAttribute('aria-invalid', 'true');
      toast(`El presupuesto de ${name} debe ser un número, por ejemplo 150.`);
      return;
    }
    if (c.name === name && c.budget === round2(budget)) return;
    c.name = name;
    c.budget = round2(budget);
    persist();
    render();
    toast(`Guardado: ${name}, ${fmtUSD(c.budget)}`);
  }

  function saveBudgets() {
    const rows = document.querySelectorAll('#settingsBody .cat-row');
    const updates = [];
    const err = $('#budgetError');
    err.hidden = true;
    for (const row of rows) {
      const nameInput = row.querySelector('.name');
      const budgetInput = row.querySelector('.budget');
      const name = cleanText(nameInput.value, 40);
      const budget = parseNumber(budgetInput.value.trim() === '' ? '0' : budgetInput.value);
      nameInput.removeAttribute('aria-invalid');
      budgetInput.removeAttribute('aria-invalid');
      if (!name) {
        nameInput.setAttribute('aria-invalid', 'true');
        err.textContent = 'Cada categoría necesita un nombre.';
        err.hidden = false;
        nameInput.focus();
        return;
      }
      if (!(budget >= 0 && budget <= 1e9)) {
        budgetInput.setAttribute('aria-invalid', 'true');
        err.textContent = `El presupuesto de ${name} debe ser un número, por ejemplo 150.`;
        err.hidden = false;
        budgetInput.focus();
        return;
      }
      updates.push([row.dataset.id, name, round2(budget)]);
    }
    for (const [id, name, budget] of updates) {
      const c = catById(id);
      if (c) { c.name = name; c.budget = budget; }
    }
    persist();
    $('#settingsDialog').close();
    render();
    toast('Presupuestos guardados');
  }

  function download(filename, text, type) {
    const blob = new Blob([text], { type });
    const url = URL.createObjectURL(blob);
    const a = el('a', { href: url, download: filename });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function exportBackup() {
    state.lastExportAt = new Date().toISOString();
    persist();
    download(`waterline-copia-${todayISO()}.json`, JSON.stringify({ ...state, exportedAt: state.lastExportAt }, null, 2), 'application/json');
    renderSettings();
    renderHeader();
    toast('Copia descargada');
  }

  function csvCell(value) {
    let v = value == null ? '' : String(value);
    if (/^[=+\-@\t\r]/.test(v)) v = `'${v}`; // stop spreadsheet formula injection
    return /[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
  }
  function exportCSV() {
    const header = ['Fecha', 'Tipo', 'Sección', 'Categoría', 'Nota', 'Proveedor', 'Monto', 'Moneda', 'Tasa (Bs por USD)', 'USD', 'Producto de la lista', 'Cantidad'];
    const expenseRows = state.expenses.map((e) => {
      const c = catById(e.categoryId);
      return [e.date, 'Gasto', LEDGER_NAMES[e.ledger], c ? c.name : '', e.note, e.provider, e.amount.toFixed(2),
        e.currency === 'VES' ? 'Bs' : 'USD', e.rate ? String(e.rate) : '', usdOf(e).toFixed(2), e.itemId && itemById(e.itemId) ? itemById(e.itemId).name : '', e.qty ? String(e.qty) : ''];
    });
    const fundRows = state.funds.map((f) => [f.date, 'Fondos', '', '', f.note, '', f.amount.toFixed(2),
      f.currency === 'VES' ? 'Bs' : 'USD', f.rate ? String(f.rate) : '', usdOf(f).toFixed(2)]);
    const pendingRows = state.pending.map((q) => [q.date, 'Por clasificar', '', '', q.note, '', q.amount.toFixed(2),
      q.currency === 'VES' ? 'Bs' : 'USD', q.rate ? String(q.rate) : '', usdOf(q).toFixed(2)]);
    const rows = [...expenseRows, ...fundRows, ...pendingRows].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
    const csv = '﻿' + [header, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n');
    download(`waterline-gastos-${todayISO()}.csv`, csv, 'text/csv;charset=utf-8');
    toast('CSV descargado');
  }

  async function importBackup(input) {
    const file = input.files && input.files[0];
    input.value = '';
    if (!file) return;
    if (file.size > MAX_IMPORT_BYTES) { toast('Ese archivo es demasiado grande para ser una copia de Waterline.'); return; }
    let result = null;
    try {
      result = sanitizeState(JSON.parse(await file.text()));
    } catch (err) { result = null; }
    if (!result) { toast('Ese archivo no es una copia de Waterline.'); return; }
    const { state: next, dropped } = result;
    const box = $('#restoreConfirm');
    const msg = `¿Reemplazar todo lo de este dispositivo${readSecret() ? ' y de tu servidor' : ''} con esta copia? Tiene ${next.expenses.length} gastos, ${next.funds.length} registros de fondos y ${next.categories.length} categorías.` +
      (dropped ? ` Se omitirán ${dropped} registros dañados.` : '');
    const cancel = el('button', { type: 'button', class: 'btn btn-secondary', text: 'Conservar mis datos', onclick: () => { box.hidden = true; box.replaceChildren(); } });
    const replace = el('button', {
      type: 'button', class: 'btn btn-danger', text: 'Reemplazar con la copia',
      onclick: () => {
        state = next;
        lastLevels.clear();
        persist();
        $('#settingsDialog').close();
        render();
        toast('Copia restaurada');
      },
    });
    box.replaceChildren(el('p', { text: msg }), el('div', { class: 'btn-row' }, cancel, replace));
    box.hidden = false;
    cancel.focus();
  }

  /** Loads the private list file: updates products by id, never duplicates, never touches a budget above 0. */
  async function importList(input) {
    const file = input.files && input.files[0];
    input.value = '';
    if (!file) return;
    const notList = 'Ese archivo no es una lista de compras de Waterline.';
    if (file.size > MAX_IMPORT_BYTES) { toast(notList); return; }
    let raw = null;
    try { raw = JSON.parse(await file.text()); } catch (err) { raw = null; }
    if (!raw || raw.kind !== LIST_KIND || !Array.isArray(raw.items)) { toast(notList); return; }
    const rows = [];
    const ids = new Set();
    for (const r of raw.items.slice(0, MAX_ITEMS)) {
      const name = r && cleanText(r.name, 60);
      const category = r && cleanText(r.category, 40);
      if (!r || !ID_RE.test(r.id) || ids.has(r.id) || !name || !category || !isNum(r.budget, 0, 1e9)) continue;
      ids.add(r.id);
      rows.push({ id: r.id, category, name, qty: cleanText(r.qty, 30), budget: round2(r.budget) });
    }
    if (!rows.length) { toast(notList); return; }

    const sums = new Map();
    for (const r of rows) sums.set(r.category, round2((sums.get(r.category) || 0) + r.budget));
    const catIdOf = new Map();
    let filled = 0;
    for (const [name, total] of sums) {
      let c = catsOf('vacation').find((x) => x.name.toLowerCase() === name.toLowerCase());
      if (!c) {
        c = { id: uid(), ledger: 'vacation', name, color: PALETTE[catsOf('vacation').length % PALETTE.length], budget: total };
        state.categories.push(c);
        filled++;
      } else if (c.budget === 0 && total > 0) {
        c.budget = total;
        filled++;
      }
      catIdOf.set(name, c.id);
    }
    for (const r of rows) {
      const product = { id: r.id, categoryId: catIdOf.get(r.category), name: r.name, qty: r.qty, budget: r.budget };
      const i = state.items.findIndex((x) => x.id === r.id);
      if (i >= 0 && state.items[i].done) product.done = true;
      if (i >= 0) state.items[i] = product;
      else state.items.push(product);
    }
    persist();
    renderSettings();
    render();
    toast(`Lista cargada: ${rows.length} productos.${filled ? ` Se completó el presupuesto de ${filled} categoría${filled === 1 ? '' : 's'} que estaba${filled === 1 ? '' : 'n'} en 0.` : ''}`);
  }

  function removeList() {
    const btn = $('#removeList');
    if (!btn.classList.contains('is-armed')) {
      btn.classList.add('is-armed');
      btn.querySelector('span').textContent = 'Toca de nuevo para quitarla';
      setTimeout(() => { if (btn.isConnected) resetArmed(btn, 'Quitar la lista'); }, 4000);
      return;
    }
    const items = state.items;
    const links = state.expenses.filter((e) => e.itemId).map((e) => [e.id, { itemId: e.itemId, qty: e.qty }]);
    state.items = [];
    for (const e of state.expenses) { delete e.itemId; delete e.qty; }
    persist();
    renderSettings();
    render();
    toast('Se quitó la lista. Lo que pagaste sigue en tus gastos.', {
      label: 'Deshacer',
      run: () => {
        state.items = items;
        const linkOf = new Map(links);
        for (const e of state.expenses) {
          if (!linkOf.has(e.id)) continue;
          const link = linkOf.get(e.id);
          e.itemId = link.itemId;
          if (link.qty) e.qty = link.qty;
        }
        persist();
        if ($('#settingsDialog').open) renderSettings();
        render();
      },
    });
  }

  function exportListCSV() {
    const header = ['Rubro', 'Producto', 'Compra sugerida', 'Cantidad comprada', 'Presupuesto (USD)', 'Presupuesto de lo comprado (USD)',
      'Pagado (USD)', 'Diferencia (USD)', 'Diferencia (%)', 'Precio plan por unidad (USD)', 'Precio real por unidad (USD)', 'Unidad', 'Estado'];
    const rows = listStats().rows.map((r) => {
      const c = catById(r.i.categoryId);
      const diff = r.paid - r.compare;
      const unit = (n, usd) => (r.plan && n > 0 ? (usd / n).toFixed(4) : '');
      return [c ? c.name : '', r.i.name, r.i.qty, r.started && r.plan ? String(r.qty) : '', r.i.budget.toFixed(2),
        r.started ? r.compare.toFixed(2) : '', r.started ? r.paid.toFixed(2) : '', r.started ? diff.toFixed(2) : '',
        r.started && r.compare > 0 ? ((diff / r.compare) * 100).toFixed(1) : '', r.plan ? unit(r.plan.n, r.i.budget) : '',
        r.started ? unit(r.qty, r.paid) : '', r.plan ? r.plan.unit : '', r.complete ? 'Comprado' : r.partial ? 'En partes' : 'Pendiente'];
    });
    const csv = '\ufeff' + [header, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n');
    download(`waterline-lista-${todayISO()}.csv`, csv, 'text/csv;charset=utf-8');
    toast('CSV de la lista descargado');
  }

  function eraseAll() {
    state = defaultState();
    lastLevels.clear();
    try {
      localStorage.removeItem(`${STORE_KEY}-currency`);
    } catch (err) { /* ignore */ }
    persist();
    $('#settingsDialog').close();
    render();
    toast('Se borraron todos los datos');
  }

  /* ---------- Wiring ---------- */

  function init() {
    $('#prevMonth').addEventListener('click', () => { ui.month = shiftMonth(ui.month, -1); render(); });
    $('#nextMonth').addEventListener('click', () => { ui.month = shiftMonth(ui.month, 1); render(); });
    $('#openSettings').addEventListener('click', openSettings);
    $('#rateChip').addEventListener('click', openRate);
    $('#addExpense').addEventListener('click', () => openExpense(null));
    $('#quickAdd').addEventListener('click', openQuick);
    $('#quickForm').addEventListener('submit', saveQuick);
    $('#quickForm').addEventListener('click', (ev) => {
      const cur = ev.target.closest('[data-qcur]');
      if (cur) { quickForm.currency = cur.dataset.qcur; syncQuickCurrency(); }
    });
    $('#quickAmount').addEventListener('input', () => { $('#quickError').hidden = true; $('#quickAmount').removeAttribute('aria-invalid'); syncQuickCurrency(); });
    $('#pendingChip').addEventListener('click', openPending);
    $('#pendingSearch').addEventListener('input', () => { renderPending(); $('#pendingBody').scrollTop = 0; });
    // Closing the list without picking a product leaves the jotted expense waiting.
    $('#listDialog').addEventListener('close', () => { classifying = null; $('#listPick').hidden = true; });

    const tabs = [...document.querySelectorAll('.tab')];
    tabs.forEach((t, i) => {
      t.addEventListener('click', () => { ui.tab = t.dataset.tab; ui.filterCat = null; render(); });
      t.addEventListener('keydown', (ev) => {
        const step = ev.key === 'ArrowRight' ? 1 : ev.key === 'ArrowLeft' ? -1 : 0;
        if (!step) return;
        ev.preventDefault();
        const next = tabs[(i + step + tabs.length) % tabs.length];
        ui.tab = next.dataset.tab;
        ui.filterCat = null;
        render();
        next.focus();
      });
    });

    $('#expenseForm').addEventListener('submit', saveExpense);
    $('#expenseForm').addEventListener('click', (ev) => {
      const ledgerBtn = ev.target.closest('[data-ledger]');
      const curBtn = ev.target.closest('[data-cur]');
      if (ledgerBtn && ledgerBtn.dataset.ledger !== form.ledger) {
        form.ledger = ledgerBtn.dataset.ledger;
        syncExpenseForm(null);
      }
      if (curBtn) {
        form.currency = curBtn.dataset.cur;
        document.querySelectorAll('#expenseForm [data-cur]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.cur === form.currency)));
        updateAmountHint();
      }
    });
    $('#amount').addEventListener('input', () => {
      $('#amountError').hidden = true;
      $('#amount').removeAttribute('aria-invalid');
      updateAmountHint();
    });
    $('#catChips').addEventListener('change', () => { $('#catError').hidden = true; });
    $('#date').addEventListener('input', () => { $('#dateError').hidden = true; $('#date').removeAttribute('aria-invalid'); updateMoreSummary(); });
    $('#note').addEventListener('input', updateMoreSummary);
    $('#provider').addEventListener('input', updateMoreSummary);
    $('#deleteExpense').addEventListener('click', deleteExpense);
    $('#rateForm').addEventListener('submit', saveRate);
    $('#addFunds').addEventListener('click', () => openFunds(null));
    $('#balance').addEventListener('click', openBalance);
    $('#fundsForm').addEventListener('submit', saveFunds);
    $('#fundsForm').addEventListener('click', (ev) => {
      const cur = ev.target.closest('[data-fcur]');
      if (cur) { fundsForm.currency = cur.dataset.fcur; syncFundsCurrency(); }
    });
    $('#fundsAmount').addEventListener('input', () => {
      $('#fundsError').hidden = true;
      $('#fundsAmount').removeAttribute('aria-invalid');
      syncFundsCurrency();
    });
    $('#fundsDate').addEventListener('input', () => { $('#fundsDateError').hidden = true; $('#fundsDate').removeAttribute('aria-invalid'); });
    $('#deleteFunds').addEventListener('click', deleteFunds);
    $('#reportShare').addEventListener('click', shareReport);
    $('#reportSave').addEventListener('click', saveReport);
    $('#itemQty').addEventListener('input', () => { $('#qtyError').hidden = true; $('#itemQty').removeAttribute('aria-invalid'); updateItemCost(); });
    $('#listSearch').addEventListener('input', () => { renderList(); $('#listBody').scrollTop = 0; });

    document.querySelectorAll('dialog').forEach((d) => {
      d.addEventListener('close', () => {
        const t = $('#toast');
        if (d.contains(t)) document.body.append(t); // keep a pending Undo reachable
      });
      d.addEventListener('click', (ev) => {
        if (ev.target.closest('[data-close]')) { d.close(); return; }
        if (ev.target !== d) return;
        const r = d.getBoundingClientRect();
        const outside = ev.clientX < r.left || ev.clientX > r.right || ev.clientY < r.top || ev.clientY > r.bottom;
        if (outside) d.close();
      });
    });

    if (!storageOk) toast('Este navegador bloquea el almacenamiento aquí, así que los gastos no se guardarán. Abre la app desde su dirección web.');
    render();

    if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
      navigator.serviceWorker.register('sw.js').catch(() => {});
    }

    window.addEventListener('online', () => syncNow());
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') syncNow(); });
    probeSync();
    syncNow();
  }

  init();
}());
