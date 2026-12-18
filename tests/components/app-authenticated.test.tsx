import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { normalizeShopConfig } from '@/lib/config';

const { setDocMock, serverTimestampMock } = vi.hoisted(() => ({
  setDocMock: vi.fn(async () => undefined),
  serverTimestampMock: vi.fn(() => 'SERVER_TIMESTAMP'),
}));

vi.mock('firebase/auth', () => ({
  getAuth: vi.fn(() => ({ currentUser: { uid: 'uid-owner', email: 'owner@shop.com' } })),
  onAuthStateChanged: vi.fn((_auth, cb) => {
    void cb({ uid: 'uid-owner', email: 'owner@shop.com' });
    return () => {};
  }),
  signOut: vi.fn(),
  signInWithEmailAndPassword: vi.fn(),
  createUserWithEmailAndPassword: vi.fn(),
  sendPasswordResetEmail: vi.fn(),
}));

vi.mock('firebase/firestore', () => ({
  getFirestore: vi.fn(() => ({})),
  initializeFirestore: vi.fn(() => ({})),
  persistentLocalCache: vi.fn(() => ({})),
  persistentMultipleTabManager: vi.fn(() => ({})),
  doc: vi.fn((_db, ...segments: string[]) => ({ path: segments.join('/') })),
  collection: vi.fn(() => ({})),
  query: vi.fn(() => ({})),
  where: vi.fn(() => ({})),
  orderBy: vi.fn(() => ({})),
  Timestamp: {
    fromDate: vi.fn((d: Date) => ({ toDate: () => d })),
  },
  onSnapshot: vi.fn((_ref, optsOrCb, maybeCb) => {
    const cb = typeof optsOrCb === 'function' ? optsOrCb : maybeCb;
    if (typeof cb === 'function') {
      cb({
        exists: () => false,
        data: () => ({}),
        metadata: { hasPendingWrites: false, fromCache: false },
      });
    }
    return () => {};
  }),
  getDoc: vi.fn(async () => ({
    exists: () => true,
    data: () => ({
      authorized_emails: ['owner@shop.com'],
      staff_roles: { 'owner@shop.com': 'owner' },
      theme: 'gold',
      shopName: 'Sumukha Live',
    }),
  })),
  getDocs: vi.fn(async () => ({ docs: [] })),
  setDoc: setDocMock,
  serverTimestamp: serverTimestampMock,
}));

import { App } from '@/App';

describe('Debug: App authenticated flow', () => {
  it('renders AppShell and DashboardPage after sign-in, upserts staff_profiles, and sets document.title', async () => {
    const cfg = normalizeShopConfig({
      FIREBASE_CONFIG: {
        apiKey: 'AIzaSyCoCUb_y1EOaZ87rS6idIsCCwsFUdXIVAY',
        authDomain: 'vikretha-8978b.firebaseapp.com',
        projectId: 'vikretha-8978b',
        storageBucket: 'vikretha-8978b.firebasestorage.app',
        messagingSenderId: '210720989974',
        appId: '1:210720989974:web:fd3869cde378f5c6936637',
      },
      SHOP_NAME: 'Vikretha',
      SHOP_ID: 'shop_001',
      COLOR_THEME: 'gold',
    });

    render(<App config={cfg} />);

    expect(await screen.findByRole('heading', { name: 'Dashboard' })).toBeInTheDocument();
    await waitFor(() => {
      expect(setDocMock).toHaveBeenCalledWith(
        { path: 'shops/shop_001/staff_profiles/owner@shop.com' },
        {
          uid: 'uid-owner',
          email: 'owner@shop.com',
          status: 'active',
          lastLoginAt: 'SERVER_TIMESTAMP',
        },
        { merge: true },
      );
    });
    expect(document.title).toBe('Dashboard — Sumukha Live');
  });
});
