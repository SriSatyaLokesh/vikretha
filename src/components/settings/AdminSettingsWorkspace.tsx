import { useState } from 'react';
import { Trash2, UserPlus } from 'lucide-react';
import {
  ASSIGNABLE_ROLES,
  PERMISSIONS,
  ROLE_DEFAULTS,
  ROLE_META,
  type AssignableRole,
  type PermissionKey,
} from '@/lib/rbac';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';

export interface AdminSettingsWorkspaceProps {
  authorizedEmails: string[];
  staffRoles: Record<string, string>;
  rolePermissions: Record<string, Partial<Record<PermissionKey, boolean>>>;
  onAddStaff: (email: string, role: AssignableRole) => Promise<void> | void;
  onRemoveStaff: (email: string) => Promise<void> | void;
  onChangeRole: (email: string, role: AssignableRole) => Promise<void> | void;
  onToggleRolePermission: (role: AssignableRole, key: PermissionKey, value: boolean) => Promise<void> | void;
}

export function AdminSettingsWorkspace({
  authorizedEmails,
  staffRoles,
  rolePermissions,
  onAddStaff,
  onRemoveStaff,
  onChangeRole,
  onToggleRolePermission,
}: AdminSettingsWorkspaceProps) {
  const [newEmail, setNewEmail] = useState('');
  const [newRole, setNewRole] = useState<AssignableRole>('cashier');
  const [selectedRole, setSelectedRole] = useState<AssignableRole>('cashier');
  const [staffErr, setStaffErr] = useState('');

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Staff &amp; RBAC Permissions</h1>
        <p className="text-sm text-muted-foreground">
          Control who can access your shop and which sensitive cost/PII actions each role may perform.
        </p>
      </div>

      <Tabs defaultValue="permissions">
        <TabsList>
          <TabsTrigger value="permissions">Role Permissions</TabsTrigger>
          <TabsTrigger value="staff">Staff Roster ({authorizedEmails.length})</TabsTrigger>
        </TabsList>

        <TabsContent value="permissions" className="flex flex-col gap-4">
          <div className="flex flex-wrap gap-2">
            {ASSIGNABLE_ROLES.map((roleKey) => (
              <Button
                key={roleKey}
                type="button"
                variant={selectedRole === roleKey ? 'default' : 'outline'}
                onClick={() => setSelectedRole(roleKey)}
              >
                {ROLE_META[roleKey].label}
              </Button>
            ))}
          </div>

          <Card>
            <CardHeader>
              <CardTitle>{ROLE_META[selectedRole].label} Permissions</CardTitle>
              <CardDescription>{ROLE_META[selectedRole].desc}</CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-3">
              {PERMISSIONS.map((perm) => {
                const overrideVal = rolePermissions[selectedRole]?.[perm.key];
                const checked =
                  typeof overrideVal === 'boolean' ? overrideVal : Boolean(ROLE_DEFAULTS[selectedRole][perm.key]);
                const switchId = `perm-${selectedRole}-${perm.key}`;
                return (
                  <div
                    key={perm.key}
                    className="flex items-center justify-between gap-4 rounded-xl border border-border p-3"
                  >
                    <div className="flex flex-col gap-0.5">
                      <div className="flex items-center gap-2">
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
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="staff" className="flex flex-col gap-4">
          <Card>
            <CardHeader>
              <CardTitle>Invite Staff Member</CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-3 sm:flex-row sm:items-end">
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
                  <SelectTrigger>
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
              <Button
                type="button"
                onClick={() => {
                  const clean = newEmail.trim().toLowerCase();
                  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) {
                    setStaffErr('Enter a valid staff email address.');
                    return;
                  }
                  if (staffRoles[clean] === 'owner') {
                    setStaffErr('Cannot overwrite the shop owner role.');
                    return;
                  }
                  setStaffErr('');
                  void onAddStaff(clean, newRole);
                  setNewEmail('');
                }}
              >
                <UserPlus className="size-4" />
                Add Staff
              </Button>
            </CardContent>
            {staffErr && <p className="px-6 pb-4 text-sm text-destructive">{staffErr}</p>}
          </Card>

          <div className="flex flex-col gap-2">
            {authorizedEmails.map((email) => {
              const role = (staffRoles[email] || 'cashier') as string;
              const isOwner = role === 'owner';
              return (
                <div
                  key={email}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card p-3.5"
                >
                  <div className="flex items-center gap-2">
                    <span className="font-medium">{email}</span>
                    {isOwner && <Badge>Owner</Badge>}
                  </div>
                  {!isOwner && (
                    <div className="flex items-center gap-2">
                      <Select
                        value={ASSIGNABLE_ROLES.includes(role as AssignableRole) ? role : 'cashier'}
                        onValueChange={(v) => void onChangeRole(email, v as AssignableRole)}
                      >
                        <SelectTrigger className="w-44">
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
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        aria-label={`Remove ${email}`}
                        onClick={() => void onRemoveStaff(email)}
                      >
                        <Trash2 className="size-4 text-destructive" />
                      </Button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </TabsContent>
      </Tabs>
    </div>
  );
}
