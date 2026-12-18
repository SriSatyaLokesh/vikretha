import { useState } from 'react';
import { RotateCcw, ShieldAlert, SlidersHorizontal, Trash2, UserCheck, UserPlus, X } from 'lucide-react';
import {
  ASSIGNABLE_ROLES,
  PERMISSIONS,
  ROLE_DEFAULTS,
  ROLE_META,
  normalizeEmail,
  type AssignableRole,
  type PermissionDefinition,
  type PermissionKey,
  type ShopRBACConfig,
} from '@/lib/rbac';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { UserOverridesDialog } from '@/components/settings/UserOverridesDialog';

const CATEGORY_ORDER: PermissionDefinition['category'][] = [
  'Sensitive Data',
  'Dashboard & Reports',
  'Billing & Sales',
  'Inventory & Batches',
  'Administration',
];

export function groupPermissionsByCategory(): Array<[PermissionDefinition['category'], PermissionDefinition[]]> {
  const map = new Map<PermissionDefinition['category'], PermissionDefinition[]>();
  for (const cat of CATEGORY_ORDER) map.set(cat, []);
  for (const perm of PERMISSIONS) {
    const list = map.get(perm.category);
    if (list) list.push(perm);
    else map.set(perm.category, [perm]);
  }
  return Array.from(map.entries()).filter(([, list]) => list.length > 0);
}

export interface StaffProfileRecord {
  email: string;
  status?: string;
  uid?: string;
}

export interface AccessRequestRecord {
  id: string;
  email: string;
}

export interface RolePermissionsEditorProps {
  rolePermissions: Record<string, Partial<Record<PermissionKey, boolean>>>;
  onToggleRolePermission: (role: AssignableRole, key: PermissionKey, value: boolean) => Promise<void> | void;
  onResetRoleDefaults?: (role: AssignableRole) => Promise<void> | void;
}

export function RolePermissionsEditor({
  rolePermissions,
  onToggleRolePermission,
  onResetRoleDefaults,
}: RolePermissionsEditorProps) {
  const [selectedRole, setSelectedRole] = useState<AssignableRole>('cashier');
  const [resetting, setResetting] = useState(false);
  const grouped = groupPermissionsByCategory();

  const hasRoleOverrides = Object.keys(rolePermissions[selectedRole] || {}).length > 0;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-2" role="tablist" aria-label="Assignable roles">
          {ASSIGNABLE_ROLES.map((roleKey) => (
            <Button
              key={roleKey}
              type="button"
              role="tab"
              aria-selected={selectedRole === roleKey}
              variant={selectedRole === roleKey ? 'default' : 'outline'}
              onClick={() => setSelectedRole(roleKey)}
            >
              {ROLE_META[roleKey].label}
            </Button>
          ))}
        </div>

        {onResetRoleDefaults && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={resetting}
            onClick={async () => {
              setResetting(true);
              try {
                await onResetRoleDefaults(selectedRole);
              } finally {
                setResetting(false);
              }
            }}
          >
            <RotateCcw className="size-3.5" />
            {resetting ? 'Resetting…' : 'Reset to Defaults'}
          </Button>
        )}
      </div>

      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle>{ROLE_META[selectedRole].label} Permissions</CardTitle>
              <CardDescription>{ROLE_META[selectedRole].desc}</CardDescription>
            </div>
            {hasRoleOverrides && <Badge variant="secondary">Customized</Badge>}
          </div>
        </CardHeader>
        <CardContent className="flex flex-col gap-5">
          {grouped.map(([category, perms]) => (
            <div key={category} className="flex flex-col gap-2">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                {category}
              </h3>
              <div className="flex flex-col gap-2.5">
                {perms.map((perm) => {
                  const overrideVal = rolePermissions[selectedRole]?.[perm.key];
                  const checked =
                    typeof overrideVal === 'boolean'
                      ? overrideVal
                      : Boolean(ROLE_DEFAULTS[selectedRole][perm.key]);
                  const switchId = `perm-${selectedRole}-${perm.key}`;
                  return (
                    <div
                      key={perm.key}
                      className="flex items-center justify-between gap-4 rounded-xl border border-border p-3"
                    >
                      <div className="flex flex-col gap-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <Label htmlFor={switchId} className="font-semibold">
                            {perm.label}
                          </Label>
                          {perm.sensitive && <Badge variant="warning">Sensitive</Badge>}
                        </div>
                        <span className="text-xs text-muted-foreground">{perm.desc}</span>
                      </div>
                      <Switch
                        id={switchId}
                        checked={checked}
                        onCheckedChange={(val) => void onToggleRolePermission(selectedRole, perm.key, val)}
                      />
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}

export interface StaffAccessPanelProps {
  authorizedEmails: string[];
  staffRoles: Record<string, string>;
  rolePermissions?: Record<string, Partial<Record<PermissionKey, boolean>>>;
  userPermissions?: Record<string, Partial<Record<PermissionKey, boolean>>>;
  staffProfiles?: Record<string, StaffProfileRecord>;
  pendingRequests?: AccessRequestRecord[];
  accessMode?: 'invite_only' | 'request_access';
  currentUserEmail?: string;
  isOwner?: boolean;
  onAddStaff?: (email: string, role: AssignableRole) => Promise<void> | void;
  onRemoveStaff?: (email: string) => Promise<void> | void;
  onChangeRole?: (email: string, role: AssignableRole) => Promise<void> | void;
  onSaveUserOverrides?: (
    email: string,
    overrides: Partial<Record<PermissionKey, boolean>>,
  ) => Promise<void> | void;
  onClearUserOverrides?: (email: string) => Promise<void> | void;
  onApproveRequest?: (email: string, role: AssignableRole) => Promise<void> | void;
  onDismissRequest?: (email: string) => Promise<void> | void;
}

function resolveStaffRole(staffRoles: Record<string, string>, email: string): string {
  const norm = normalizeEmail(email);
  const raw = staffRoles[email] || staffRoles[norm] || 'cashier';
  const lower = String(raw).trim().toLowerCase();
  return lower === 'member' ? 'cashier' : lower;
}

export function StaffAccessPanel({
  authorizedEmails,
  staffRoles,
  rolePermissions = {},
  userPermissions = {},
  staffProfiles = {},
  pendingRequests = [],
  accessMode = 'invite_only',
  currentUserEmail = '',
  isOwner = true,
  onAddStaff,
  onRemoveStaff,
  onChangeRole,
  onSaveUserOverrides,
  onClearUserOverrides,
  onApproveRequest,
  onDismissRequest,
}: StaffAccessPanelProps) {
  const [newEmail, setNewEmail] = useState('');
  const [newRole, setNewRole] = useState<AssignableRole>('cashier');
  const [staffErr, setStaffErr] = useState('');
  const [adding, setAdding] = useState(false);
  const [requestRoles, setRequestRoles] = useState<Record<string, AssignableRole>>({});
  const [requestBusyEmail, setRequestBusyEmail] = useState<string | null>(null);
  const [overrideTargetEmail, setOverrideTargetEmail] = useState<string | null>(null);
  const [removeTargetEmail, setRemoveTargetEmail] = useState<string | null>(null);
  const [removing, setRemoving] = useState(false);

  const normCurrentEmail = normalizeEmail(currentUserEmail);

  const cfgForOverrides: ShopRBACConfig = {
    authorized_emails: authorizedEmails,
    staff_roles: staffRoles,
    role_permissions: rolePermissions,
    user_permissions: userPermissions,
  };

  async function handleInviteSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!onAddStaff) return;
    const clean = normalizeEmail(newEmail);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) {
      setStaffErr('Enter a valid staff email address.');
      return;
    }
    if (resolveStaffRole(staffRoles, clean) === 'owner') {
      setStaffErr('Cannot overwrite the shop owner role.');
      return;
    }
    setStaffErr('');
    setAdding(true);
    try {
      await onAddStaff(clean, newRole);
      setNewEmail('');
      setNewRole('cashier');
    } finally {
      setAdding(false);
    }
  }

  const showPendingSection = isOwner && (accessMode === 'request_access' || pendingRequests.length > 0);

  return (
    <div className="flex flex-col gap-4">
      {showPendingSection && (
        <Card>
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <CardTitle>Pending Access Requests</CardTitle>
                <CardDescription>
                  Users who requested access while Request Access mode is enabled.
                </CardDescription>
              </div>
              {pendingRequests.length > 0 && (
                <Badge variant="warning">{pendingRequests.length} pending</Badge>
              )}
            </div>
          </CardHeader>
          <CardContent className="flex flex-col gap-2">
            {pendingRequests.length === 0 ? (
              <p className="text-sm text-muted-foreground">No pending access requests.</p>
            ) : (
              pendingRequests.map((req) => {
                const email = normalizeEmail(req.email || req.id);
                const selectedReqRole = requestRoles[email] || 'cashier';
                const isBusy = requestBusyEmail === email;
                return (
                  <div
                    key={email}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border p-3"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium">{email}</span>
                      <Badge variant="warning">Requested</Badge>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <select
                        aria-label={`Role for ${email}`}
                        value={selectedReqRole}
                        disabled={isBusy}
                        onChange={(e) =>
                          setRequestRoles((prev) => ({
                            ...prev,
                            [email]: e.target.value as AssignableRole,
                          }))
                        }
                        className="min-h-10 rounded-lg border border-input bg-card px-2.5 py-1.5 text-sm font-medium text-card-foreground focus-visible:outline-2 focus-visible:outline-ring"
                      >
                        {ASSIGNABLE_ROLES.map((r) => (
                          <option key={r} value={r}>
                            {ROLE_META[r].label}
                          </option>
                        ))}
                      </select>
                      <Button
                        type="button"
                        size="sm"
                        disabled={isBusy}
                        onClick={async () => {
                          if (!onApproveRequest) return;
                          setRequestBusyEmail(email);
                          try {
                            await onApproveRequest(email, selectedReqRole);
                          } finally {
                            setRequestBusyEmail(null);
                          }
                        }}
                      >
                        <UserCheck className="size-3.5" />
                        Approve
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={isBusy}
                        onClick={async () => {
                          if (!onDismissRequest) return;
                          setRequestBusyEmail(email);
                          try {
                            await onDismissRequest(email);
                          } finally {
                            setRequestBusyEmail(null);
                          }
                        }}
                      >
                        <X className="size-3.5" />
                        Dismiss
                      </Button>
                    </div>
                  </div>
                );
              })
            )}
          </CardContent>
        </Card>
      )}

      {isOwner && onAddStaff && (
        <Card>
          <CardHeader>
            <CardTitle>Invite Staff Member</CardTitle>
            <CardDescription>
              Pre-authorize staff emails and assign their starting role.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={(e) => void handleInviteSubmit(e)} className="flex flex-col gap-3 sm:flex-row sm:items-end" noValidate>
              <div className="flex flex-1 flex-col gap-1.5">
                <Label htmlFor="staff-email-input">Staff Email</Label>
                <Input
                  id="staff-email-input"
                  type="email"
                  placeholder="cashier@shop.com"
                  value={newEmail}
                  onChange={(e) => setNewEmail(e.target.value)}
                />
              </div>
              <div className="flex flex-col gap-1.5 sm:w-48">
                <Label>Role</Label>
                <Select value={newRole} onValueChange={(v) => setNewRole(v as AssignableRole)}>
                  <SelectTrigger aria-label="Staff role">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {ASSIGNABLE_ROLES.map((r) => (
                      <SelectItem key={r} value={r}>
                        {ROLE_META[r].label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <Button type="submit" disabled={adding}>
                <UserPlus className="size-4" />
                {adding ? 'Adding…' : 'Add Staff'}
              </Button>
            </form>
            {staffErr && <p className="mt-2 text-sm text-destructive">{staffErr}</p>}
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Staff Roster ({authorizedEmails.length})</CardTitle>
          <CardDescription>
            {isOwner
              ? 'Manage staff roles, per-user permission overrides, and access status.'
              : 'Staff directory for this shop. Only the shop owner can modify access or roles.'}
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-2">
          {authorizedEmails.length === 0 ? (
            <p className="text-sm text-muted-foreground">No staff added yet.</p>
          ) : (
            authorizedEmails.map((email) => {
              const norm = normalizeEmail(email);
              const role = resolveStaffRole(staffRoles, email);
              const roleMeta = ROLE_META[role as keyof typeof ROLE_META];
              const roleLabel = roleMeta?.shortLabel || role;
              const isRowOwner = role === 'owner';
              const isSelf = Boolean(normCurrentEmail && norm === normCurrentEmail);
              const isActive = staffProfiles[norm]?.status === 'active';
              const ovObj = userPermissions[email] || userPermissions[norm] || {};
              const ovCount = Object.keys(ovObj).length;

              return (
                <div
                  key={email}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card p-3.5"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">{email}</span>
                    <Badge variant={isRowOwner ? 'default' : 'info'}>{roleLabel}</Badge>
                    <Badge variant={isActive ? 'success' : 'warning'}>
                      {isActive ? 'Active' : 'Pending Sign-in'}
                    </Badge>
                    {ovCount > 0 && <Badge variant="secondary">{ovCount} custom</Badge>}
                  </div>

                  {isOwner && !isRowOwner && !isSelf && (
                    <div className="flex flex-wrap items-center gap-2">
                      {onChangeRole && (
                        <Select
                          value={
                            (ASSIGNABLE_ROLES as readonly string[]).includes(role)
                              ? (role as AssignableRole)
                              : 'cashier'
                          }
                          onValueChange={(v) => void onChangeRole(email, v as AssignableRole)}
                        >
                          <SelectTrigger className="w-44" aria-label={`Role for ${email}`}>
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {ASSIGNABLE_ROLES.map((r) => (
                              <SelectItem key={r} value={r}>
                                {ROLE_META[r].label}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      )}

                      {onSaveUserOverrides && (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => setOverrideTargetEmail(email)}
                        >
                          <SlidersHorizontal className="size-3.5" />
                          Perms
                        </Button>
                      )}

                      {onRemoveStaff && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          aria-label={`Remove ${email}`}
                          onClick={() => setRemoveTargetEmail(email)}
                        >
                          <Trash2 className="size-4 text-destructive" />
                        </Button>
                      )}
                    </div>
                  )}

                  {isOwner && isSelf && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled
                      title="Cannot remove your own account"
                      aria-label={`Cannot remove your own account (${email})`}
                    >
                      <ShieldAlert className="size-4 text-muted-foreground" />
                      You
                    </Button>
                  )}
                </div>
              );
            })
          )}
        </CardContent>
      </Card>

      {onSaveUserOverrides && onClearUserOverrides && (
        <UserOverridesDialog
          open={overrideTargetEmail !== null}
          email={overrideTargetEmail}
          cfg={cfgForOverrides}
          onOpenChange={(open) => {
            if (!open) setOverrideTargetEmail(null);
          }}
          onSaveOverrides={onSaveUserOverrides}
          onClearOverrides={onClearUserOverrides}
        />
      )}

      <Dialog
        open={removeTargetEmail !== null}
        onOpenChange={(open) => {
          if (!open && !removing) setRemoveTargetEmail(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Remove Staff Access?</DialogTitle>
            <DialogDescription>
              Remove access for <strong>{removeTargetEmail}</strong>? This clears their role, custom permission overrides, and staff profile.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={removing}
              onClick={() => setRemoveTargetEmail(null)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={removing}
              onClick={async () => {
                if (!removeTargetEmail || !onRemoveStaff) return;
                setRemoving(true);
                try {
                  await onRemoveStaff(removeTargetEmail);
                  setRemoveTargetEmail(null);
                } finally {
                  setRemoving(false);
                }
              }}
            >
              {removing ? 'Removing…' : 'Remove Access'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
