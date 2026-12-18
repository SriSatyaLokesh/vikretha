import type { AssignableRole, PermissionKey } from '@/lib/rbac';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  RolePermissionsEditor,
  StaffAccessPanel,
  type AccessRequestRecord,
  type StaffProfileRecord,
} from '@/components/settings/StaffAndRbacSection';

export interface AdminSettingsWorkspaceProps {
  authorizedEmails: string[];
  staffRoles: Record<string, string>;
  rolePermissions: Record<string, Partial<Record<PermissionKey, boolean>>>;
  userPermissions?: Record<string, Partial<Record<PermissionKey, boolean>>>;
  staffProfiles?: Record<string, StaffProfileRecord>;
  pendingRequests?: AccessRequestRecord[];
  accessMode?: 'invite_only' | 'request_access';
  currentUserEmail?: string;
  onAddStaff: (email: string, role: AssignableRole) => Promise<void> | void;
  onRemoveStaff: (email: string) => Promise<void> | void;
  onChangeRole: (email: string, role: AssignableRole) => Promise<void> | void;
  onToggleRolePermission: (role: AssignableRole, key: PermissionKey, value: boolean) => Promise<void> | void;
  onResetRoleDefaults?: (role: AssignableRole) => Promise<void> | void;
  onSaveUserOverrides?: (
    email: string,
    overrides: Partial<Record<PermissionKey, boolean>>,
  ) => Promise<void> | void;
  onClearUserOverrides?: (email: string) => Promise<void> | void;
  onApproveRequest?: (email: string, role: AssignableRole) => Promise<void> | void;
  onDismissRequest?: (email: string) => Promise<void> | void;
}

export function AdminSettingsWorkspace({
  authorizedEmails,
  staffRoles,
  rolePermissions,
  userPermissions = {},
  staffProfiles = {},
  pendingRequests = [],
  accessMode = 'invite_only',
  currentUserEmail = '',
  onAddStaff,
  onRemoveStaff,
  onChangeRole,
  onToggleRolePermission,
  onResetRoleDefaults,
  onSaveUserOverrides,
  onClearUserOverrides,
  onApproveRequest,
  onDismissRequest,
}: AdminSettingsWorkspaceProps) {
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
          <TabsTrigger value="staff">
            Staff Roster ({authorizedEmails.length})
          </TabsTrigger>
        </TabsList>

        <TabsContent value="permissions">
          <RolePermissionsEditor
            rolePermissions={rolePermissions}
            onToggleRolePermission={onToggleRolePermission}
            onResetRoleDefaults={onResetRoleDefaults}
          />
        </TabsContent>

        <TabsContent value="staff">
          <StaffAccessPanel
            authorizedEmails={authorizedEmails}
            staffRoles={staffRoles}
            rolePermissions={rolePermissions}
            userPermissions={userPermissions}
            staffProfiles={staffProfiles}
            pendingRequests={pendingRequests}
            accessMode={accessMode}
            currentUserEmail={currentUserEmail}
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
      </Tabs>
    </div>
  );
}
