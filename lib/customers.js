/**
 * lib/customers.js — Plug-and-Play Customer Repository & Helpers
 *
 * Centralizes all customer Firestore operations, validation, phone matching,
 * checkout upserts, and bill history lookups so billing, customers, reports,
 * and receipt modules share a single clean interface.
 */
import { db } from './firebase-init.js';
import {
  collection, doc, getDoc, getDocs, addDoc, setDoc, updateDoc, deleteDoc,
  query, where, limit, increment, serverTimestamp, writeBatch
} from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js';
import { SHOP_ID } from '../shop.config.js';

export const CUSTOMER_FIELDS = ['name', 'phone', 'email', 'gstin', 'note'];

function _customersColl() {
  return collection(db, 'shops', SHOP_ID, 'customers');
}

function _salesColl() {
  return collection(db, 'shops', SHOP_ID, 'sales');
}

function _phoneIndexKey(phone) {
  return normalizePhoneDigits(phone) || normalizePhoneKey(phone);
}

function _phoneIndexRef(phone) {
  const key = _phoneIndexKey(phone);
  return key ? doc(db, 'shops', SHOP_ID, 'customer_phone_index', key) : null;
}

export function normalizePhoneDigits(phone) {
  const digits = String(phone || '').replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) return digits.slice(2);
  return digits;
}

export function normalizePhoneKey(phone) {
  return String(phone || '').trim().replace(/\s+/g, '');
}

export function isValidPhone(phone) {
  const raw = String(phone || '').trim();
  if (!raw) return false;
  return /^(?:\+91\s?)?[6-9]\d{9}$/.test(raw) || /^\d{10}$/.test(raw.replace(/\s+/g, ''));
}

export function isValidEmail(email) {
  const raw = String(email || '').trim();
  if (!raw) return true; // optional
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(raw);
}

export function validateCustomerInput({ name = '', phone = '', email = '', gstin = '', note = '' } = {}, { requirePhone = true } = {}) {
  const cleanName = String(name || '').trim();
  const cleanPhone = String(phone || '').trim();
  const cleanEmail = String(email || '').trim();
  const cleanGstin = String(gstin || '').trim().toUpperCase();
  const cleanNote = String(note || '').trim();

  if (!cleanName && !cleanPhone) {
    return { valid: false, error: 'Please enter a customer name or phone number.' };
  }
  if (requirePhone && !cleanPhone) {
    return { valid: false, error: 'Phone number is required.' };
  }
  if (cleanPhone && !isValidPhone(cleanPhone)) {
    return { valid: false, error: 'Phone must be 10 digits or +91XXXXXXXXXX.' };
  }
  if (!isValidEmail(cleanEmail)) {
    return { valid: false, error: 'Please enter a valid email address.' };
  }
  if (cleanGstin && !/^[0-9A-Z]{15}$/.test(cleanGstin)) {
    return { valid: false, error: 'GSTIN must be 15 alphanumeric characters.' };
  }

  return {
    valid: true,
    error: null,
    cleaned: {
      name: cleanName,
      phone: cleanPhone,
      email: cleanEmail,
      gstin: cleanGstin,
      note: cleanNote
    }
  };
}

export function normalizeCustomerDoc(docSnap) {
  const d = typeof docSnap.data === 'function' ? docSnap.data() : (docSnap || {});
  const id = docSnap.id || d.id || '';
  return {
    id,
    name: d.name || '',
    phone: d.phone || '',
    email: d.email || '',
    gstin: d.gstin || '',
    note: d.note || '',
    salesCount: Number(d.salesCount ?? 0),
    totalBilled: Number(d.totalBilled ?? 0),
    lastSaleAt: d.lastSaleAt || null,
    createdAt: d.createdAt || null,
    updatedAt: d.updatedAt || null
  };
}

export async function listCustomers() {
  const snap = await getDocs(_customersColl());
  return snap.docs.map(normalizeCustomerDoc);
}

export async function getCustomerById(customerId) {
  if (!customerId) return null;
  const snap = await getDoc(doc(_customersColl(), customerId));
  if (!snap.exists()) return null;
  return normalizeCustomerDoc(snap);
}

export function findCustomerByPhone(customers, phone) {
  const targetDigits = normalizePhoneDigits(phone);
  const rawTrim = String(phone || '').trim();
  if (!targetDigits && !rawTrim) return null;
  return (customers || []).find(c => {
    const cPhone = c.phone || c.id || '';
    if (rawTrim && cPhone === rawTrim) return true;
    return targetDigits && normalizePhoneDigits(cPhone) === targetDigits;
  }) || null;
}

export async function lookupCustomerByPhone(phone) {
  const raw = String(phone || '').trim();
  if (!raw) return null;
  try {
    const idxRef = _phoneIndexRef(raw);
    if (idxRef) {
      const idxSnap = await getDoc(idxRef);
      if (idxSnap.exists() && idxSnap.data()?.customerId) {
        const d = idxSnap.data();
        return { id: d.customerId, name: d.name || '', phone: raw };
      }
    }
  } catch (err) {
    console.warn('[Customers] lookupCustomerByPhone failed:', err?.code || err?.message || err);
  }
  return null;
}

export async function resolveCustomerIdByPhone(phone) {
  const raw = String(phone || '').trim();
  if (!raw) return null;
  try {
    const idxHit = await lookupCustomerByPhone(raw);
    if (idxHit?.id) return idxHit.id;
    const q = query(_customersColl(), where('phone', '==', raw), limit(1));
    const snap = await getDocs(q);
    if (!snap.empty) return snap.docs[0].id;
    const key = normalizePhoneKey(raw);
    if (key) {
      const legacySnap = await getDoc(doc(_customersColl(), key));
      if (legacySnap.exists()) return legacySnap.id;
    }
  } catch (_) {
    // Ignore permission errors for roles without customers.view
  }
  return null;
}

export async function createCustomer(data) {
  const payload = {
    name: String(data.name || '').trim(),
    phone: String(data.phone || '').trim(),
    email: String(data.email || '').trim(),
    gstin: String(data.gstin || '').trim().toUpperCase(),
    note: String(data.note || '').trim(),
    salesCount: Number(data.salesCount || 0),
    totalBilled: Number(data.totalBilled || 0),
    lastSaleAt: data.lastSaleAt || null,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp()
  };
  const ref = await addDoc(_customersColl(), payload);
  const idxRef = _phoneIndexRef(payload.phone);
  if (idxRef) {
    setDoc(idxRef, { customerId: ref.id, name: payload.name, updatedAt: serverTimestamp() }, { merge: true }).catch(() => {});
  }
  return { id: ref.id, ...payload };
}

export async function updateCustomer(customerId, data, prevPhone = '') {
  if (!customerId) throw new Error('Missing customer ID');
  const payload = {
    name: String(data.name || '').trim(),
    phone: String(data.phone || '').trim(),
    email: String(data.email || '').trim(),
    gstin: String(data.gstin || '').trim().toUpperCase(),
    note: String(data.note || '').trim(),
    updatedAt: serverTimestamp()
  };
  await updateDoc(doc(_customersColl(), customerId), payload);

  const oldKey = _phoneIndexKey(prevPhone);
  const newKey = _phoneIndexKey(payload.phone);
  if (oldKey && oldKey !== newKey) {
    deleteDoc(doc(db, 'shops', SHOP_ID, 'customer_phone_index', oldKey)).catch(() => {});
  }
  if (newKey) {
    setDoc(doc(db, 'shops', SHOP_ID, 'customer_phone_index', newKey), {
      customerId,
      name: payload.name,
      updatedAt: serverTimestamp()
    }, { merge: true }).catch(() => {});
  }
  return { id: customerId, ...payload };
}

export async function deleteCustomer(customerId, phone = '') {
  if (!customerId) throw new Error('Missing customer ID');
  await deleteDoc(doc(_customersColl(), customerId));
  const idxRef = _phoneIndexRef(phone);
  if (idxRef) {
    deleteDoc(idxRef).catch(() => {});
  }
}

/**
 * Upserts a customer contact during checkout.
 * - Matches existing customer by phone (in-memory, then single-doc customer_phone_index,
 *   then Firestore query if customers.view is enabled).
 * - Creates a new auto-ID document + phone index entry if no match exists.
 * - Atomically increments salesCount and totalBilled.
 */
export async function upsertCustomerOnSale({ phone, name, total = 0, knownCustomers = [] } = {}) {
  const cleanPhone = String(phone || '').trim();
  const cleanName = String(name || '').trim();
  const saleTotal = Number(total || 0);
  if (!cleanPhone) return null;

  let matched = findCustomerByPhone(knownCustomers, cleanPhone);
  let matchedId = matched?.id || null;

  if (!matchedId) {
    const idxRef = _phoneIndexRef(cleanPhone);
    if (idxRef) {
      try {
        const idxSnap = await getDoc(idxRef);
        if (idxSnap.exists() && idxSnap.data()?.customerId) {
          matchedId = idxSnap.data().customerId;
        }
      } catch (_) {
        // Ignore if index is unreadable
      }
    }
  }

  if (!matchedId) {
    try {
      const q = query(_customersColl(), where('phone', '==', cleanPhone), limit(1));
      const snap = await getDocs(q);
      if (!snap.empty) {
        matched = normalizeCustomerDoc(snap.docs[0]);
        matchedId = matched.id;
      } else {
        const legacyKey = normalizePhoneKey(cleanPhone);
        if (legacyKey) {
          const legacySnap = await getDoc(doc(_customersColl(), legacyKey));
          if (legacySnap.exists()) {
            matched = normalizeCustomerDoc(legacySnap);
            matchedId = matched.id;
          }
        }
      }
    } catch (_) {
      // Roles without customers.view cannot list/query /customers
    }
  }

  if (matchedId) {
    const updates = {
      phone: cleanPhone,
      lastSaleAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      salesCount: increment(1),
      totalBilled: increment(saleTotal)
    };
    if (cleanName) updates.name = cleanName;
    await setDoc(doc(_customersColl(), matchedId), updates, { merge: true });
    const idxRef = _phoneIndexRef(cleanPhone);
    if (idxRef) {
      const idxPayload = { customerId: matchedId, updatedAt: serverTimestamp() };
      if (cleanName) idxPayload.name = cleanName;
      setDoc(idxRef, idxPayload, { merge: true }).catch(() => {});
    }
    return {
      id: matchedId,
      name: cleanName || matched?.name || '',
      phone: cleanPhone
    };
  }

  const newDoc = {
    name: cleanName,
    phone: cleanPhone,
    email: '',
    gstin: '',
    note: '',
    salesCount: 1,
    totalBilled: saleTotal,
    lastSaleAt: serverTimestamp(),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp()
  };
  const ref = await addDoc(_customersColl(), newDoc);
  const idxRef = _phoneIndexRef(cleanPhone);
  if (idxRef) {
    setDoc(idxRef, { customerId: ref.id, name: cleanName, updatedAt: serverTimestamp() }, { merge: true }).catch(() => {});
  }
  return { id: ref.id, name: cleanName, phone: cleanPhone };
}

/**
 * Adjusts totalBilled on the linked customer when a past sale is amended.
 */
export async function adjustCustomerBilledTotal({ customerId = null, phone = null, delta = 0 } = {}) {
  const diff = Number(delta || 0);
  if (!diff) return;
  const targetId = customerId || (phone ? await resolveCustomerIdByPhone(phone) : null);
  if (!targetId) return;
  await updateDoc(doc(_customersColl(), targetId), {
    totalBilled: increment(diff),
    updatedAt: serverTimestamp()
  });
}

/**
 * Loads past bills for a customer (by customer_id and/or legacy customer_phone).
 * Deduplicates and sorts newest-first without requiring composite Firestore indexes.
 */
export async function getCustomerBills(customer, { max = 100 } = {}) {
  const queries = [];
  if (customer?.id) {
    queries.push(getDocs(query(_salesColl(), where('customer_id', '==', customer.id), limit(max))));
  }
  if (customer?.phone) {
    queries.push(getDocs(query(_salesColl(), where('customer_phone', '==', customer.phone), limit(max))));
  }
  if (queries.length === 0) return [];

  const snaps = await Promise.all(queries);
  const byId = new Map();
  for (const snap of snaps) {
    for (const d of snap.docs) {
      if (!byId.has(d.id)) byId.set(d.id, d);
    }
  }

  return Array.from(byId.values()).sort((a, b) => {
    const ta = a.data().timestamp?.seconds ?? 0;
    const tb = b.data().timestamp?.seconds ?? 0;
    return tb - ta;
  });
}

/**
 * Lazily persists salesCount, totalBilled, and phone index for legacy customer
 * docs that were created before counters existed. Runs at most once per customer.
 */
export async function syncCustomerStatsFromBills(cust, bills) {
  if (!cust?.id || !Array.isArray(bills) || bills.length === 0) return null;
  if (Number(cust.salesCount || 0) > 0) return null;

  const salesCount = bills.length;
  const totalBilled = bills.reduce((s, d) => s + Number(d.data().total || 0), 0);
  const latestSaleTs = bills[0]?.data()?.timestamp || null;

  const updates = {
    salesCount,
    totalBilled,
    updatedAt: serverTimestamp()
  };
  if (!cust.lastSaleAt && latestSaleTs) {
    updates.lastSaleAt = latestSaleTs;
  }

  await setDoc(doc(_customersColl(), cust.id), updates, { merge: true });
  const idxRef = _phoneIndexRef(cust.phone);
  if (idxRef) {
    setDoc(idxRef, { customerId: cust.id, name: cust.name || '', updatedAt: serverTimestamp() }, { merge: true }).catch(() => {});
  }

  cust.salesCount = salesCount;
  cust.totalBilled = totalBilled;
  if (!cust.lastSaleAt && latestSaleTs) cust.lastSaleAt = latestSaleTs;
  return { salesCount, totalBilled };
}

let _bulkBackfillChecked = false;

/**
 * @deprecated Temporary migration helper — scheduled for removal in a future release.
 * One-time browser-side backfill for all legacy customers.
 * Guarded by `shops/{SHOP_ID}/summary/customers_backfill` so `sales` is scanned
 * at most once across the entire shop, keeping Spark plan reads minimal.
 *
 * TODO(remove-future-release): Remove `ensureAllCustomersBackfilled` and its call sites
 * in `modules/customers.js` and `modules/reports.js` once all shops are migrated.
 */
export async function ensureAllCustomersBackfilled(customers) {
  if (_bulkBackfillChecked || !Array.isArray(customers) || customers.length === 0) {
    return false;
  }
  _bulkBackfillChecked = true;

  const markerRef = doc(db, 'shops', SHOP_ID, 'summary', 'customers_backfill');
  try {
    const markerSnap = await getDoc(markerRef);
    if (markerSnap.exists() && markerSnap.data()?.done && (markerSnap.data()?.version || 1) >= 2) {
      return false;
    }

    // Only scan sales if at least one customer has no recorded salesCount yet
    const needsSalesScan = customers.some(c => Number(c.salesCount || 0) === 0);
    if (!needsSalesScan) {
      // Still ensure customer_phone_index has `name` populated for cashier lookup
      let idxBatch = writeBatch(db);
      let idxOps = 0;
      for (const c of customers) {
        const digits = normalizePhoneDigits(c.phone || c.id) || normalizePhoneKey(c.phone || c.id);
        if (!digits) continue;
        idxBatch.set(doc(db, 'shops', SHOP_ID, 'customer_phone_index', digits), {
          customerId: c.id,
          name: c.name || '',
          updatedAt: serverTimestamp()
        }, { merge: true });
        idxOps += 1;
        if (idxOps >= 400) {
          await idxBatch.commit();
          idxBatch = writeBatch(db);
          idxOps = 0;
        }
      }
      idxBatch.set(markerRef, { done: true, version: 2, backfilledAt: serverTimestamp(), count: 0 }, { merge: true });
      await idxBatch.commit();
      return false;
    }

    const salesSnap = await getDocs(_salesColl());
    const statsById = new Map();
    const statsByDigits = new Map();

    for (const d of salesSnap.docs) {
      const s = d.data();
      const total = Number(s.total || 0);
      const ts = s.timestamp || null;
      if (s.customer_id) {
        const cur = statsById.get(s.customer_id) || { count: 0, billed: 0, lastSaleAt: null };
        cur.count += 1;
        cur.billed += total;
        if (!cur.lastSaleAt || (ts?.seconds ?? 0) > (cur.lastSaleAt?.seconds ?? 0)) cur.lastSaleAt = ts;
        statsById.set(s.customer_id, cur);
      }
      if (s.customer_phone) {
        const digits = normalizePhoneDigits(s.customer_phone) || normalizePhoneKey(s.customer_phone);
        if (digits) {
          const cur = statsByDigits.get(digits) || { count: 0, billed: 0, lastSaleAt: null };
          cur.count += 1;
          cur.billed += total;
          if (!cur.lastSaleAt || (ts?.seconds ?? 0) > (cur.lastSaleAt?.seconds ?? 0)) cur.lastSaleAt = ts;
          statsByDigits.set(digits, cur);
        }
      }
    }

    let batch = writeBatch(db);
    let ops = 0;
    let updatedCount = 0;

    const commitIfFull = async () => {
      if (ops >= 400) {
        await batch.commit();
        batch = writeBatch(db);
        ops = 0;
      }
    };

    for (const c of customers) {
      const digits = normalizePhoneDigits(c.phone || c.id) || normalizePhoneKey(c.phone || c.id);
      const fromId = statsById.get(c.id);
      const fromPhone = digits ? statsByDigits.get(digits) : null;
      const stats = fromId || fromPhone;

      if (stats && (Number(c.salesCount || 0) === 0 || Number(c.totalBilled || 0) === 0)) {
        const updates = {
          salesCount: stats.count,
          totalBilled: stats.billed,
          updatedAt: serverTimestamp()
        };
        if (!c.lastSaleAt && stats.lastSaleAt) {
          updates.lastSaleAt = stats.lastSaleAt;
          c.lastSaleAt = stats.lastSaleAt;
        }
        c.salesCount = stats.count;
        c.totalBilled = stats.billed;
        batch.set(doc(_customersColl(), c.id), updates, { merge: true });
        ops += 1;
        updatedCount += 1;
        await commitIfFull();
      }

      if (digits) {
        batch.set(doc(db, 'shops', SHOP_ID, 'customer_phone_index', digits), {
          customerId: c.id,
          name: c.name || '',
          updatedAt: serverTimestamp()
        }, { merge: true });
        ops += 1;
        await commitIfFull();
      }
    }

    batch.set(markerRef, { done: true, version: 2, backfilledAt: serverTimestamp(), count: updatedCount }, { merge: true });
    await batch.commit();
    return updatedCount > 0;
  } catch (err) {
    console.warn('[Customers] Bulk backfill skipped:', err);
    _bulkBackfillChecked = false;
    return false;
  }
}
