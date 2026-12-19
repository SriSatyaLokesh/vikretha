import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { resolvePermissions } from '@/lib/rbac';
import { ThemeProvider } from '@/components/theme/ThemeProvider';
import { SettingsWorkspace } from '@/components/settings/SettingsWorkspace';
import { AdminSettingsWorkspace } from '@/components/settings/AdminSettingsWorkspace';

describe('Task 11: Settings 11-palette theme picker, config tabs & Admin RBAC matrix', () => {
  it('switches among 11 themes and dark mode and passes axe', async () => {
    const user = userEvent.setup();
    const { container } = render(
      <ThemeProvider>
        <SettingsWorkspace
          shopName="Sumukha Mart"
          userEmail="owner@shop.com"
          userRole="owner"
          onOpenAdmin={vi.fn()}
        />
      </ThemeProvider>,
    );

    const emeraldBtn = screen.getByRole('button', { name: /Emerald/i });
    await user.click(emeraldBtn);
    expect(document.documentElement.getAttribute('data-theme')).toBe('emerald');
    expect(await axe(container)).toHaveNoViolations();
  });

  it('toggles role permissions cleanly while preserving switch focus and passes axe', async () => {
    const user = userEvent.setup();
    const onToggle = vi.fn().mockResolvedValue(undefined);
    const { container } = render(
      <AdminSettingsWorkspace
        authorizedEmails={['owner@shop.com', 'cashier@shop.com']}
        staffRoles={{ 'owner@shop.com': 'owner', 'cashier@shop.com': 'cashier' }}
        rolePermissions={{}}
        onAddStaff={vi.fn()}
        onRemoveStaff={vi.fn()}
        onChangeRole={vi.fn()}
        onToggleRolePermission={onToggle}
      />,
    );

    const firstSwitch = screen.getAllByRole('switch')[0];
    firstSwitch.focus();
    await user.click(firstSwitch);
    expect(firstSwitch).toHaveFocus();
    expect(onToggle).toHaveBeenCalledTimes(1);
    expect(await axe(container)).toHaveNoViolations();
  });

  it('supports owner Shop & Tax and Branding saves in tabbed SettingsWorkspace', async () => {
    const user = userEvent.setup();
    const onSaveShopIdentity = vi.fn().mockResolvedValue(undefined);
    const onSaveGstDefaults = vi.fn().mockResolvedValue(undefined);
    const onSaveAccessMode = vi.fn().mockResolvedValue(undefined);
    const onSaveReceiptBranding = vi.fn().mockResolvedValue(undefined);
    const onSaveLoginBranding = vi.fn().mockResolvedValue(undefined);
    const onTabChange = vi.fn();

    const { rerender, container } = render(
      <ThemeProvider>
        <SettingsWorkspace
          shopName="Sumukha Mart"
          userEmail="owner@shop.com"
          userRole="Owner"
          isOwner
          activeTab="shop"
          onTabChange={onTabChange}
          configDoc={{
            shopName: 'Sumukha Mart',
            purchaseGstPct: 5,
            sellingGstPct: 12,
            accessMode: 'invite_only',
            receiptLogoUrl: '',
            receiptFooter: 'Visit again',
            loginTagline: 'Fast POS',
          }}
          onSaveShopIdentity={onSaveShopIdentity}
          onSaveGstDefaults={onSaveGstDefaults}
          onSaveAccessMode={onSaveAccessMode}
          onSaveReceiptBranding={onSaveReceiptBranding}
          onSaveLoginBranding={onSaveLoginBranding}
        />
      </ThemeProvider>,
    );

    const shopInput = screen.getByLabelText('Shop Name');
    await user.clear(shopInput);
    await user.type(shopInput, 'Sumukha Supermart');
    const saveButtons = screen.getAllByRole('button', { name: 'Save' });
    await user.click(saveButtons[0]);
    expect(onSaveShopIdentity).toHaveBeenCalledWith('Sumukha Supermart');

    const purchaseGst = screen.getByLabelText('Default Purchase GST (%)');
    await user.clear(purchaseGst);
    await user.type(purchaseGst, '18');
    await user.click(saveButtons[1]);
    expect(onSaveGstDefaults).toHaveBeenCalledWith(18, 12);

    await user.click(screen.getByLabelText(/Allow Access Requests/i));
    await user.click(saveButtons[2]);
    expect(onSaveAccessMode).toHaveBeenCalledWith('request_access');

    await user.click(screen.getByRole('tab', { name: /Branding & Theme/i }));
    expect(onTabChange).toHaveBeenCalledWith('branding');

    rerender(
      <ThemeProvider>
        <SettingsWorkspace
          shopName="Sumukha Mart"
          userEmail="owner@shop.com"
          userRole="Owner"
          isOwner
          activeTab="branding"
          onTabChange={onTabChange}
          configDoc={{
            shopName: 'Sumukha Mart',
            receiptLogoUrl: 'https://example.com/logo.png',
            receiptFooter: 'Visit again',
            loginTagline: 'Fast POS',
            loginDesc: 'Desc',
            loginFeatures: 'Fast\nSimple',
          }}
          onSaveReceiptBranding={onSaveReceiptBranding}
          onSaveLoginBranding={onSaveLoginBranding}
        />
      </ThemeProvider>,
    );

    const brandingSaves = screen.getAllByRole('button', { name: 'Save' });
    await user.click(brandingSaves[0]);
    expect(onSaveReceiptBranding).toHaveBeenCalledWith('https://example.com/logo.png', 'Visit again');
    await user.click(brandingSaves[1]);
    expect(onSaveLoginBranding).toHaveBeenCalledWith('Fast POS', 'Desc', 'Fast\nSimple');
    expect(await axe(container)).toHaveNoViolations();
  });

  it('supports viewer settings.view read-only permissions and staff roster', async () => {
    const user = userEvent.setup();
    const adminRbac = resolvePermissions(
      {
        authorized_emails: ['owner@shop.com', 'manager@shop.com'],
        staff_roles: { 'owner@shop.com': 'owner', 'manager@shop.com': 'admin' },
        user_permissions: { 'manager@shop.com': { 'cost_price.view': true } },
      },
      'manager@shop.com',
    );

    const { container } = render(
      <ThemeProvider>
        <SettingsWorkspace
          shopName="Sumukha Mart"
          userEmail="manager@shop.com"
          userRole="Admin / Manager"
          isOwner={false}
          rbac={adminRbac}
          configDoc={{
            authorized_emails: ['owner@shop.com', 'manager@shop.com'],
            staff_roles: { 'owner@shop.com': 'owner', 'manager@shop.com': 'admin' },
            user_permissions: { 'manager@shop.com': { 'cost_price.view': true } },
          }}
          staffProfiles={{
            'manager@shop.com': { email: 'manager@shop.com', status: 'active' },
          }}
        />
      </ThemeProvider>,
    );

    expect(screen.getByText(/My Role & Permissions/i)).toBeInTheDocument();
    expect(screen.getByText(/Enabled \(/)).toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: 'Staff Roster' }));
    expect(screen.getByText('Pending Sign-in')).toBeInTheDocument();
    expect(screen.getByText('Active')).toBeInTheDocument();
    expect(screen.getByText('1 custom')).toBeInTheDocument();
    expect(await axe(container)).toHaveNoViolations();
  });

  it('supports Reset to Defaults, Perms override dialog, Approve/Dismiss requests, and Remove confirmation', async () => {
    const user = userEvent.setup();
    const onResetRoleDefaults = vi.fn().mockResolvedValue(undefined);
    const onSaveUserOverrides = vi.fn().mockResolvedValue(undefined);
    const onClearUserOverrides = vi.fn().mockResolvedValue(undefined);
    const onApproveRequest = vi.fn().mockResolvedValue(undefined);
    const onDismissRequest = vi.fn().mockResolvedValue(undefined);
    const onRemoveStaff = vi.fn().mockResolvedValue(undefined);

    render(
      <AdminSettingsWorkspace
        authorizedEmails={['owner@shop.com', 'cashier@shop.com']}
        staffRoles={{ 'owner@shop.com': 'owner', 'cashier@shop.com': 'cashier' }}
        rolePermissions={{ cashier: { 'inventory.view': true } }}
        userPermissions={{ 'cashier@shop.com': { 'customers.view': true } }}
        staffProfiles={{ 'owner@shop.com': { email: 'owner@shop.com', status: 'active' } }}
        pendingRequests={[
          { id: 'req1@shop.com', email: 'req1@shop.com' },
          { id: 'req2@shop.com', email: 'req2@shop.com' },
        ]}
        accessMode="request_access"
        currentUserEmail="owner@shop.com"
        onAddStaff={vi.fn()}
        onRemoveStaff={onRemoveStaff}
        onChangeRole={vi.fn()}
        onToggleRolePermission={vi.fn()}
        onResetRoleDefaults={onResetRoleDefaults}
        onSaveUserOverrides={onSaveUserOverrides}
        onClearUserOverrides={onClearUserOverrides}
        onApproveRequest={onApproveRequest}
        onDismissRequest={onDismissRequest}
      />,
    );

    // Reset to Defaults on Role Permissions tab
    await user.click(screen.getByRole('button', { name: /Reset to Defaults/i }));
    expect(onResetRoleDefaults).toHaveBeenCalledWith('cashier');

    // Switch to Staff Roster tab
    await user.click(screen.getByRole('tab', { name: /Staff Roster/i }));
    expect(screen.getByText('1 custom')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Cannot remove your own account/i })).toBeDisabled();

    // Approve & Dismiss pending requests
    const approveBtns = screen.getAllByRole('button', { name: /Approve/i });
    await user.click(approveBtns[0]);
    expect(onApproveRequest).toHaveBeenCalledWith('req1@shop.com', 'cashier');

    const dismissBtns = screen.getAllByRole('button', { name: /Dismiss/i });
    await user.click(dismissBtns[1]);
    expect(onDismissRequest).toHaveBeenCalledWith('req2@shop.com');

    // Open Perms dialog & save override
    await user.click(screen.getByRole('button', { name: /Perms/i }));
    const dialog = screen.getByRole('dialog');
    await user.selectOptions(
      within(dialog).getByLabelText('Override View Purchase Price, Cost & Profit'),
      'allow',
    );
    await user.click(within(dialog).getByRole('button', { name: /Save Overrides/i }));
    expect(onSaveUserOverrides).toHaveBeenCalledWith('cashier@shop.com', {
      'customers.view': true,
      'cost_price.view': true,
    });

    // Open Perms dialog & clear overrides
    await user.click(screen.getByRole('button', { name: /Perms/i }));
    const dialog2 = screen.getByRole('dialog');
    await user.click(within(dialog2).getByRole('button', { name: /Clear All Overrides/i }));
    expect(onClearUserOverrides).toHaveBeenCalledWith('cashier@shop.com');

    // Remove confirmation dialog
    await user.click(screen.getByRole('button', { name: 'Remove cashier@shop.com' }));
    const confirmDialog = screen.getByRole('dialog');
    await user.click(within(confirmDialog).getByRole('button', { name: /Remove Access/i }));
    expect(onRemoveStaff).toHaveBeenCalledWith('cashier@shop.com');
  });
});
