import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  increment,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type DocumentSnapshot,
  type QueryDocumentSnapshot,
} from 'firebase/firestore';
import { getShopConfigSync } from './config';
import { getFirebaseDb } from './firebase';

export const CUSTOMER_FIELDS = ['name', 'phone', 'email', 'gstin', 'note'] as const;

export interface CustomerRecord {
  id: string;
  name: string;
  phone: string;
  email?: string;
  gstin?: string;
  note?: string;
  salesCount: number;
  totalBilled: number;
  lastSaleAt?: unknown;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface CustomerInput {
  name?: string;
  phone?: string;
  email?: string;
  gstin?: string;
  note?: string;
  salesCount?: number;
  totalBilled?: number;
  lastSaleAt?: unknown;
}

function shopId(): string {
  return getShopConfigSync().SHOP_ID;
}

function customersColl() {
  return collection(getFirebaseDb(), 'shops', shopId(), 'customers');
}

function salesColl() {
  return collection(getFirebaseDb(), 'shops', shopId(), 'sales');
}

function phoneIndexKey(phone: string | null | undefined): string {
  return normalizePhoneDigits(phone) || normalizePhoneKey(phone);
}

function phoneIndexRef(phone: string | null | undefined) {
  const key = phoneIndexKey(phone);
  return key ? doc(getFirebaseDb(), 'shops', shopId(), 'customer_phone_index', key) : null;
}

export function normalizePhoneDigits(phone: string | null | undefined): string {
  const digits = String(phone || '').replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) return digits.slice(2);
  return digits;
}

export function normalizePhoneKey(phone: string | null | undefined): string {
  return String(phone || '').trim().replace(/\s+/g, '');
}

export function isValidPhone(phone: string | null | undefined): boolean {
  const raw = String(phone || '').trim();
  if (!raw) return false;
  return /^(?:\+91\s?)?[6-9]\d{9}$/.test(raw) || /^\d{10}$/.test(raw.replace(/\s+/g, ''));
}

export function isValidEmail(email: string | null | undefined): boolean {
  const raw = String(email || '').trim();
  if (!raw) return true;
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(raw);
}

export function validateCustomerInput(
  { name = '', phone = '', email = '', gstin = '', note = '' }: CustomerInput = {},
  { requirePhone = true }: { requirePhone?: boolean } = {},
): {
  valid: boolean;
  error: string | null;
  cleaned?: { name: string; phone: string; email: string; gstin: string; note: string };
} {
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
      note: cleanNote,
    },
  };
}

export function normalizeCustomerDoc(
  docSnap: DocumentSnapshot | QueryDocumentSnapshot | (Record<string, unknown> & { id?: string }),
): CustomerRecord {
  const d =
    typeof (docSnap as DocumentSnapshot).data === 'function'
      ? ((docSnap as DocumentSnapshot).data() as Record<string, unknown>) || {}
      : (docSnap as Record<string, unknown>) || {};
  const id = String(docSnap.id || d.id || '');
  return {
    id,
    name: String(d.name || ''),
    phone: String(d.phone || ''),
    email: String(d.email || ''),
    gstin: String(d.gstin || ''),
    note: String(d.note || ''),
    salesCount: Number(d.salesCount ?? 0),
    totalBilled: Number(d.totalBilled ?? 0),
    lastSaleAt: d.lastSaleAt || null,
    createdAt: d.createdAt || null,
    updatedAt: d.updatedAt || null,
  };
}

export async function listCustomers(): Promise<CustomerRecord[]> {
  const snap = await getDocs(customersColl());
  return snap.docs.map(normalizeCustomerDoc);
}

export async function getCustomerById(customerId: string): Promise<CustomerRecord | null> {
  if (!customerId) return null;
  const snap = await getDoc(doc(customersColl(), customerId));
  if (!snap.exists()) return null;
  return normalizeCustomerDoc(snap);
}

export function findCustomerByPhone(
  customers: CustomerRecord[],
  phone: string | null | undefined,
): CustomerRecord | null {
  const targetDigits = normalizePhoneDigits(phone);
  const rawTrim = String(phone || '').trim();
  if (!targetDigits && !rawTrim) return null;
  return (
    (customers || []).find((c) => {
      const cPhone = c.phone || c.id || '';
      if (rawTrim && cPhone === rawTrim) return true;
      return Boolean(targetDigits && normalizePhoneDigits(cPhone) === targetDigits);
    }) || null
  );
}

export async function lookupCustomerByPhone(
  phone: string | null | undefined,
): Promise<{ id: string; name: string; phone: string } | null> {
  const raw = String(phone || '').trim();
  if (!raw) return null;
  try {
    const idxRef = phoneIndexRef(raw);
    if (idxRef) {
      const idxSnap = await getDoc(idxRef);
      if (idxSnap.exists() && idxSnap.data()?.customerId) {
        const d = idxSnap.data();
        return { id: String(d.customerId), name: String(d.name || ''), phone: raw };
      }
    }
  } catch (err) {
    console.warn('[Customers] lookupCustomerByPhone failed:', err);
  }
  return null;
}

export async function resolveCustomerIdByPhone(phone: string | null | undefined): Promise<string | null> {
  const raw = String(phone || '').trim();
  if (!raw) return null;
  try {
    const idxHit = await lookupCustomerByPhone(raw);
    if (idxHit?.id) return idxHit.id;
    const snap = await getDocs(query(customersColl(), where('phone', '==', raw), limit(1)));
    if (!snap.empty) return snap.docs[0].id;
    const key = normalizePhoneKey(raw);
    if (key) {
      const legacySnap = await getDoc(doc(customersColl(), key));
      if (legacySnap.exists()) return legacySnap.id;
    }
  } catch {
    // Ignore permission errors for roles without customers.view
  }
  return null;
}

export async function createCustomer(data: CustomerInput): Promise<CustomerRecord> {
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
    updatedAt: serverTimestamp(),
  };
  const ref = await addDoc(customersColl(), payload);
  const idxRef = phoneIndexRef(payload.phone);
  if (idxRef) {
    setDoc(idxRef, { customerId: ref.id, name: payload.name, updatedAt: serverTimestamp() }, { merge: true }).catch(
      () => {},
    );
  }
  return { id: ref.id, ...payload };
}

export async function updateCustomer(customerId: string, data: CustomerInput, prevPhone = '') {
  if (!customerId) throw new Error('Missing customer ID');
  const payload = {
    name: String(data.name || '').trim(),
    phone: String(data.phone || '').trim(),
    email: String(data.email || '').trim(),
    gstin: String(data.gstin || '').trim().toUpperCase(),
    note: String(data.note || '').trim(),
    updatedAt: serverTimestamp(),
  };
  await updateDoc(doc(customersColl(), customerId), payload);

  const oldKey = phoneIndexKey(prevPhone);
  const newKey = phoneIndexKey(payload.phone);
  if (oldKey && oldKey !== newKey) {
    deleteDoc(doc(getFirebaseDb(), 'shops', shopId(), 'customer_phone_index', oldKey)).catch(() => {});
  }
  if (newKey) {
    setDoc(
      doc(getFirebaseDb(), 'shops', shopId(), 'customer_phone_index', newKey),
      { customerId, name: payload.name, updatedAt: serverTimestamp() },
      { merge: true },
    ).catch(() => {});
  }
  return { id: customerId, ...payload };
}

export async function deleteCustomer(customerId: string, phone = ''): Promise<void> {
  if (!customerId) throw new Error('Missing customer ID');
  await deleteDoc(doc(customersColl(), customerId));
  const idxRef = phoneIndexRef(phone);
  if (idxRef) {
    deleteDoc(idxRef).catch(() => {});
  }
}

export async function upsertCustomerOnSale({
  phone,
  name,
  total = 0,
  knownCustomers = [],
}: {
  phone?: string;
  name?: string;
  total?: number;
  knownCustomers?: CustomerRecord[];
} = {}): Promise<{ id: string; name: string; phone: string } | null> {
  const cleanPhone = String(phone || '').trim();
  const cleanName = String(name || '').trim();
  const saleTotal = Number(total || 0);
  if (!cleanPhone) return null;

  const matched = findCustomerByPhone(knownCustomers, cleanPhone);
  let matchedId = matched?.id || null;

  if (!matchedId) {
    const idxRef = phoneIndexRef(cleanPhone);
    if (idxRef) {
      try {
        const idxSnap = await getDoc(idxRef);
        if (idxSnap.exists() && idxSnap.data()?.customerId) {
          matchedId = String(idxSnap.data()?.customerId);
        }
      } catch {
        // Ignore
      }
    }
  }

  if (!matchedId) {
    try {
      const snap = await getDocs(query(customersColl(), where('phone', '==', cleanPhone), limit(1)));
      if (!snap.empty) {
        matchedId = snap.docs[0].id;
      } else {
        const legacyKey = normalizePhoneKey(cleanPhone);
        if (legacyKey) {
          const legacySnap = await getDoc(doc(customersColl(), legacyKey));
          if (legacySnap.exists()) matchedId = legacySnap.id;
        }
      }
    } catch {
      // Ignore permission errors for cashier role
    }
  }

  if (matchedId) {
    const updates: Record<string, unknown> = {
      phone: cleanPhone,
      salesCount: increment(1),
      totalBilled: increment(saleTotal),
      lastSaleAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (cleanName) updates.name = cleanName;
    await setDoc(doc(customersColl(), matchedId), updates, { merge: true });
    const idxRef = phoneIndexRef(cleanPhone);
    if (idxRef) {
      const idxPayload: Record<string, unknown> = {
        customerId: matchedId,
        updatedAt: serverTimestamp(),
      };
      if (cleanName) idxPayload.name = cleanName;
      setDoc(idxRef, idxPayload, { merge: true }).catch(() => {});
    }
    return { id: matchedId, name: cleanName || matched?.name || '', phone: cleanPhone };
  }

  const ref = await addDoc(customersColl(), {
    name: cleanName,
    phone: cleanPhone,
    email: '',
    gstin: '',
    note: '',
    salesCount: 1,
    totalBilled: saleTotal,
    lastSaleAt: serverTimestamp(),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  const idxRef = phoneIndexRef(cleanPhone);
  if (idxRef) {
    setDoc(idxRef, { customerId: ref.id, name: cleanName, updatedAt: serverTimestamp() }, { merge: true }).catch(
      () => {},
    );
  }
  return { id: ref.id, name: cleanName, phone: cleanPhone };
}

export async function adjustCustomerBilledTotal({
  customerId = null,
  phone = null,
  delta = 0,
}: {
  customerId?: string | null;
  phone?: string | null;
  delta?: number;
} = {}): Promise<void> {
  const diff = Number(delta || 0);
  if (!diff) return;
  const targetId = customerId || (phone ? await resolveCustomerIdByPhone(phone) : null);
  if (!targetId) return;
  await updateDoc(doc(customersColl(), targetId), {
    totalBilled: increment(diff),
    updatedAt: serverTimestamp(),
  });
}

export async function getCustomerBills(
  customer: { id?: string; phone?: string } | null,
  { max = 100 }: { max?: number } = {},
) {
  const queries = [];
  if (customer?.id) {
    queries.push(getDocs(query(salesColl(), where('customer_id', '==', customer.id), limit(max))));
  }
  if (customer?.phone) {
    queries.push(getDocs(query(salesColl(), where('customer_phone', '==', customer.phone), limit(max))));
  }
  if (queries.length === 0) return [];

  const snaps = await Promise.all(queries);
  const byId = new Map<string, QueryDocumentSnapshot>();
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

export type CustomerBillLike =
  | QueryDocumentSnapshot
  | { data?: () => Record<string, unknown>; total?: number; timestamp?: unknown };

/**
 * Lazily persists salesCount, totalBilled, and phone index for legacy customer
 * docs created before counters existed. Runs at most once per customer.
 */
export async function syncCustomerStatsFromBills(
  cust: CustomerRecord | null | undefined,
  bills: CustomerBillLike[],
): Promise<{ salesCount: number; totalBilled: number } | null> {
  if (!cust?.id || !Array.isArray(bills) || bills.length === 0) return null;
  if (Number(cust.salesCount || 0) > 0) return null;

  const readBill = (b: CustomerBillLike): Record<string, unknown> => {
    if (b && typeof (b as QueryDocumentSnapshot).data === 'function') {
      return ((b as QueryDocumentSnapshot).data() as Record<string, unknown>) || {};
    }
    return (b as Record<string, unknown>) || {};
  };

  const salesCount = bills.length;
  const totalBilled = bills.reduce((sum, b) => sum + Number(readBill(b).total || 0), 0);
  const latestSaleTs = readBill(bills[0]).timestamp ?? null;

  const updates: Record<string, unknown> = {
    salesCount,
    totalBilled,
    updatedAt: serverTimestamp(),
  };
  if (!cust.lastSaleAt && latestSaleTs) {
    updates.lastSaleAt = latestSaleTs;
  }

  await setDoc(doc(customersColl(), cust.id), updates, { merge: true });
  const idxRef = phoneIndexRef(cust.phone);
  if (idxRef) {
    setDoc(idxRef, { customerId: cust.id, name: cust.name || '', updatedAt: serverTimestamp() }, { merge: true }).catch(
      () => {},
    );
  }

  cust.salesCount = salesCount;
  cust.totalBilled = totalBilled;
  if (!cust.lastSaleAt && latestSaleTs) {
    cust.lastSaleAt = latestSaleTs;
  }
  return { salesCount, totalBilled };
}

let _bulkBackfillChecked = false;

/**
 * One-time browser-side backfill for legacy customers guarded by
 * `shops/{SHOP_ID}/summary/customers_backfill`.
 */
export async function ensureAllCustomersBackfilled(
  customers: CustomerRecord[],
  options: { force?: boolean } = {},
): Promise<boolean> {
  if ((!options.force && _bulkBackfillChecked) || !Array.isArray(customers) || customers.length === 0) {
    return false;
  }
  _bulkBackfillChecked = true;

  try {
    if (typeof writeBatch !== 'function') {
      _bulkBackfillChecked = false;
      return false;
    }

    const db = getFirebaseDb();
    const markerRef = doc(db, 'shops', shopId(), 'summary', 'customers_backfill');
    const markerSnap = await getDoc(markerRef);
    const markerData = markerSnap.exists() ? (markerSnap.data() as Record<string, unknown>) : null;
    if (markerData?.done && Number(markerData.version || 1) >= 2) {
      return false;
    }

    const needsSalesScan = customers.some((c) => Number(c.salesCount || 0) === 0);
    if (!needsSalesScan) {
      let idxBatch = writeBatch(db);
      let idxOps = 0;
      for (const c of customers) {
        const digits = normalizePhoneDigits(c.phone || c.id) || normalizePhoneKey(c.phone || c.id);
        if (!digits) continue;
        idxBatch.set(
          doc(db, 'shops', shopId(), 'customer_phone_index', digits),
          {
            customerId: c.id,
            name: c.name || '',
            updatedAt: serverTimestamp(),
          },
          { merge: true },
        );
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

    const salesSnap = await getDocs(salesColl());
    const statsById = new Map<string, { count: number; billed: number; lastSaleAt: unknown }>();
    const statsByDigits = new Map<string, { count: number; billed: number; lastSaleAt: unknown }>();

    const tsSeconds = (ts: unknown): number => {
      if (!ts || typeof ts !== 'object') return 0;
      return Number((ts as { seconds?: number }).seconds ?? 0);
    };

    for (const d of salesSnap.docs) {
      const s = (typeof d.data === 'function' ? d.data() : {}) as Record<string, unknown>;
      const total = Number(s.total || 0);
      const ts = s.timestamp || null;
      if (typeof s.customer_id === 'string' && s.customer_id) {
        const cur = statsById.get(s.customer_id) || { count: 0, billed: 0, lastSaleAt: null };
        cur.count += 1;
        cur.billed += total;
        if (!cur.lastSaleAt || tsSeconds(ts) > tsSeconds(cur.lastSaleAt)) cur.lastSaleAt = ts;
        statsById.set(s.customer_id, cur);
      }
      if (typeof s.customer_phone === 'string' && s.customer_phone) {
        const digits = normalizePhoneDigits(s.customer_phone) || normalizePhoneKey(s.customer_phone);
        if (digits) {
          const cur = statsByDigits.get(digits) || { count: 0, billed: 0, lastSaleAt: null };
          cur.count += 1;
          cur.billed += total;
          if (!cur.lastSaleAt || tsSeconds(ts) > tsSeconds(cur.lastSaleAt)) cur.lastSaleAt = ts;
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
        const updates: Record<string, unknown> = {
          salesCount: stats.count,
          totalBilled: stats.billed,
          updatedAt: serverTimestamp(),
        };
        if (!c.lastSaleAt && stats.lastSaleAt) {
          updates.lastSaleAt = stats.lastSaleAt;
          c.lastSaleAt = stats.lastSaleAt;
        }
        c.salesCount = stats.count;
        c.totalBilled = stats.billed;
        batch.set(doc(customersColl(), c.id), updates, { merge: true });
        ops += 1;
        updatedCount += 1;
        await commitIfFull();
      }

      if (digits) {
        batch.set(
          doc(db, 'shops', shopId(), 'customer_phone_index', digits),
          {
            customerId: c.id,
            name: c.name || '',
            updatedAt: serverTimestamp(),
          },
          { merge: true },
        );
        ops += 1;
        await commitIfFull();
      }
    }

    batch.set(
      markerRef,
      { done: true, version: 2, backfilledAt: serverTimestamp(), count: updatedCount },
      { merge: true },
    );
    await batch.commit();
    return updatedCount > 0;
  } catch (err) {
    console.warn('[Customers] Bulk backfill skipped:', err);
    _bulkBackfillChecked = false;
    return false;
  }
}
