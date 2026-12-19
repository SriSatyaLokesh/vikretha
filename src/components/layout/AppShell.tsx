import { useState, type ReactNode } from 'react';
import {
  BarChart3,
  Keyboard,
  LayoutDashboard,
  LogOut,
  Moon,
  MoreHorizontal,
  Package,
  PlusCircle,
  Search,
  Settings,
  Shield,
  Store,
  Sun,
  Users,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { can, canAccessRoute, ROLE_META, type RBACContext } from '@/lib/rbac';
import { hasOpenDialog, isElementVisible, useHotkeys } from '@/lib/shortcuts';
import { cn } from '@/lib/utils';
import { useTheme } from '@/components/theme/ThemeProvider';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { CommandPalette } from './CommandPalette';
import { ShortcutHelpDialog } from './ShortcutHelpDialog';

export interface AppShellProps {
  rbac: RBACContext;
  shopName: string;
  logoUrl?: string;
  isOnline: boolean;
  activeRoute: string;
  onNavigate: (route: string) => void;
  onSignOut: () => void;
  children: ReactNode;
}

const NAV_ITEMS = [
  { id: 'dashboard', label: 'Dashboard', shortLabel: 'Home', shortcut: '1', icon: LayoutDashboard },
  { id: 'billing', label: 'New Sale', shortLabel: 'Bill', shortcut: '2', icon: PlusCircle },
  { id: 'inventory', label: 'Inventory', shortLabel: 'Stock', shortcut: '3', icon: Package },
  { id: 'customers', label: 'Customers', shortLabel: 'Cust.', shortcut: '4', icon: Users },
  { id: 'reports', label: 'Reports', shortLabel: 'Reports', shortcut: '5', icon: BarChart3 },
  { id: 'settings', label: 'Settings', shortLabel: 'Settings', shortcut: '6', icon: Settings },
] as const;

const SEARCH_INPUT_SELECTOR =
  '[data-search-focus="true"], #product-search, #inv-search, #rpt-search, #cust-search, input[type="search"], input[aria-label*="Search" i]';

function findVisibleSearchInput(): HTMLInputElement | null {
  if (typeof document === 'undefined') return null;
  const candidates = Array.from(document.querySelectorAll<HTMLInputElement>(SEARCH_INPUT_SELECTOR));
  return candidates.find((el) => !el.disabled && isElementVisible(el)) || null;
}

function isSearchInput(el: Element | null): el is HTMLInputElement {
  if (!(el instanceof HTMLInputElement)) return false;
  if (el.type === 'search') return true;
  if (el.dataset.searchFocus === 'true') return true;
  if (el.id.toLowerCase().includes('search')) return true;
  if ((el.getAttribute('aria-label') || '').toLowerCase().includes('search')) return true;
  if ((el.getAttribute('placeholder') || '').toLowerCase().includes('search')) return true;
  return false;
}

function clearAndBlurSearchInput(input: HTMLInputElement): void {
  if (input.value) {
    const nativeSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
    if (nativeSetter) {
      nativeSetter.call(input, '');
    } else {
      input.value = '';
    }
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }
  input.blur();
}

function findVisibleShortcutAddButton(): HTMLButtonElement | null {
  if (typeof document === 'undefined') return null;
  const candidates = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-shortcut-add="true"]'));
  return candidates.find((btn) => !btn.disabled && isElementVisible(btn)) || null;
}

function findDialogPrimaryButton(): HTMLButtonElement | null {
  if (typeof document === 'undefined') return null;
  const dialogs = Array.from(document.querySelectorAll<HTMLElement>('[role="dialog"]'));
  const topDialog = dialogs[dialogs.length - 1];
  if (!topDialog) return null;
  const btn = topDialog.querySelector<HTMLButtonElement>('[data-dialog-primary="true"]:not([disabled])');
  return btn && isElementVisible(btn) ? btn : null;
}

export function AppShell({
  rbac,
  shopName,
  logoUrl,
  isOnline,
  activeRoute,
  onNavigate,
  onSignOut,
  children,
}: AppShellProps) {
  const { dark, toggleDark } = useTheme();
  const [cmdOpen, setCmdOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);

  const visibleNav = NAV_ITEMS.filter((item) => canAccessRoute(rbac, item.id));
  const showAdminShortcut = canAccessRoute(rbac, 'adminSettings');
  const mobilePrimary = visibleNav.slice(0, 4);
  const mobileExtra = visibleNav.slice(4);
  const roleLabel = rbac.role ? ROLE_META[rbac.role].shortLabel : 'Staff';
  const canViewCustomers = can(rbac, 'customers.view');

  const focusPrimarySearch = () => {
    const input = findVisibleSearchInput();
    if (!input) return;
    input.focus();
    if (typeof input.select === 'function') input.select();
  };

  useHotkeys([
    {
      key: '?',
      shift: true,
      handler: () => setHelpOpen((prev) => !prev),
    },
    {
      key: 'F2',
      shift: false,
      when: () => Boolean(findVisibleSearchInput()),
      handler: focusPrimarySearch,
    },
    {
      key: '/',
      shift: false,
      when: () => Boolean(findVisibleSearchInput()),
      handler: focusPrimarySearch,
    },
    {
      key: 'Escape',
      allowInInput: true,
      when: () => !hasOpenDialog() && isSearchInput(document.activeElement),
      handler: () => {
        if (isSearchInput(document.activeElement)) {
          clearAndBlurSearchInput(document.activeElement);
        }
      },
    },
    {
      key: 'Enter',
      ctrlOrMeta: true,
      allowInInput: true,
      allowInDialog: true,
      when: () => hasOpenDialog() && Boolean(findDialogPrimaryButton()),
      handler: () => {
        findDialogPrimaryButton()?.click();
      },
    },
    {
      key: 'c',
      code: 'KeyC',
      alt: true,
      allowInInput: true,
      enabled: canViewCustomers,
      handler: () => onNavigate('customers'),
    },
    {
      key: 'n',
      code: 'KeyN',
      alt: true,
      allowInInput: true,
      when: () => Boolean(findVisibleShortcutAddButton()),
      handler: () => findVisibleShortcutAddButton()?.click(),
    },
    {
      key: 'a',
      code: 'KeyA',
      alt: true,
      allowInInput: true,
      when: () => Boolean(findVisibleShortcutAddButton()),
      handler: () => findVisibleShortcutAddButton()?.click(),
    },
    ...visibleNav.map((item) => ({
      key: item.shortcut,
      code: `Digit${item.shortcut}`,
      alt: true,
      allowInInput: true,
      when: () => {
        if (hasOpenDialog()) return false;
        const idxNum = Number(item.shortcut);
        if (
          activeRoute === 'billing' &&
          idxNum >= 1 &&
          idxNum <= 5 &&
          Boolean(document.querySelector('[data-product-card="true"]'))
        ) {
          return false;
        }
        return true;
      },
      handler: () => onNavigate(item.id),
    })),
  ]);

  return (
    <div className="flex min-h-dvh w-full bg-background text-foreground">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-50 focus:rounded-lg focus:bg-primary focus:px-4 focus:py-2.5 focus:text-sm focus:font-semibold focus:text-primary-foreground"
      >
        Skip to main content
      </a>

      {/* Tablet Rail (sm..lg) & Desktop Sidebar (lg+) */}
      <aside
        aria-label="Primary navigation"
        className="no-print sticky top-0 hidden h-dvh shrink-0 flex-col border-r border-border bg-sidebar text-sidebar-foreground sm:flex sm:w-20 lg:w-64"
      >
        <div className="flex h-16 items-center gap-3 border-b border-border px-4">
          {logoUrl ? (
            <img src={logoUrl} alt={shopName} className="size-9 shrink-0 rounded-lg object-cover" />
          ) : (
            <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-sidebar-primary font-bold text-sidebar-primary-foreground">
              <Store className="size-5" aria-hidden="true" />
            </span>
          )}
          <div className="hidden min-w-0 flex-col lg:flex">
            <span className="truncate font-semibold tracking-tight">{shopName}</span>
            <span className="truncate text-xs text-sidebar-muted">{roleLabel}</span>
          </div>
        </div>

        <nav className="flex flex-1 flex-col gap-1.5 overflow-y-auto p-3">
          {visibleNav.map((item) => {
            const Icon = item.icon;
            const isActive = activeRoute === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onNavigate(item.id)}
                aria-label={item.label}
                aria-current={isActive ? 'page' : undefined}
                className={cn(
                  'flex min-h-11 w-full cursor-pointer items-center justify-center gap-3 rounded-xl px-3 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-ring lg:justify-start',
                  isActive
                    ? 'bg-sidebar-primary text-sidebar-primary-foreground'
                    : 'text-sidebar-foreground/85 hover:bg-sidebar-foreground/8 hover:text-sidebar-foreground',
                )}
              >
                <Icon className="size-5 shrink-0" />
                <span className="hidden flex-1 text-left lg:inline">{item.label}</span>
                <kbd
                  className={cn(
                    'hidden rounded px-1.5 py-0.5 text-[10px] font-semibold lg:inline',
                    isActive
                      ? 'bg-sidebar-primary-foreground/18 text-sidebar-primary-foreground'
                      : 'bg-sidebar-foreground/10 text-sidebar-muted',
                  )}
                >
                  Alt+{item.shortcut}
                </kbd>
              </button>
            );
          })}

          {showAdminShortcut && (
            <button
              type="button"
              onClick={() => onNavigate('adminSettings')}
              aria-label="Staff & RBAC"
              aria-current={activeRoute === 'adminSettings' ? 'page' : undefined}
              className={cn(
                'mt-2 flex min-h-11 w-full cursor-pointer items-center justify-center gap-3 rounded-xl px-3 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-ring lg:justify-start',
                activeRoute === 'adminSettings'
                  ? 'bg-sidebar-primary text-sidebar-primary-foreground'
                  : 'text-sidebar-foreground/85 hover:bg-sidebar-foreground/8 hover:text-sidebar-foreground',
              )}
            >
              <Shield className="size-5 shrink-0" />
              <span className="hidden flex-1 text-left lg:inline">Staff &amp; RBAC</span>
            </button>
          )}
        </nav>

        <div className="flex flex-col gap-2 border-t border-border p-3">
          <div className="hidden items-center justify-between px-2 text-xs text-sidebar-muted lg:flex">
            <span className="inline-flex items-center gap-1.5">
              {isOnline ? (
                <Wifi className="size-3.5 text-status-success-fg" />
              ) : (
                <WifiOff className="size-3.5 text-status-warning-fg" />
              )}
              {isOnline ? 'Synced' : 'Offline queue'}
            </span>
            <span className="truncate max-w-[115px]">{rbac.email}</span>
          </div>
          <button
            type="button"
            onClick={onSignOut}
            aria-label="Sign out"
            className="flex min-h-11 w-full cursor-pointer items-center justify-center gap-3 rounded-xl px-3 text-sm font-medium text-sidebar-foreground/85 hover:bg-sidebar-foreground/8 hover:text-sidebar-foreground focus-visible:outline-2 focus-visible:outline-ring lg:justify-start"
          >
            <LogOut className="size-5 shrink-0" />
            <span className="hidden lg:inline">Sign Out</span>
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="no-print sticky top-0 z-30 flex h-14 items-center justify-between gap-2 border-b border-border bg-card px-4 sm:h-16 sm:px-6">
          <div className="flex min-w-0 items-center gap-2.5">
            {logoUrl ? (
              <img src={logoUrl} alt="" aria-hidden="true" className="size-7 shrink-0 rounded-md object-cover sm:hidden" />
            ) : (
              <Store className="size-4 shrink-0 text-primary sm:hidden" aria-hidden="true" />
            )}
            <span className="truncate text-base font-bold tracking-tight text-card-foreground sm:hidden">
              {shopName}
            </span>
            <Badge variant={isOnline ? 'success' : 'warning'} className="sm:hidden">
              {isOnline ? 'Online' : 'Offline'}
            </Badge>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setCmdOpen(true)}
              className="hidden gap-2 text-muted-foreground sm:inline-flex"
            >
              <Search className="size-3.5" />
              <span>Quick jump...</span>
              <kbd className="rounded bg-muted px-1.5 py-0.5 text-[10px] font-semibold">Ctrl+K</kbd>
            </Button>
          </div>

          <div className="flex items-center gap-1.5">
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label="Keyboard shortcuts"
              onClick={() => setHelpOpen(true)}
              className="hidden sm:inline-flex"
            >
              <Keyboard className="size-4" />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label={dark ? 'Switch to light mode' : 'Switch to dark mode'}
              onClick={toggleDark}
            >
              {dark ? <Sun className="size-4" /> : <Moon className="size-4" />}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label="Sign out"
              onClick={onSignOut}
              className="sm:hidden"
            >
              <LogOut className="size-4" />
            </Button>
          </div>
        </header>

        <main id="main-content" tabIndex={-1} className="flex-1 pb-24 focus:outline-none sm:pb-8">
          <div className="mx-auto w-full max-w-[1600px] p-4 sm:p-6">{children}</div>
        </main>
      </div>

      {/* Mobile Bottom Navigation (<640px) */}
      <nav
        aria-label="Mobile navigation"
        className="no-print fixed inset-x-0 bottom-0 z-30 flex items-center justify-around border-t border-border bg-card px-1 pt-1.5 pb-[max(0.5rem,env(safe-area-inset-bottom))] sm:hidden"
      >
        {mobilePrimary.map((item) => {
          const Icon = item.icon;
          const isActive = activeRoute === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onNavigate(item.id)}
              aria-current={isActive ? 'page' : undefined}
              className={cn(
                'flex min-h-11 min-w-14 flex-col items-center justify-center gap-0.5 rounded-lg px-2 py-1 text-[11px] font-medium focus-visible:outline-2 focus-visible:outline-ring',
                isActive ? 'text-primary font-semibold' : 'text-muted-foreground',
              )}
            >
              <Icon className="size-5" />
              <span>{item.shortLabel}</span>
            </button>
          );
        })}

        {(mobileExtra.length > 0 || showAdminShortcut) && (
          <Popover open={moreOpen} onOpenChange={setMoreOpen}>
            <PopoverTrigger asChild>
              <button
                type="button"
                aria-label="More navigation"
                aria-expanded={moreOpen}
                className="flex min-h-11 min-w-14 flex-col items-center justify-center gap-0.5 rounded-lg px-2 py-1 text-[11px] font-medium text-muted-foreground focus-visible:outline-2 focus-visible:outline-ring"
              >
                <MoreHorizontal className="size-5" />
                <span>More</span>
              </button>
            </PopoverTrigger>
            <PopoverContent align="end" className="w-52 p-1.5">
              <div className="flex flex-col gap-1">
                {mobileExtra.map((item) => {
                  const Icon = item.icon;
                  return (
                    <Button
                      key={item.id}
                      type="button"
                      variant={activeRoute === item.id ? 'default' : 'ghost'}
                      className="justify-start"
                      onClick={() => {
                        setMoreOpen(false);
                        onNavigate(item.id);
                      }}
                    >
                      <Icon className="size-4" />
                      {item.label}
                    </Button>
                  );
                })}
                {showAdminShortcut && (
                  <Button
                    type="button"
                    variant={activeRoute === 'adminSettings' ? 'default' : 'ghost'}
                    className="justify-start"
                    onClick={() => {
                      setMoreOpen(false);
                      onNavigate('adminSettings');
                    }}
                  >
                    <Shield className="size-4" />
                    Staff &amp; RBAC
                  </Button>
                )}
              </div>
            </PopoverContent>
          </Popover>
        )}
      </nav>

      <CommandPalette rbac={rbac} onNavigate={onNavigate} open={cmdOpen} onOpenChange={setCmdOpen} />
      <ShortcutHelpDialog open={helpOpen} onOpenChange={setHelpOpen} />
    </div>
  );
}
