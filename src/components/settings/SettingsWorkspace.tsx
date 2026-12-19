import { useEffect, useState } from 'react';
import { Check, Moon, Shield, Sun } from 'lucide-react';
import { toast } from 'sonner';
import { DEFAULT_THEME_PALETTES, type ThemeId } from '@/lib/config';
import {
  PERMISSIONS,
  ROLE_META,
  can,
  type AssignableRole,
  type PermissionKey,
  type RBACContext,
} from '@/lib/rbac';
import type { ShopDocConfig } from '@/lib/shop-context';
import { THEME_TOKENS } from '@/lib/themes';
import { cn } from '@/lib/utils';
import { useTheme } from '@/components/theme/ThemeProvider';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  RolePermissionsEditor,
  StaffAccessPanel,
  type AccessRequestRecord,
  type StaffProfileRecord,
} from '@/components/settings/StaffAndRbacSection';

export type OwnerSettingsTab = 'shop' | 'branding' | 'staff' | 'roles';
export type ViewerSettingsTab = 'permissions' | 'roster';

export interface SettingsWorkspaceProps {
  shopName: string;
  userEmail: string;
  userRole: string;
  isOwner?: boolean;
  rbac?: RBACContext;
  activeTab?: string;
  onTabChange?: (tab: string) => void;
  configDoc?: ShopDocConfig;
  staffProfiles?: Record<string, StaffProfileRecord>;
  pendingRequests?: AccessRequestRecord[];
  onOpenAdmin?: () => void;
  onSaveTheme?: (themeId: ThemeId) => Promise<void> | void;
  onSaveShopIdentity?: (shopName: string) => Promise<void> | void;
  onSaveGstDefaults?: (purchaseGstPct: number, sellingGstPct: number) => Promise<void> | void;
  onSaveAccessMode?: (accessMode: 'invite_only' | 'request_access') => Promise<void> | void;
  onSaveKaathaSettings?: (settings: {
    kaathaEnabled: boolean;
    kaathaRequirePhone: boolean;
    kaathaRequireNote: boolean;
  }) => Promise<void> | void;
  onSaveReceiptBranding?: (logoUrl: string, receiptFooter: string) => Promise<void> | void;
  onSaveLoginBranding?: (tagline: string, desc: string, features: string) => Promise<void> | void;
  onAddStaff?: (email: string, role: AssignableRole) => Promise<void> | void;
  onRemoveStaff?: (email: string) => Promise<void> | void;
  onChangeRole?: (email: string, role: AssignableRole) => Promise<void> | void;
  onToggleRolePermission?: (role: AssignableRole, key: PermissionKey, value: boolean) => Promise<void> | void;
  onResetRoleDefaults?: (role: AssignableRole) => Promise<void> | void;
  onSaveUserOverrides?: (
    email: string,
    overrides: Partial<Record<PermissionKey, boolean>>,
  ) => Promise<void> | void;
  onClearUserOverrides?: (email: string) => Promise<void> | void;
  onApproveRequest?: (email: string, role: AssignableRole) => Promise<void> | void;
  onDismissRequest?: (email: string) => Promise<void> | void;
}

const TEXTAREA_CLASS =
  'w-full rounded-lg border border-input bg-card px-3 py-2 text-sm text-card-foreground placeholder:text-muted-foreground focus-visible:outline-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-50';

const OWNER_TABS: readonly OwnerSettingsTab[] = ['shop', 'branding', 'staff', 'roles'];
const VIEWER_TABS: readonly ViewerSettingsTab[] = ['permissions', 'roster'];

export function SettingsWorkspace({
  shopName,
  userEmail,
  userRole,
  isOwner: isOwnerProp,
  rbac,
  activeTab: controlledTab,
  onTabChange,
  configDoc = {},
  staffProfiles = {},
  pendingRequests = [],
  onOpenAdmin,
  onSaveTheme,
  onSaveShopIdentity,
  onSaveGstDefaults,
  onSaveAccessMode,
  onSaveKaathaSettings,
  onSaveReceiptBranding,
  onSaveLoginBranding,
  onAddStaff,
  onRemoveStaff,
  onChangeRole,
  onToggleRolePermission,
  onResetRoleDefaults,
  onSaveUserOverrides,
  onClearUserOverrides,
  onApproveRequest,
  onDismissRequest,
}: SettingsWorkspaceProps) {
  const { theme, dark, setTheme, setDark } = useTheme();
  const isOwner = isOwnerProp ?? (rbac ? rbac.role === 'owner' : userRole.toLowerCase() === 'owner');

  const [uncontrolledTab, setUncontrolledTab] = useState<string>(() =>
    isOwner ? 'branding' : 'permissions',
  );

  const currentTab = controlledTab
    ? isOwner
      ? OWNER_TABS.includes(controlledTab as OwnerSettingsTab)
        ? controlledTab
        : 'shop'
      : VIEWER_TABS.includes(controlledTab as ViewerSettingsTab)
        ? controlledTab
        : 'permissions'
    : uncontrolledTab;

  function handleTabChange(next: string) {
    if (!controlledTab) setUncontrolledTab(next);
    onTabChange?.(next);
  }

  // Owner config local form state synced with configDoc / shopName
  const [shopNameInput, setShopNameInput] = useState(configDoc.shopName || shopName || '');
  const [purchaseGstInput, setPurchaseGstInput] = useState(String(configDoc.purchaseGstPct ?? 5));
  const [sellingGstInput, setSellingGstInput] = useState(String(configDoc.sellingGstPct ?? 5));
  const [accessModeInput, setAccessModeInput] = useState<'invite_only' | 'request_access'>(
    configDoc.accessMode === 'request_access' ? 'request_access' : 'invite_only',
  );
  const [kaathaEnabledInput, setKaathaEnabledInput] = useState(Boolean(configDoc.kaathaEnabled));
  const [kaathaRequirePhoneInput, setKaathaRequirePhoneInput] = useState(Boolean(configDoc.kaathaRequirePhone));
  const [kaathaRequireNoteInput, setKaathaRequireNoteInput] = useState(Boolean(configDoc.kaathaRequireNote));
  const [logoUrlInput, setLogoUrlInput] = useState(configDoc.receiptLogoUrl || '');
  const [receiptFooterInput, setReceiptFooterInput] = useState(configDoc.receiptFooter || '');
  const [loginTaglineInput, setLoginTaglineInput] = useState(configDoc.loginTagline || '');
  const [loginDescInput, setLoginDescInput] = useState(configDoc.loginDesc || '');
  const [loginFeaturesInput, setLoginFeaturesInput] = useState(configDoc.loginFeatures || '');

  const [savingSection, setSavingSection] = useState<string | null>(null);
  const [shopNameErr, setShopNameErr] = useState('');
  const [gstErr, setGstErr] = useState('');

  useEffect(() => {
    setShopNameInput(configDoc.shopName || shopName || '');
    setPurchaseGstInput(String(configDoc.purchaseGstPct ?? 5));
    setSellingGstInput(String(configDoc.sellingGstPct ?? 5));
    setAccessModeInput(configDoc.accessMode === 'request_access' ? 'request_access' : 'invite_only');
    setKaathaEnabledInput(Boolean(configDoc.kaathaEnabled));
    setKaathaRequirePhoneInput(Boolean(configDoc.kaathaRequirePhone));
    setKaathaRequireNoteInput(Boolean(configDoc.kaathaRequireNote));
    setLogoUrlInput(configDoc.receiptLogoUrl || '');
    setReceiptFooterInput(configDoc.receiptFooter || '');
    setLoginTaglineInput(configDoc.loginTagline || '');
    setLoginDescInput(configDoc.loginDesc || '');
    setLoginFeaturesInput(configDoc.loginFeatures || '');
  }, [
    configDoc.shopName,
    configDoc.purchaseGstPct,
    configDoc.sellingGstPct,
    configDoc.accessMode,
    configDoc.kaathaEnabled,
    configDoc.kaathaRequirePhone,
    configDoc.kaathaRequireNote,
    configDoc.receiptLogoUrl,
    configDoc.receiptFooter,
    configDoc.loginTagline,
    configDoc.loginDesc,
    configDoc.loginFeatures,
    shopName,
  ]);

  if (!isOwner) {
    const roleKey = rbac?.role || 'cashier';
    const roleDesc = rbac?.role ? ROLE_META[rbac.role]?.desc || '' : '';
    const enabledPerms = rbac ? PERMISSIONS.filter((p) => can(rbac, p.key)) : [];
    const blockedPerms = rbac ? PERMISSIONS.filter((p) => !can(rbac, p.key)) : [];
    const authorizedEmails = Array.isArray(configDoc.authorized_emails) ? configDoc.authorized_emails : [];
    const staffRoles = configDoc.staff_roles || {};
    const userPermissions = configDoc.user_permissions || {};

    return (
      <div className="flex flex-col gap-6">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Settings</h1>
          <p className="text-sm text-muted-foreground">
            Role permissions and staff directory for {shopName}
          </p>
        </div>

        <Tabs value={currentTab} onValueChange={handleTabChange}>
          <TabsList>
            <TabsTrigger value="permissions">My Permissions</TabsTrigger>
            <TabsTrigger value="roster">Staff Roster</TabsTrigger>
          </TabsList>

          <TabsContent value="permissions">
            <Card>
              <CardHeader>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <CardTitle>My Role &amp; Permissions</CardTitle>
                    <CardDescription>Signed in as {userEmail || 'staff user'}</CardDescription>
                  </div>
                  <Badge variant="info" className={`role-${roleKey}`}>
                    {userRole}
                  </Badge>
                </div>
              </CardHeader>
              <CardContent className="flex flex-col gap-5">
                {roleDesc && <p className="text-sm text-muted-foreground">{roleDesc}</p>}

                <div className="flex flex-col gap-2">
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    Enabled ({enabledPerms.length})
                  </h3>
                  <div className="flex flex-col gap-2">
                    {enabledPerms.map((p) => (
                      <div
                        key={p.key}
                        className="flex items-center justify-between gap-3 rounded-xl border border-border p-3"
                      >
                        <div className="flex flex-col gap-0.5">
                          <span className="text-sm font-semibold">{p.label}</span>
                          <span className="text-xs text-muted-foreground">{p.desc}</span>
                        </div>
                        <Badge variant="success">Allowed</Badge>
                      </div>
                    ))}
                  </div>
                </div>

                {blockedPerms.length > 0 && (
                  <div className="flex flex-col gap-2">
                    <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                      Restricted ({blockedPerms.length})
                    </h3>
                    <div className="flex flex-col gap-2">
                      {blockedPerms.map((p) => (
                        <div
                          key={p.key}
                          className="flex items-center justify-between gap-3 rounded-xl border border-border p-3"
                        >
                          <div className="flex flex-col gap-0.5">
                            <span className="text-sm font-semibold">{p.label}</span>
                            <span className="text-xs text-muted-foreground">{p.desc}</span>
                          </div>
                          <Badge variant="warning">Disabled</Badge>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="roster">
            <StaffAccessPanel
              authorizedEmails={authorizedEmails}
              staffRoles={staffRoles}
              userPermissions={userPermissions}
              staffProfiles={staffProfiles}
              currentUserEmail={userEmail}
              isOwner={false}
            />
          </TabsContent>
        </Tabs>
      </div>
    );
  }

  const authorizedEmails = Array.isArray(configDoc.authorized_emails) ? configDoc.authorized_emails : [];
  const staffRoles = configDoc.staff_roles || {};
  const rolePermissions = configDoc.role_permissions || {};
  const userPermissions = configDoc.user_permissions || {};

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Settings</h1>
        <p className="text-sm text-muted-foreground">
          Shop identity, GST defaults, theme branding, staff access, and RBAC for {shopName}
        </p>
      </div>

      <Tabs value={currentTab} onValueChange={handleTabChange}>
        <TabsList className="flex-wrap h-auto">
          <TabsTrigger value="shop">Shop &amp; Tax</TabsTrigger>
          <TabsTrigger value="branding">Branding &amp; Theme</TabsTrigger>
          <TabsTrigger value="staff">
            <span>Staff &amp; Access</span>
            {pendingRequests.length > 0 && (
              <Badge variant="warning" className="ml-1.5 px-1.5 py-0 text-[10px]">
                {pendingRequests.length}
              </Badge>
            )}
          </TabsTrigger>
          <TabsTrigger value="roles">Roles &amp; Permissions</TabsTrigger>
        </TabsList>

        {/* Tab 1: Shop & Tax */}
        <TabsContent value="shop" className="flex flex-col gap-4">
          <Card>
            <CardHeader>
              <CardTitle>Shop Identity</CardTitle>
              <CardDescription>Displayed in the sidebar, header, and on receipts.</CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-3">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="admin-shop-name">Shop Name</Label>
                <Input
                  id="admin-shop-name"
                  type="text"
                  maxLength={60}
                  placeholder="My Kirana Store"
                  value={shopNameInput}
                  onChange={(e) => {
                    setShopNameInput(e.target.value);
                    if (shopNameErr) setShopNameErr('');
                  }}
                />
                {shopNameErr && <p className="text-sm text-destructive">{shopNameErr}</p>}
              </div>
              <div>
                <Button
                  type="button"
                  id="save-shop-identity"
                  disabled={savingSection === 'identity'}
                  onClick={async () => {
                    const clean = shopNameInput.trim();
                    if (!clean) {
                      setShopNameErr('Shop name cannot be empty');
                      toast.error('Shop name cannot be empty');
                      return;
                    }
                    setSavingSection('identity');
                    try {
                      await onSaveShopIdentity?.(clean);
                    } finally {
                      setSavingSection(null);
                    }
                  }}
                >
                  {savingSection === 'identity' ? 'Saving…' : 'Save'}
                </Button>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>GST Defaults</CardTitle>
              <CardDescription>
                Default GST percentages applied when GST is ticked on inventory purchase or selling prices.
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-3">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="admin-purchase-gst">Default Purchase GST (%)</Label>
                  <Input
                    id="admin-purchase-gst"
                    type="number"
                    min={0}
                    max={100}
                    step="0.01"
                    placeholder="5"
                    value={purchaseGstInput}
                    onChange={(e) => {
                      setPurchaseGstInput(e.target.value);
                      if (gstErr) setGstErr('');
                    }}
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="admin-selling-gst">Default Selling GST (%)</Label>
                  <Input
                    id="admin-selling-gst"
                    type="number"
                    min={0}
                    max={100}
                    step="0.01"
                    placeholder="5"
                    value={sellingGstInput}
                    onChange={(e) => {
                      setSellingGstInput(e.target.value);
                      if (gstErr) setGstErr('');
                    }}
                  />
                </div>
              </div>
              {gstErr && <p className="text-sm text-destructive">{gstErr}</p>}
              <div>
                <Button
                  type="button"
                  id="save-gst-defaults"
                  disabled={savingSection === 'gst'}
                  onClick={async () => {
                    const purchase = parseFloat(purchaseGstInput);
                    const selling = parseFloat(sellingGstInput);
                    if (!Number.isFinite(purchase) || purchase < 0 || purchase > 100) {
                      setGstErr('Purchase GST must be between 0 and 100');
                      toast.error('Purchase GST must be between 0 and 100');
                      return;
                    }
                    if (!Number.isFinite(selling) || selling < 0 || selling > 100) {
                      setGstErr('Selling GST must be between 0 and 100');
                      toast.error('Selling GST must be between 0 and 100');
                      return;
                    }
                    setGstErr('');
                    setSavingSection('gst');
                    try {
                      await onSaveGstDefaults?.(purchase, selling);
                    } finally {
                      setSavingSection(null);
                    }
                  }}
                >
                  {savingSection === 'gst' ? 'Saving…' : 'Save'}
                </Button>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Shop Access Mode</CardTitle>
              <CardDescription>
                Choose what happens when an uninvited user signs in or creates an account.
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-3">
              <div className="flex flex-col gap-2.5" role="radiogroup" aria-label="Shop access mode">
                <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-border p-3.5 hover:bg-muted/40">
                  <input
                    type="radio"
                    name="access-mode"
                    value="invite_only"
                    checked={accessModeInput === 'invite_only'}
                    onChange={() => setAccessModeInput('invite_only')}
                    className="mt-1 size-4 accent-primary"
                  />
                  <div className="flex flex-col gap-0.5">
                    <span className="text-sm font-semibold">Strict Invite-Only (Recommended)</span>
                    <span className="text-xs text-muted-foreground">
                      Only pre-added emails can enter. Others see a message to check with the owner/supervisor.
                    </span>
                  </div>
                </label>

                <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-border p-3.5 hover:bg-muted/40">
                  <input
                    type="radio"
                    name="access-mode"
                    value="request_access"
                    checked={accessModeInput === 'request_access'}
                    onChange={() => setAccessModeInput('request_access')}
                    className="mt-1 size-4 accent-primary"
                  />
                  <div className="flex flex-col gap-0.5">
                    <span className="text-sm font-semibold">Allow Access Requests</span>
                    <span className="text-xs text-muted-foreground">
                      Uninvited users can send an access request to appear in Staff &amp; Access for your approval.
                    </span>
                  </div>
                </label>
              </div>
              <div>
                <Button
                  type="button"
                  id="save-access-mode"
                  disabled={savingSection === 'access'}
                  onClick={async () => {
                    setSavingSection('access');
                    try {
                      await onSaveAccessMode?.(accessModeInput);
                    } finally {
                      setSavingSection(null);
                    }
                  }}
                >
                  {savingSection === 'access' ? 'Saving…' : 'Save'}
                </Button>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Kaatha (Credit / Pay Later)</CardTitle>
              <CardDescription>
                Allow cashiers to mark sales as full or partial Kaatha for this shop only.
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-4">
              <div className="flex items-center justify-between gap-4 rounded-xl border border-border p-3.5">
                <div className="flex flex-col gap-0.5">
                  <Label htmlFor="kaatha-enabled-switch" className="text-sm font-semibold">
                    Enable Kaatha sales
                  </Label>
                  <span className="text-xs text-muted-foreground">
                    Adds the Kaatha payment option on the New Sale screen. Customer name is always mandatory.
                  </span>
                </div>
                <Switch
                  id="kaatha-enabled-switch"
                  checked={kaathaEnabledInput}
                  onCheckedChange={setKaathaEnabledInput}
                />
              </div>

              {kaathaEnabledInput && (
                <div className="flex flex-col gap-2.5 pl-1">
                  <div className="flex items-center justify-between gap-4 rounded-xl border border-border p-3">
                    <div className="flex flex-col gap-0.5">
                      <Label htmlFor="kaatha-require-phone-switch" className="text-sm font-medium">
                        Require customer mobile number
                      </Label>
                      <span className="text-xs text-muted-foreground">
                        When off, mobile number is optional on Kaatha sales.
                      </span>
                    </div>
                    <Switch
                      id="kaatha-require-phone-switch"
                      checked={kaathaRequirePhoneInput}
                      onCheckedChange={setKaathaRequirePhoneInput}
                    />
                  </div>

                  <div className="flex items-center justify-between gap-4 rounded-xl border border-border p-3">
                    <div className="flex flex-col gap-0.5">
                      <Label htmlFor="kaatha-require-note-switch" className="text-sm font-medium">
                        Require sale note
                      </Label>
                      <span className="text-xs text-muted-foreground">
                        When off, sale note is optional on Kaatha sales.
                      </span>
                    </div>
                    <Switch
                      id="kaatha-require-note-switch"
                      checked={kaathaRequireNoteInput}
                      onCheckedChange={setKaathaRequireNoteInput}
                    />
                  </div>
                </div>
              )}

              <div>
                <Button
                  type="button"
                  id="save-kaatha-settings"
                  disabled={savingSection === 'kaatha'}
                  onClick={async () => {
                    setSavingSection('kaatha');
                    try {
                      await onSaveKaathaSettings?.({
                        kaathaEnabled: kaathaEnabledInput,
                        kaathaRequirePhone: kaathaRequirePhoneInput,
                        kaathaRequireNote: kaathaRequireNoteInput,
                      });
                    } finally {
                      setSavingSection(null);
                    }
                  }}
                >
                  {savingSection === 'kaatha' ? 'Saving…' : 'Save'}
                </Button>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        {/* Tab 2: Branding & Theme */}
        <TabsContent value="branding" className="flex flex-col gap-4">
          <Card>
            <CardHeader>
              <CardTitle>Color Theme &amp; Display Mode</CardTitle>
              <CardDescription>
                Every palette is contrast-calibrated for long-shift cashier readability across light and dark counters.
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-5">
              <div className="flex items-center justify-between gap-4 rounded-xl border border-border p-3.5">
                <div className="flex items-center gap-3">
                  {dark ? <Moon className="size-5 text-primary" /> : <Sun className="size-5 text-primary" />}
                  <div className="flex flex-col">
                    <Label htmlFor="settings-dark-toggle" className="text-sm font-semibold">
                      Dark Mode
                    </Label>
                    <span className="text-xs text-muted-foreground">Reduces screen glare during evening shifts</span>
                  </div>
                </div>
                <Switch id="settings-dark-toggle" checked={dark} onCheckedChange={setDark} />
              </div>

              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-4">
                {DEFAULT_THEME_PALETTES.map((p) => {
                  const selected = theme === p.id;
                  const preview = dark ? THEME_TOKENS[p.id].dark : THEME_TOKENS[p.id].light;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => {
                        setTheme(p.id);
                        void onSaveTheme?.(p.id);
                      }}
                      className={cn(
                        'flex min-h-14 cursor-pointer items-center justify-between gap-2 rounded-xl border p-3 text-left transition-colors focus-visible:outline-2 focus-visible:outline-ring',
                        selected ? 'border-primary bg-primary-soft text-primary-soft-fg' : 'border-border bg-card hover:bg-muted/50',
                      )}
                    >
                      <div className="flex items-center gap-2.5">
                        <span
                          className="inline-flex h-5 w-8 shrink-0 overflow-hidden rounded-full border border-border"
                          aria-hidden="true"
                        >
                          <span className="h-full w-1/2" style={{ backgroundColor: preview.background }} />
                          <span className="h-full w-1/2" style={{ backgroundColor: preview.primary }} />
                        </span>
                        <span className="text-sm font-semibold">{p.label}</span>
                      </div>
                      {selected && <Check className="size-4 shrink-0" />}
                    </button>
                  );
                })}
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Receipt Branding</CardTitle>
              <CardDescription>Logo and footer text printed on every receipt.</CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-3">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="admin-logo-url">Logo URL</Label>
                <Input
                  id="admin-logo-url"
                  type="url"
                  placeholder="https://example.com/logo.png"
                  value={logoUrlInput}
                  onChange={(e) => setLogoUrlInput(e.target.value)}
                />
                <span className="text-xs text-muted-foreground">
                  Leave empty to use shop name as wordmark on receipts.
                </span>
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="admin-receipt-footer">Receipt Footer</Label>
                <textarea
                  id="admin-receipt-footer"
                  rows={2}
                  maxLength={120}
                  placeholder="Thank you for shopping with us!"
                  value={receiptFooterInput}
                  onChange={(e) => setReceiptFooterInput(e.target.value)}
                  className={TEXTAREA_CLASS}
                />
                <span className="text-xs text-muted-foreground">
                  Leave empty for the default &quot;THANK YOU FOR SHOPPING!&quot;
                </span>
              </div>
              <div>
                <Button
                  type="button"
                  id="save-receipt-branding"
                  disabled={savingSection === 'receipt'}
                  onClick={async () => {
                    setSavingSection('receipt');
                    try {
                      await onSaveReceiptBranding?.(logoUrlInput.trim(), receiptFooterInput.trim());
                    } finally {
                      setSavingSection(null);
                    }
                  }}
                >
                  {savingSection === 'receipt' ? 'Saving…' : 'Save'}
                </Button>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Login Screen Branding</CardTitle>
              <CardDescription>
                Customise what users see on the sign-in page. Leave fields empty to use the defaults.
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-3">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="admin-login-tagline">Tagline</Label>
                <Input
                  id="admin-login-tagline"
                  type="text"
                  maxLength={80}
                  placeholder="Run your shop for free."
                  value={loginTaglineInput}
                  onChange={(e) => setLoginTaglineInput(e.target.value)}
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="admin-login-desc">Description</Label>
                <textarea
                  id="admin-login-desc"
                  rows={2}
                  maxLength={200}
                  placeholder="Everything your shop needs…"
                  value={loginDescInput}
                  onChange={(e) => setLoginDescInput(e.target.value)}
                  className={TEXTAREA_CLASS}
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="admin-login-features">Feature Bullets</Label>
                <textarea
                  id="admin-login-features"
                  rows={4}
                  maxLength={400}
                  placeholder={'Instant billing\nInventory tracking\nSales reports'}
                  value={loginFeaturesInput}
                  onChange={(e) => setLoginFeaturesInput(e.target.value)}
                  className={TEXTAREA_CLASS}
                />
                <span className="text-xs text-muted-foreground">
                  One bullet point per line. Leave empty for defaults.
                </span>
              </div>
              <div>
                <Button
                  type="button"
                  id="save-login-branding"
                  disabled={savingSection === 'login'}
                  onClick={async () => {
                    setSavingSection('login');
                    try {
                      await onSaveLoginBranding?.(
                        loginTaglineInput.trim(),
                        loginDescInput.trim(),
                        loginFeaturesInput.trim(),
                      );
                    } finally {
                      setSavingSection(null);
                    }
                  }}
                >
                  {savingSection === 'login' ? 'Saving…' : 'Save'}
                </Button>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Account &amp; Permissions</CardTitle>
              <CardDescription>Signed in as {userEmail || 'staff user'}</CardDescription>
            </CardHeader>
            <CardContent className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <span className="text-sm text-muted-foreground">Active Role:</span>
                <Badge variant="info">{userRole}</Badge>
              </div>
              {onOpenAdmin && (
                <Button type="button" variant="outline" onClick={onOpenAdmin}>
                  <Shield className="size-4" />
                  Manage Staff &amp; RBAC
                </Button>
              )}
            </CardContent>
          </Card>
        </TabsContent>

        {/* Tab 3: Staff & Access */}
        <TabsContent value="staff">
          <StaffAccessPanel
            authorizedEmails={authorizedEmails}
            staffRoles={staffRoles}
            rolePermissions={rolePermissions}
            userPermissions={userPermissions}
            staffProfiles={staffProfiles}
            pendingRequests={pendingRequests}
            accessMode={accessModeInput}
            currentUserEmail={userEmail}
            isOwner
            onAddStaff={onAddStaff}
            onRemoveStaff={onRemoveStaff}
            onChangeRole={onChangeRole}
            onSaveUserOverrides={onSaveUserOverrides}
            onClearUserOverrides={onClearUserOverrides}
            onApproveRequest={onApproveRequest}
            onDismissRequest={onDismissRequest}
          />
        </TabsContent>

        {/* Tab 4: Roles & Permissions */}
        <TabsContent value="roles">
          <RolePermissionsEditor
            rolePermissions={rolePermissions}
            onToggleRolePermission={onToggleRolePermission ?? (() => {})}
            onResetRoleDefaults={onResetRoleDefaults}
          />
        </TabsContent>
      </Tabs>
    </div>
  );
}
