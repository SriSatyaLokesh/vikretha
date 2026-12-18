import { lazy, Suspense, useEffect, useState } from 'react';
import { onAuthStateChanged, signOut, type User } from 'firebase/auth';
import { HashRouter, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { Toaster } from 'sonner';
import { isFirebaseConfigValid, type ShopConfig } from '@/lib/config';
import { getFirebaseAuth, initFirebase, loadThemeFromFirestore } from '@/lib/firebase';
import {
  canAccessRoute,
  clearRBACCache,
  getCurrentRBAC,
  getDefaultRoute,
  resolvePermissions,
  type RBACContext,
} from '@/lib/rbac';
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

function RouteLoader() {
  return (
    <div className="flex flex-col gap-4">
      <Skeleton className="h-8 w-48" />
      <Skeleton className="h-64 w-full" />
    </div>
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
  const activeRoute = location.pathname.replace(/^\//, '').split('/')[0] || getDefaultRoute(rbac);
  const defaultRoute = getDefaultRoute(rbac);

  return (
    <AppShell
      rbac={rbac}
      shopName={config.SHOP_NAME}
      logoUrl={config.LOGO_URL}
      isOnline={isOnline}
      activeRoute={activeRoute}
      onNavigate={(route) => navigate(`/${route}`)}
      onSignOut={onSignOut}
    >
      <Suspense fallback={<RouteLoader />}>
        <Routes>
          <Route
            path="/dashboard"
            element={canAccessRoute(rbac, 'dashboard') ? <DashboardPage rbac={rbac} /> : <Navigate to={`/${defaultRoute}`} replace />}
          />
          <Route
            path="/billing"
            element={canAccessRoute(rbac, 'billing') ? <BillingPage rbac={rbac} /> : <Navigate to={`/${defaultRoute}`} replace />}
          />
          <Route
            path="/inventory"
            element={canAccessRoute(rbac, 'inventory') ? <InventoryPage rbac={rbac} /> : <Navigate to={`/${defaultRoute}`} replace />}
          />
          <Route
            path="/customers"
            element={canAccessRoute(rbac, 'customers') ? <CustomersPage /> : <Navigate to={`/${defaultRoute}`} replace />}
          />
          <Route
            path="/reports"
            element={canAccessRoute(rbac, 'reports') ? <ReportsPage rbac={rbac} /> : <Navigate to={`/${defaultRoute}`} replace />}
          />
          <Route
            path="/receipt/:saleId"
            element={canAccessRoute(rbac, 'receipt') ? <ReceiptPage /> : <Navigate to={`/${defaultRoute}`} replace />}
          />
          <Route
            path="/settings"
            element={canAccessRoute(rbac, 'settings') ? <SettingsPage rbac={rbac} /> : <Navigate to={`/${defaultRoute}`} replace />}
          />
          <Route
            path="/adminSettings"
            element={canAccessRoute(rbac, 'adminSettings') ? <AdminSettingsPage /> : <Navigate to={`/${defaultRoute}`} replace />}
          />
          <Route path="*" element={<Navigate to={`/${defaultRoute}`} replace />} />
        </Routes>
      </Suspense>
    </AppShell>
  );
}

function AppContent({ config }: { config: ShopConfig }) {
  const { setTheme } = useTheme();
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [rbac, setRbac] = useState<RBACContext>(() => resolvePermissions(null, ''));
  const [isOnline, setIsOnline] = useState(() => (typeof navigator !== 'undefined' ? navigator.onLine : true));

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

    return onAuthStateChanged(auth, async (nextUser) => {
      setUser(nextUser);
      if (!nextUser) {
        clearRBACCache();
        setRbac(resolvePermissions(null, ''));
        setAuthReady(true);
        return;
      }

      const [resolvedRbac, remoteTheme] = await Promise.all([
        getCurrentRBAC(true),
        loadThemeFromFirestore(),
      ]);
      setTheme(remoteTheme.theme);
      setRbac(resolvedRbac);
      setAuthReady(true);
    });
  }, [config, setTheme]);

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
    await signOut(getFirebaseAuth());
    window.location.hash = '';
  }

  if (!user) {
    return <AuthPage />;
  }

  if (!rbac.role) {
    return <UnauthorizedPage email={user.email || ''} shopName={config.SHOP_NAME} onSignOut={() => void handleSignOut()} />;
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
      <AppContent config={config} />
      <Toaster richColors position="top-right" />
    </ThemeProvider>
  );
}
