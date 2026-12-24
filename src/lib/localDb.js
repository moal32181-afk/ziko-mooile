/* =========================================================================
   Offline-First Local Database & Two-Way Sync Queue for Ziko Mobile PWA
   - Mirrors all Desktop POS tables identically
   - Generates collision-free bigint IDs (>= 1,000,000,000,000) for mobile records
   - Append-only financial ledger: invoices & movements are never deleted
   - Queues offline edits & compressed photo uploads automatically
   ========================================================================= */

import { mobilePull, mobilePushBatch, uploadMobileWebP } from './supabase.js';
import { dataUrlToBlob } from './imageCompressor.js';

const STORAGE_PREFIX = 'zm_table_';
const QUEUE_KEY = 'zm_sync_queue';
const LAST_PULL_KEY = 'zm_last_pull_at';
const SESSION_KEY = 'zm_session';
const BRANCH_KEY = 'zm_branch_id';

export const SYNC_TABLES = [
  'branches', 'warehouses', 'categories', 'units', 'treasury_categories',
  'company_settings', 'items', 'contacts', 'invoices', 'invoice_items',
  'account_movements', 'treasury_movements', 'stock_movements',
  'work_shifts', 'employees', 'employee_advances', 'employee_rewards_penalties'
];

export const BRANCH_SCOPED = [
  'items', 'invoices', 'invoice_items', 'account_movements',
  'treasury_movements', 'stock_movements', 'contacts', 'warehouses',
  'employees', 'employee_advances', 'employee_rewards_penalties', 'work_shifts'
];

const APPEND_ONLY = [
  'invoices', 'invoice_items', 'account_movements', 'treasury_movements',
  'stock_movements', 'employee_advances', 'employee_rewards_penalties'
];

let idSeq = 0;
export function nextMobileId() {
  idSeq = (idSeq + 1) % 100;
  // Date.now() is ~1.8e12 -> *100 is ~1.8e14, well under MAX_SAFE_INTEGER (9e15)
  return Date.now() * 100 + idSeq;
}

export function getNow() {
  return new Date().toISOString();
}

export function getToday() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function formatNumber(n) {
  return (Number(n) || 0).toLocaleString('en-US', { maximumFractionDigits: 2 });
}

export function formatCurrency(n, currency = 'EGP') {
  const label = currency === 'EGP' ? 'ج.م' : currency;
  return `${formatNumber(n)} ${label}`;
}

export function getSession() {
  try { return JSON.parse(localStorage.getItem(SESSION_KEY) || 'null'); } catch { return null; }
}

export function saveSession(session) {
  if (!session) localStorage.removeItem(SESSION_KEY);
  else localStorage.setItem(SESSION_KEY, JSON.stringify(session));
}

export function getStoredBranchId() {
  const v = Number(localStorage.getItem(BRANCH_KEY));
  return Number.isFinite(v) && v > 0 ? v : 1;
}

export function setStoredBranchId(id) {
  localStorage.setItem(BRANCH_KEY, String(id));
}

export function getRawTable(table) {
  try {
    const data = JSON.parse(localStorage.getItem(STORAGE_PREFIX + table) || '[]');
    return Array.isArray(data) ? data : [];
  } catch {
    return [];
  }
}

export function setRawTable(table, rows) {
  try {
    localStorage.setItem(STORAGE_PREFIX + table, JSON.stringify(rows));
  } catch (e) {
    console.error('Storage write error:', e);
  }
}

export function getTable(table, branchId = null) {
  const rows = getRawTable(table);
  if (branchId && BRANCH_SCOPED.includes(table)) {
    return rows.filter((r) => Number(r.branch_id || 1) === Number(branchId));
  }
  return rows;
}

export function getSettings() {
  const arr = getRawTable('company_settings');
  return arr[0] || { company_name: 'Ziko Store', currency: 'EGP', purchase_prefix: 'PUR', invoice_prefix: 'INV' };
}

export function getQueue() {
  try {
    const q = JSON.parse(localStorage.getItem(QUEUE_KEY) || '[]');
    return Array.isArray(q) ? q : [];
  } catch {
    return [];
  }
}

function saveQueue(q) {
  try {
    localStorage.setItem(QUEUE_KEY, JSON.stringify(q));
  } catch (e) {
    console.error('Queue storage error:', e);
    throw new Error('ذاكرة المتصفح ممتلئة — يرجى المزامنة أولاً أو تقليل الصور المرفقة أوفلاين');
  }
}

export function enqueueOp(table_name, record_id, branch_id, data, is_deleted = false) {
  const q = getQueue();
  const key = `${table_name}:${record_id}`;
  const op = {
    key,
    table_name,
    record_id: Number(record_id),
    branch_id: Number(branch_id) || 1,
    data,
    is_deleted: Boolean(is_deleted),
    updated_at: data.updated_at || getNow()
  };
  const idx = q.findIndex((x) => x.key === key);
  if (idx !== -1) q[idx] = op;
  else q.push(op);
  saveQueue(q);
}

export function upsertLocalRecord(table, record, branchId = 1, queueForSync = true) {
  const rows = getRawTable(table);
  const now = getNow();
  const rec = {
    ...record,
    id: record.id !== undefined ? Number(record.id) : nextMobileId(),
    branch_id: BRANCH_SCOPED.includes(table) ? (Number(record.branch_id) || Number(branchId) || 1) : record.branch_id,
    created_at: record.created_at || now,
    updated_at: now
  };
  const idx = rows.findIndex((r) => Number(r.id) === rec.id);
  if (idx !== -1) rows[idx] = { ...rows[idx], ...rec };
  else rows.push(rec);
  setRawTable(table, rows);
  if (queueForSync) {
    enqueueOp(table, rec.id, rec.branch_id || 1, rec, false);
  }
  return rec;
}

// Calculate exact contact balance matching Desktop POS logic
export function calculateContactBalance(contactId, movements = null) {
  const list = movements || getRawTable('account_movements');
  let balance = 0;
  for (let i = 0; i < list.length; i++) {
    const m = list[i];
    if (Number(m.contact_id) !== Number(contactId)) continue;
    const amt = Number(m.amount) || 0;
    if (m.direction === 'debit') balance += amt;
    else if (m.direction === 'credit') balance -= amt;
  }
  return balance;
}

export function getAllBalancesMap(branchId = null) {
  const list = getTable('account_movements', branchId);
  const map = Object.create(null);
  for (let i = 0; i < list.length; i++) {
    const m = list[i];
    const cid = m.contact_id;
    const amt = Number(m.amount) || 0;
    if (!map[cid]) map[cid] = 0;
    if (m.direction === 'debit') map[cid] += amt;
    else if (m.direction === 'credit') map[cid] -= amt;
  }
  return map;
}

export function calculateTreasuryBalance(branchId = null) {
  const list = getTable('treasury_movements', branchId);
  let bal = 0;
  for (let i = 0; i < list.length; i++) {
    const m = list[i];
    const amt = Number(m.amount) || 0;
    if (m.type === 'income' || m.type === 'capital' || m.type === 'sale') bal += amt;
    else if (m.type === 'expense' || m.type === 'purchase' || m.type === 'withdrawal') bal -= amt;
  }
  return bal;
}

export function getNextInvoiceNumber(prefix = 'PUR', branchId = null) {
  const invoices = getTable('invoices', branchId).filter((inv) =>
    String(inv.invoice_number || '').startsWith(prefix + '-')
  );
  const d = new Date();
  const ym = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}`;
  const seq = invoices.length + 1;
  return `${prefix}-${ym}-${String(seq).padStart(4, '0')}`;
}

export function clearAllLocalData() {
  SYNC_TABLES.forEach((t) => localStorage.removeItem(STORAGE_PREFIX + t));
  localStorage.removeItem(QUEUE_KEY);
  localStorage.removeItem(LAST_PULL_KEY);
  saveSession(null);
}

// Resolve any offline queued data:image/webp images -> uploaded Supabase URLs before pushing
async function uploadPendingImagesInOp(op) {
  if (op.table_name !== 'items' || !op.data || !Array.isArray(op.data.images)) return op;
  const imgs = op.data.images;
  const hasDataUrl = imgs.some((u) => typeof u === 'string' && u.startsWith('data:image/'));
  if (!hasDataUrl) return op;

  const uploaded = [];
  for (const img of imgs) {
    if (typeof img === 'string' && img.startsWith('data:image/')) {
      const blob = await dataUrlToBlob(img);
      const url = await uploadMobileWebP(blob, op.record_id);
      uploaded.push(url);
    } else if (img) {
      uploaded.push(img);
    }
  }
  const updatedData = { ...op.data, images: uploaded };
  // Persist uploaded URLs locally so thumbnails stay fast & never re-upload
  const allItems = getRawTable('items');
  const idx = allItems.findIndex((i) => Number(i.id) === Number(op.record_id));
  if (idx !== -1) {
    allItems[idx] = { ...allItems[idx], images: uploaded };
    setRawTable('items', allItems);
  }
  return { ...op, data: updatedData };
}

let isSyncingNow = false;
export async function syncWithServer(token) {
  if (!token || isSyncingNow || !navigator.onLine) {
    return { skipped: true, pending: getQueue().length };
  }
  isSyncingNow = true;
  try {
    // 1. Push local offline queue first (uploading any compressed WebP photos)
    let queue = getQueue();
    if (queue.length > 0) {
      const prepared = [];
      for (const op of queue) {
        prepared.push(await uploadPendingImagesInOp(op));
      }
      await mobilePushBatch(token, prepared);
      // Clear only the pushed ops
      const pushedKeys = new Set(prepared.map((o) => o.key + '@' + o.updated_at));
      const remaining = getQueue().filter((o) => !pushedKeys.has(o.key + '@' + o.updated_at));
      saveQueue(remaining);
    }

    // 2. Pull latest server deltas (from Desktop POS or other mobile devices)
    const since = localStorage.getItem(LAST_PULL_KEY) || null;
    const pullRes = await mobilePull(token, since);
    if (pullRes && pullRes.ok && Array.isArray(pullRes.records)) {
      const grouped = Object.create(null);
      for (const rec of pullRes.records) {
        if (!SYNC_TABLES.includes(rec.table_name)) continue;
        if (!grouped[rec.table_name]) grouped[rec.table_name] = [];
        grouped[rec.table_name].push(rec);
      }

      for (const table of Object.keys(grouped)) {
        const list = getRawTable(table);
        const byId = new Map(list.map((r) => [Number(r.id), r]));
        for (const rec of grouped[table]) {
          const id = Number(rec.record_id);
          if (rec.is_deleted && !APPEND_ONLY.includes(table)) {
            byId.delete(id);
            continue;
          }
          const incoming = { ...(rec.data || {}), id, updated_at: rec.updated_at };
          const existing = byId.get(id);
          if (!existing) {
            byId.set(id, incoming);
          } else {
            const eTs = existing.updated_at ? new Date(existing.updated_at).getTime() : 0;
            const iTs = incoming.updated_at ? new Date(incoming.updated_at).getTime() : Date.now();
            if (iTs >= eTs) byId.set(id, { ...existing, ...incoming });
          }
        }
        setRawTable(table, Array.from(byId.values()));
      }

      if (pullRes.server_time) {
        localStorage.setItem(LAST_PULL_KEY, pullRes.server_time);
      }
      if (pullRes.user) {
        const sess = getSession();
        if (sess) saveSession({ ...sess, user: pullRes.user });
      }
    }

    return { ok: true, pending: getQueue().length, pulled: pullRes?.records?.length || 0 };
  } catch (err) {
    return { ok: false, error: err.message, status: err.status, pending: getQueue().length };
  } finally {
    isSyncingNow = false;
  }
}
