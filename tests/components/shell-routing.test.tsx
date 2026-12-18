import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { axe } from 'vitest-axe';
import { AppShell } from '@/components/layout/AppShell';
import { resolvePermissions } from '@/lib/rbac';

describe('Task 5: Responsive AppShell & RBAC navigation', () => {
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
});
