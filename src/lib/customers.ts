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
      setDoc(
        idxRef,
        { customerId: matchedId, name: cleanName || matched?.name || '', updatedAt: serverTimestamp() },
        { merge: true },
      ).catch(() => {});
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
