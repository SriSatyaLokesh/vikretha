import { Component, lazy, Suspense, useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { onAuthStateChanged, signOut, type User } from 'firebase/auth';
import { doc, getDoc, serverTimestamp, setDoc } from 'firebase/firestore';
import { HashRouter, Navigate, Route, Routes, useLocation, useNavigate, useParams } from 'react-router-dom';
import { toast, Toaster } from 'sonner';
import { isFirebaseConfigValid, type ShopConfig, type ThemeId } from '@/lib/config';
import { applyThemeToDom, getFirebaseAuth, getFirebaseDb, initFirebase } from '@/lib/firebase';
import {
  can,
  canAccessRoute,
  clearRBACCache,
  getDefaultRoute,
  normalizeEmail,
  resolvePermissions,
  setCurrentRBACConfig,
  type RBACContext,
} from '@/lib/rbac';
import { ShopConfigProvider, useShopConfig, type ShopDocConfig } from '@/lib/shop-context';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { SetupRequired } from '@/components/common/SetupRequired';
import { AppShell } from '@/components/layout/AppShell';
import { ThemeProvider, useTheme } from '@/components/theme/ThemeProvider';
import { AuthPage } from '@/pages/AuthPage';
import { UnauthorizedPage } from '@/pages/UnauthorizedPage';

const DashboardPage = lazy(() => import('@/pages/DashboardPage').then((m) => ({ default: m.DashboardPage })));
const BillingPage = lazy(() => import('@/pages/BillingPage').then((m) => ({ default: m.BillingPage })));
const InventoryPage = lazy(() => import('@/pages/InventoryPage').then((m) => ({ default: m.InventoryPage })));
const CustomersPage = lazy(() => import('@/pages/CustomersPage').then((m) => ({ default: m.CustomersPage })));
const ReportsPage = lazy(() => import('@/pages/ReportsPage').then((m) => ({ default: m.ReportsPage })));
const ReceiptPage = lazy(() => import('@/pages/ReceiptPage').then((m) => ({ default: m.ReceiptPage })));
const SettingsPage = lazy(() => import('@/pages/SettingsPage').then((m) => ({ default: m.SettingsPage })));
const AdminSettingsPage = lazy(() =>
  import('@/pages/AdminSettingsPage').then((m) => ({ default: m.AdminSettingsPage })),
);

const ROUTE_TITLES: Record<string, string> = {
  dashboard: 'Dashboard',
  billing: 'New Sale',
  inventory: 'Inventory',
  customers: 'Customers',
  reports: 'Reports',
  settings: 'Settings',
  receipt: 'Receipt',
  adminSettings: 'Admin Settings',
};

async function fetchShopConfigWithBootstrapRetry(shopId: string): Promise<ShopDocConfig | null> {
  const configRef = doc(getFirebaseDb(), 'shops', shopId, 'config', 'main');
  let snap = await getDoc(configRef);
  if (!snap.exists()) {
    // Allow first-time Create Account bootstrapShopConfig() to finish writing
    await new Promise((r) => setTimeout(r, 700));
    snap = await getDoc(configRef);
  }
  return snap.exists() ? (snap.data() as ShopDocConfig) : null;
}

function upsertStaffProfile(shopId: string, user: User, normalizedEmail: string) {
  if (!shopId || !normalizedEmail) return;
  setDoc(
    doc(getFirebaseDb(), 'shops', shopId, 'staff_profiles', normalizedEmail),
    {
      uid: user.uid || '',
      email: normalizedEmail,
      status: 'active',
      lastLoginAt: serverTimestamp(),
    },
    { merge: true },
  ).catch(() => {});
}

class RouteErrorBoundary extends Component<{ children: ReactNode }, { hasError: boolean }> {
  state = { hasError: false };
  static getDerivedStateFromError() {
    return { hasError: true };
  }
  render() {
    if (this.state.hasError) {
      return (
        <div className="mx-auto flex max-w-md flex-col items-center gap-3 p-8 text-center">
          <h2 className="text-lg font-semibold">Something went wrong</h2>
          <p className="text-sm text-muted-foreground">Try reloading this screen or returning to the home page.</p>
          <Button type="button" onClick={() => this.setState({ hasError: false })}>
            Retry
          </Button>
        </div>
      );
    }
    return this.props.children;
  }
}

function RouteLoader() {
  return (
    <div className="flex flex-col gap-4">
      <Skeleton className="h-8 w-48" />
      <Skeleton className="h-64 w-full" />
    </div>
  );
}

function GuardedRoute({
  allowed,
  fallbackRoute,
  children,
}: {
  allowed: boolean;
  fallbackRoute: string;
  children: ReactNode;
}) {
  const location = useLocation();
  const warnedPathRef = useRef<string | null>(null);

  useEffect(() => {
    if (!allowed && warnedPathRef.current !== location.pathname) {
      warnedPathRef.current = location.pathname;
      toast.warning('You do not have permission to access that page.');
    } else if (allowed) {
      warnedPathRef.current = null;
    }
  }, [allowed, location.pathname]);

  if (!allowed) {
    return <Navigate to={`/${fallbackRoute}`} replace />;
  }
  return <>{children}</>;
}

function TabbedGuardedRoute({
  rbac,
  route,
  fallbackRoute,
  children,
}: {
  rbac: RBACContext;
  route: 'inventory' | 'reports';
  fallbackRoute: string;
  children: ReactNode;
}) {
  const { tab } = useParams<{ tab?: string }>();
  const allowed = canAccessRoute(rbac, route, tab ?? null);
  return (
    <GuardedRoute allowed={allowed} fallbackRoute={fallbackRoute}>
      {children}
    </GuardedRoute>
  );
}

function AuthenticatedShell({
  config,
  rbac,
  isOnline,
  onSignOut,
}: {
  config: ShopConfig;
  rbac: RBACContext;
  isOnline: boolean;
  onSignOut: () => void;
}) {
  const navigate = useNavigate();
  const location = useLocation();
  const { shopName, logoUrl } = useShopConfig();
  const defaultRoute = getDefaultRoute(rbac);
  const activeRoute = location.pathname.replace(/^\//, '').split('/')[0] || defaultRoute;
  const displayShopName = shopName || config.SHOP_NAME;
  const displayLogoUrl = logoUrl || config.LOGO_URL;

  useEffect(() => {
    const titlePrefix = ROUTE_TITLES[activeRoute];
    document.title = titlePrefix ? `${titlePrefix} — ${displayShopName}` : displayShopName;
  }, [activeRoute, displayShopName]);

  return (
    <AppShell
      rbac={rbac}
      shopName={displayShopName}
      logoUrl={displayLogoUrl}
      isOnline={isOnline}
      activeRoute={activeRoute}
      onNavigate={(route) => navigate(`/${route}`)}
      onSignOut={onSignOut}
    >
      <RouteErrorBoundary>
        <Suspense fallback={<RouteLoader />}>
          <Routes>
            <Route
              path="/dashboard"
              element={
                <GuardedRoute allowed={canAccessRoute(rbac, 'dashboard')} fallbackRoute={defaultRoute}>
                  <DashboardPage rbac={rbac} />
                </GuardedRoute>
              }
            />
            <Route
              path="/billing"
              element={
                <GuardedRoute allowed={canAccessRoute(rbac, 'billing')} fallbackRoute={defaultRoute}>
                  <BillingPage rbac={rbac} />
                </GuardedRoute>
              }
            />
            <Route
              path="/inventory"
              element={
                <GuardedRoute allowed={canAccessRoute(rbac, 'inventory')} fallbackRoute={defaultRoute}>
                  <InventoryPage rbac={rbac} />
                </GuardedRoute>
              }
            />
            <Route
              path="/inventory/:tab"
              element={
                <TabbedGuardedRoute rbac={rbac} route="inventory" fallbackRoute={defaultRoute}>
                  <InventoryPage rbac={rbac} />
                </TabbedGuardedRoute>
              }
            />
            <Route
              path="/customers"
              element={
                <GuardedRoute allowed={canAccessRoute(rbac, 'customers')} fallbackRoute={defaultRoute}>
                  <CustomersPage rbac={rbac} />
                </GuardedRoute>
              }
            />
            <Route
              path="/customers/:customerId"
              element={
                <GuardedRoute allowed={canAccessRoute(rbac, 'customers')} fallbackRoute={defaultRoute}>
                  <CustomersPage rbac={rbac} />
                </GuardedRoute>
              }
            />
            <Route
              path="/reports"
              element={
                <GuardedRoute allowed={canAccessRoute(rbac, 'reports')} fallbackRoute={defaultRoute}>
                  <ReportsPage rbac={rbac} />
                </GuardedRoute>
              }
            />
            <Route
              path="/reports/customers/:customerId"
              element={
                <GuardedRoute allowed={can(rbac, 'customers.view')} fallbackRoute={defaultRoute}>
                  <ReportsPage rbac={rbac} />
                </GuardedRoute>
              }
            />
            <Route
              path="/reports/:tab"
              element={
                <TabbedGuardedRoute rbac={rbac} route="reports" fallbackRoute={defaultRoute}>
                  <ReportsPage rbac={rbac} />
                </TabbedGuardedRoute>
              }
            />
            <Route
              path="/receipt"
              element={
                <GuardedRoute allowed={canAccessRoute(rbac, 'receipt')} fallbackRoute={defaultRoute}>
                  <ReceiptPage rbac={rbac} />
                </GuardedRoute>
              }
            />
            <Route
              path="/receipt/:saleId"
              element={
                <GuardedRoute allowed={canAccessRoute(rbac, 'receipt')} fallbackRoute={defaultRoute}>
                  <ReceiptPage rbac={rbac} />
                </GuardedRoute>
              }
            />
            <Route
              path="/settings"
              element={
                <GuardedRoute allowed={canAccessRoute(rbac, 'settings')} fallbackRoute={defaultRoute}>
                  <SettingsPage rbac={rbac} />
                </GuardedRoute>
              }
            />
            <Route
              path="/settings/:tab"
              element={
                <GuardedRoute allowed={canAccessRoute(rbac, 'settings')} fallbackRoute={defaultRoute}>
                  <SettingsPage rbac={rbac} />
                </GuardedRoute>
              }
            />
            <Route
              path="/adminSettings"
              element={
                <GuardedRoute allowed={canAccessRoute(rbac, 'adminSettings')} fallbackRoute={defaultRoute}>
                  <AdminSettingsPage />
                </GuardedRoute>
              }
            />
            <Route
              path="/no-access"
              element={
                <div className="mx-auto max-w-md rounded-xl border border-border bg-card p-6 text-center">
                  <h1 className="text-lg font-semibold">No Screen Permissions</h1>
                  <p className="mt-2 text-sm text-muted-foreground">
                    Your account has no enabled modules. Ask the shop owner to update your permissions.
                  </p>
                </div>
              }
            />
            <Route path="*" element={<Navigate to={`/${defaultRoute}`} replace />} />
          </Routes>
        </Suspense>
      </RouteErrorBoundary>
    </AppShell>
  );
}

function AppContent({ config }: { config: ShopConfig }) {
  const { setTheme } = useTheme();
  const { shopName, accessMode, setShopDoc } = useShopConfig();
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [rbac, setRbac] = useState<RBACContext>(() => resolvePermissions(null, ''));
  const [isOnline, setIsOnline] = useState(() => (typeof navigator !== 'undefined' ? navigator.onLine : true));

  const applyLoadedShopDoc = useCallback(
    (docData: ShopDocConfig | null, targetUser: User) => {
      const normalizedEmail = normalizeEmail(targetUser.email);
      const resolvedRbac = setCurrentRBACConfig(docData, normalizedEmail);
      const fallbackDark = localStorage.getItem('vk_dark') === 'true';
      const fallbackTheme = (localStorage.getItem('vk_theme') as ThemeId | null) || config.COLOR_THEME;
      const theme = (docData?.theme as ThemeId | undefined) || fallbackTheme;
      localStorage.setItem('vk_theme', theme);
      applyThemeToDom(theme, fallbackDark);
      setTheme(theme);
      setShopDoc(docData || {});
      setRbac(resolvedRbac);
      if (resolvedRbac.role && normalizedEmail) {
        upsertStaffProfile(config.SHOP_ID, targetUser, normalizedEmail);
      }
      return resolvedRbac;
    },
    [config.COLOR_THEME, config.SHOP_ID, setShopDoc, setTheme],
  );

  const syncSignedInUser = useCallback(async () => {
    const authUser = getFirebaseAuth().currentUser;
    if (!authUser) return;
    const docData = await fetchShopConfigWithBootstrapRetry(config.SHOP_ID);
    applyLoadedShopDoc(docData, authUser);
  }, [applyLoadedShopDoc, config.SHOP_ID]);

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  useEffect(() => {
    if (!isFirebaseConfigValid(config.FIREBASE_CONFIG) || !config.SHOP_ID) {
      setAuthReady(true);
      return;
    }

    initFirebase(config);
    const auth = getFirebaseAuth();
    let cancelled = false;

    const unsub = onAuthStateChanged(auth, async (nextUser) => {
      if (!nextUser) {
        clearRBACCache();
        if (!cancelled) {
          setShopDoc({});
          setUser(null);
          setRbac(resolvePermissions(null, ''));
          setAuthReady(true);
        }
        return;
      }

      if (!cancelled) setAuthReady(false);
      try {
        const docData = await fetchShopConfigWithBootstrapRetry(config.SHOP_ID);
        if (!cancelled) {
          applyLoadedShopDoc(docData, nextUser);
          setUser(nextUser);
        }
      } catch {
        if (!cancelled) {
          setShopDoc({});
          setRbac(resolvePermissions(null, nextUser.email || ''));
          setUser(nextUser);
        }
      } finally {
        if (!cancelled) setAuthReady(true);
      }
    });

    return () => {
      cancelled = true;
      unsub();
    };
  }, [applyLoadedShopDoc, config, setShopDoc]);

  if (!isFirebaseConfigValid(config.FIREBASE_CONFIG)) {
    return <SetupRequired missingField="FIREBASE_CONFIG" />;
  }
  if (!config.SHOP_ID) {
    return <SetupRequired missingField="SHOP_ID" />;
  }

  if (!authReady) {
    return (
      <main className="flex min-h-dvh items-center justify-center bg-background p-6">
        <div className="w-full max-w-md">
          <RouteLoader />
        </div>
      </main>
    );
  }

  async function handleSignOut() {
    clearRBACCache();
    setShopDoc({});
    await signOut(getFirebaseAuth());
    window.location.hash = '';
  }

  if (!user) {
    return <AuthPage onAccountBootstrapped={syncSignedInUser} />;
  }

  if (!rbac.role) {
    return (
      <UnauthorizedPage
        email={user.email || ''}
        uid={user.uid || ''}
        shopId={config.SHOP_ID}
        shopName={shopName || config.SHOP_NAME}
        accessMode={accessMode}
        onSignOut={() => void handleSignOut()}
      />
    );
  }

  return (
    <HashRouter>
      <AuthenticatedShell config={config} rbac={rbac} isOnline={isOnline} onSignOut={() => void handleSignOut()} />
    </HashRouter>
  );
}

export function App({ config }: { config: ShopConfig }) {
  return (
    <ThemeProvider>
      <ShopConfigProvider staticConfig={config}>
        <AppContent config={config} />
      </ShopConfigProvider>
      <Toaster richColors position="top-right" />
    </ThemeProvider>
  );
}
