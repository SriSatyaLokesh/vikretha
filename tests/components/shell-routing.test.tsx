import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { axe } from 'vitest-axe';
import { setShopConfigForTesting } from '@/lib/config';
import { resolvePermissions } from '@/lib/rbac';

const { getDocMock, setDocMock, sendPasswordResetEmailMock, signInWithEmailAndPasswordMock } = vi.hoisted(() => ({
  getDocMock: vi.fn(),
  setDocMock: vi.fn(async () => undefined),
  sendPasswordResetEmailMock: vi.fn(async () => undefined),
  signInWithEmailAndPasswordMock: vi.fn(),
}));

vi.mock('firebase/firestore', () => ({
  getFirestore: vi.fn(() => ({})),
  initializeFirestore: vi.fn(() => ({})),
  persistentLocalCache: vi.fn(() => ({})),
  persistentMultipleTabManager: vi.fn(() => ({})),
  doc: vi.fn((_db, ...segments: string[]) => ({ path: segments.join('/') })),
  getDoc: getDocMock,
  setDoc: setDocMock,
  serverTimestamp: vi.fn(() => 'SERVER_TIMESTAMP'),
}));

vi.mock('firebase/auth', () => ({
  getAuth: vi.fn(() => ({})),
  sendPasswordResetEmail: sendPasswordResetEmailMock,
  signInWithEmailAndPassword: signInWithEmailAndPasswordMock,
  createUserWithEmailAndPassword: vi.fn(),
}));

import { AppShell } from '@/components/layout/AppShell';
import { AuthPage } from '@/pages/AuthPage';
import { UnauthorizedPage } from '@/pages/UnauthorizedPage';

describe('Task 5: Responsive AppShell, AuthPage & UnauthorizedPage parity', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setShopConfigForTesting({
      FIREBASE_CONFIG: {
        apiKey: 'AIzaSyCoCUb_y1EOaZ87rS6idIsCCwsFUdXIVAY',
        authDomain: 'vikretha.firebaseapp.com',
        projectId: 'vikretha',
        storageBucket: 'vikretha.firebasestorage.app',
        messagingSenderId: '123',
        appId: '1:123:web:abc',
      },
      SHOP_ID: 'shop_001',
      SHOP_NAME: 'Sumukha Static',
    });
  });

  it('filters navigation items by RBAC and includes accessible skip link', async () => {
    const cashierRbac = resolvePermissions(
      { authorized_emails: ['c@shop.com'], staff_roles: { 'c@shop.com': 'cashier' } },
      'c@shop.com',
    );

    const { container } = render(
      <MemoryRouter initialEntries={['/billing']}>
        <AppShell
          rbac={cashierRbac}
          shopName="Sumukha Mart"
          isOnline
          onSignOut={vi.fn()}
          onNavigate={vi.fn()}
          activeRoute="billing"
        >
          <h1>New Sale</h1>
        </AppShell>
      </MemoryRouter>,
    );

    expect(screen.getByRole('link', { name: /Skip to main content/i })).toHaveAttribute('href', '#main-content');
    expect(screen.getAllByRole('button', { name: /New Sale/i }).length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: /^Settings$/i })).not.toBeInTheDocument();
    expect(await axe(container)).toHaveNoViolations();
  });

  it('renders live receiptLogoUrl and shopName in AppShell when configured', () => {
    const ownerRbac = resolvePermissions(
      { authorized_emails: ['o@shop.com'], staff_roles: { 'o@shop.com': 'owner' } },
      'o@shop.com',
    );

    render(
      <AppShell
        rbac={ownerRbac}
        shopName="Live Sumukha"
        logoUrl="https://cdn.example.com/logo.png"
        isOnline
        onSignOut={vi.fn()}
        onNavigate={vi.fn()}
        activeRoute="dashboard"
      >
        <div>Body</div>
      </AppShell>,
    );

    const logoImg = screen.getByRole('img', { name: 'Live Sumukha' });
    expect(logoImg).toHaveAttribute('src', 'https://cdn.example.com/logo.png');
    expect(screen.getAllByText('Live Sumukha').length).toBeGreaterThan(0);
  });

  it('supports UnauthorizedPage request_access check and Request Access submission', async () => {
    const user = userEvent.setup();
    getDocMock.mockResolvedValueOnce({ exists: () => false });

    render(
      <UnauthorizedPage
        email="NewStaff@Shop.com"
        uid="uid-123"
        shopId="shop_001"
        shopName="Sumukha Mart"
        accessMode="request_access"
        onSignOut={vi.fn()}
      />,
    );

    const requestBtn = await screen.findByRole('button', { name: 'Request Access' });
    await user.click(requestBtn);

    await waitFor(() => {
      expect(setDocMock).toHaveBeenCalledWith(
        { path: 'shops/shop_001/access_requests/newstaff@shop.com' },
        {
          email: 'newstaff@shop.com',
          uid: 'uid-123',
          requestedAt: 'SERVER_TIMESTAMP',
        },
      );
    });
    expect(
      await screen.findByText(/Your access request has been sent\. Please wait for the shop owner to approve it\./i),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Request Access' })).not.toBeInTheDocument();
  });

  it('shows invite-only guidance on UnauthorizedPage when accessMode is invite_only', () => {
    render(
      <UnauthorizedPage
        email="staff@shop.com"
        uid="uid-999"
        shopId="shop_001"
        shopName="Sumukha Mart"
        accessMode="invite_only"
        onSignOut={vi.fn()}
      />,
    );

    expect(
      screen.getByText(/Please check with owner\/supervisor to grant permission to your email\./i),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Request Access' })).not.toBeInTheDocument();
  });

  it('renders live branding, GitHub link, Resend Email, and network/disabled error mapping on AuthPage', async () => {
    const user = userEvent.setup();
    getDocMock.mockResolvedValueOnce({
      exists: () => true,
      data: () => ({
        shopName: 'Sumukha Superstore',
        receiptLogoUrl: 'https://cdn.example.com/brand.png',
        loginTagline: 'Fast counter<br><span>Zero clutter</span><script>alert(1)</script>',
        loginDesc: 'Custom shop description',
        loginFeatures: 'Feature Alpha\n\nFeature Beta\n',
      }),
    });

    render(<AuthPage />);

    expect(await screen.findByText(/Sign in to Sumukha Superstore/i)).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Sumukha Superstore' })).toHaveAttribute(
      'src',
      'https://cdn.example.com/brand.png',
    );
    expect(screen.getByText('Custom shop description')).toBeInTheDocument();
    expect(screen.getByText('Feature Alpha')).toBeInTheDocument();
    expect(screen.getByText('Feature Beta')).toBeInTheDocument();
    expect(screen.queryByText(/alert\(1\)/)).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Vikretha' })).toHaveAttribute(
      'href',
      'https://github.com/SriSatyaLokesh/vikretha',
    );

    signInWithEmailAndPasswordMock.mockRejectedValueOnce({ code: 'auth/network-request-failed' });
    await user.type(screen.getByLabelText('Email'), 'staff@shop.com');
    await user.type(screen.getByLabelText('Password'), 'secret123');
    await user.click(screen.getByRole('button', { name: 'Sign In' }));
    expect(await screen.findByText(/No internet connection/i)).toBeInTheDocument();

    signInWithEmailAndPasswordMock.mockRejectedValueOnce({ code: 'auth/user-disabled' });
    await user.click(screen.getByRole('button', { name: 'Sign In' }));
    expect(await screen.findByText(/This account has been disabled/i)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Forgot password\?/i }));
    await user.click(screen.getByRole('button', { name: 'Send Reset Email' }));
    expect(await screen.findByRole('button', { name: 'Resend Email' })).toBeInTheDocument();
  });
});
