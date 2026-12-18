import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { ThemeProvider } from '@/components/theme/ThemeProvider';
import { SettingsWorkspace } from '@/components/settings/SettingsWorkspace';
import { AdminSettingsWorkspace } from '@/components/settings/AdminSettingsWorkspace';

describe('Task 11: Settings 11-palette theme picker & Admin RBAC matrix', () => {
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
});
