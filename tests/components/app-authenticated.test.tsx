import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { normalizeShopConfig } from '@/lib/config';

vi.mock('firebase/auth', () => ({
  getAuth: vi.fn(() => ({ currentUser: { email: 'owner@shop.com' } })),
  onAuthStateChanged: vi.fn((_auth, cb) => {
    void cb({ email: 'owner@shop.com' });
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
  doc: vi.fn(() => ({})),
  collection: vi.fn(() => ({})),
  query: vi.fn(() => ({})),
  where: vi.fn(() => ({})),
  getDoc: vi.fn(async () => ({
    exists: () => true,
    data: () => ({
      authorized_emails: ['owner@shop.com'],
      staff_roles: { 'owner@shop.com': 'owner' },
      theme: 'gold',
    }),
  })),
  getDocs: vi.fn(async () => ({ docs: [] })),
}));

import { App } from '@/App';

describe('Debug: App authenticated flow', () => {
  it('renders AppShell and DashboardPage after sign-in without crashing', async () => {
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
  });
});
