import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockState = vi.hoisted(() => {
  const setDoc = vi.fn().mockResolvedValue(undefined);
  const getDoc = vi.fn();
  const getDocs = vi.fn();
  const addDoc = vi.fn().mockResolvedValue({ id: 'new-cust-1' });
  const updateDoc = vi.fn().mockResolvedValue(undefined);
  const deleteDoc = vi.fn().mockResolvedValue(undefined);
  const batchSet = vi.fn();
  const batchCommit = vi.fn().mockResolvedValue(undefined);
  const writeBatch = vi.fn(() => ({ set: batchSet, commit: batchCommit }));
  return {
    setDoc,
    getDoc,
    getDocs,
    addDoc,
    updateDoc,
    deleteDoc,
    batchSet,
    batchCommit,
    writeBatch,
  };
});

vi.mock('firebase/firestore', () => ({
  addDoc: mockState.addDoc,
  collection: vi.fn((_db, ...segments: string[]) => ({ path: segments.join('/') })),
  deleteDoc: mockState.deleteDoc,
  doc: vi.fn((parentOrDb, ...segments: string[]) => {
    const base = parentOrDb && typeof parentOrDb === 'object' && 'path' in parentOrDb ? `${parentOrDb.path}/` : '';
    return { path: `${base}${segments.join('/')}` };
  }),
  getDoc: mockState.getDoc,
  getDocs: mockState.getDocs,
  increment: vi.fn((n: number) => ({ __increment: n })),
  limit: vi.fn((n: number) => ({ __limit: n })),
  query: vi.fn((...args: unknown[]) => ({ __query: args })),
  serverTimestamp: vi.fn(() => ({ __serverTimestamp: true })),
  setDoc: mockState.setDoc,
  updateDoc: mockState.updateDoc,
  where: vi.fn((...args: unknown[]) => ({ __where: args })),
  writeBatch: mockState.writeBatch,
}));

vi.mock('@/lib/firebase', () => ({
  getFirebaseDb: vi.fn(() => ({ __mockDb: true })),
}));

vi.mock('@/lib/config', () => ({
  getShopConfigSync: vi.fn(() => ({ SHOP_ID: 'test-shop' })),
}));

import {
  ensureAllCustomersBackfilled,
  findCustomerByPhone,
  isValidEmail,
  isValidPhone,
  normalizePhoneDigits,
  syncCustomerStatsFromBills,
  upsertCustomerOnSale,
  validateCustomerInput,
} from '@/lib/customers';

describe('Task 2: customer phone & input validation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('normalizes 12-digit 91-prefixed Indian phone numbers', () => {
    expect(normalizePhoneDigits('+91 98765 43210')).toBe('9876543210');
    expect(normalizePhoneDigits('9876543210')).toBe('9876543210');
  });

  it('validates phone, email, and GSTIN', () => {
    expect(isValidPhone('+919876543210')).toBe(true);
    expect(isValidPhone('123')).toBe(false);
    expect(isValidEmail('')).toBe(true);
    expect(isValidEmail('bad-email')).toBe(false);

    const invalidGst = validateCustomerInput({
      name: 'Ravi',
      phone: '9876543210',
      gstin: 'SHORT',
    });
    expect(invalidGst.valid).toBe(false);

    const validRes = validateCustomerInput({
      name: ' Ravi ',
      phone: '9876543210',
      gstin: '29abcde1234f1z5',
    });
    expect(validRes.valid).toBe(true);
    expect(validRes.cleaned?.gstin).toBe('29ABCDE1234F1Z5');
  });

  it('matches known customers by normalized phone digits', () => {
    const found = findCustomerByPhone(
      [{ id: 'c1', name: 'Asha', phone: '+91 9876543210', salesCount: 1, totalBilled: 100 }],
      '9876543210',
    );
    expect(found?.id).toBe('c1');
  });

  it('does not overwrite existing customer_phone_index name when sale name is empty', async () => {
    mockState.getDoc.mockResolvedValueOnce({
      exists: () => true,
      data: () => ({ customerId: 'cust-42', name: 'Saved Name' }),
    });

    await upsertCustomerOnSale({
      phone: '9876543210',
      name: '',
      total: 250,
      knownCustomers: [],
    });

    const indexCall = mockState.setDoc.mock.calls.find(
      (call) => String(call[0]?.path || '').includes('customer_phone_index'),
    );
    expect(indexCall).toBeDefined();
    expect(indexCall?.[1]).not.toHaveProperty('name');
    expect(indexCall?.[1]).toMatchObject({ customerId: 'cust-42' });
  });

  it('includes name in customer_phone_index when cleanName is provided on existing customer sale', async () => {
    await upsertCustomerOnSale({
      phone: '9876543210',
      name: 'Asha Devi',
      total: 500,
      knownCustomers: [{ id: 'c1', name: 'Asha', phone: '9876543210', salesCount: 1, totalBilled: 100 }],
    });

    const indexCall = mockState.setDoc.mock.calls.find(
      (call) => String(call[0]?.path || '').includes('customer_phone_index'),
    );
    expect(indexCall?.[1]).toMatchObject({ customerId: 'c1', name: 'Asha Devi' });
  });

  it('lazily syncs legacy customer stats from bills once', async () => {
    const cust = { id: 'c-legacy', name: 'Kiran', phone: '9876543210', salesCount: 0, totalBilled: 0 };
    const bills = [
      { data: () => ({ total: 300, timestamp: { seconds: 2000 } }) },
      { data: () => ({ total: 150, timestamp: { seconds: 1000 } }) },
    ];

    const res = await syncCustomerStatsFromBills(cust, bills);
    expect(res).toEqual({ salesCount: 2, totalBilled: 450 });
    expect(cust.salesCount).toBe(2);
    expect(cust.totalBilled).toBe(450);
    expect(mockState.setDoc).toHaveBeenCalled();

    // Subsequent call skips because salesCount > 0
    mockState.setDoc.mockClear();
    const skipped = await syncCustomerStatsFromBills(cust, bills);
    expect(skipped).toBeNull();
    expect(mockState.setDoc).not.toHaveBeenCalled();
  });

  it('backfills legacy customers from sales and handles Firestore errors gracefully', async () => {
    mockState.getDoc.mockResolvedValueOnce({ exists: () => false });
    mockState.getDocs.mockResolvedValueOnce({
      docs: [
        { data: () => ({ customer_id: 'c1', customer_phone: '9876543210', total: 400, timestamp: { seconds: 50 } }) },
      ],
    });

    const customers = [{ id: 'c1', name: 'Asha', phone: '9876543210', salesCount: 0, totalBilled: 0 }];
    const changed = await ensureAllCustomersBackfilled(customers, { force: true });
    expect(changed).toBe(true);
    expect(customers[0].salesCount).toBe(1);
    expect(customers[0].totalBilled).toBe(400);
    expect(mockState.batchCommit).toHaveBeenCalled();

    // Error / missing Firestore fallback
    mockState.getDoc.mockRejectedValueOnce(new Error('Permission denied'));
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const failedGracefully = await ensureAllCustomersBackfilled(
      [{ id: 'c2', name: 'B', phone: '9876500000', salesCount: 0, totalBilled: 0 }],
      { force: true },
    );
    expect(failedGracefully).toBe(false);
    warnSpy.mockRestore();
  });
});
