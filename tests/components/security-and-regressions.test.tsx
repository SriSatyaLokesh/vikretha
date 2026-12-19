import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { buildSalesExportRows, sanitizeSpreadsheetCell } from '@/lib/export-xlsx';
import { canAccessRoute, resolvePermissions } from '@/lib/rbac';
import { BillingWorkspace } from '@/components/billing/BillingWorkspace';
import { DashboardWorkspace } from '@/components/dashboard/DashboardWorkspace';
import { AreaChart } from '@/components/charts/AreaChart';

describe('Review fixes: Security, RBAC, POS validation & chart sync', () => {
  it('neutralizes spreadsheet formula injection in exported sales cells', () => {
    expect(sanitizeSpreadsheetCell('=CMD|calc')).toBe("'=CMD|calc");
    expect(sanitizeSpreadsheetCell('+1234')).toBe("'+1234");
    expect(sanitizeSpreadsheetCell('-100')).toBe("'-100");
    expect(sanitizeSpreadsheetCell('@SUM(A1)')).toBe("'@SUM(A1)");

    const rows = buildSalesExportRows(
      [
        {
          saleId: '20261218-0001',
          total: 100,
          customer_name: '=HYPERLINK("http://evil")',
          items: [{ name: '+BadItem', qty: 1, price: 100 }],
        },
      ],
      { includePii: false, includeProfit: false },
    );
    expect(rows[0].Customer).toBe("'=HYPERLINK(\"http://evil\")");
    expect(String(rows[0].Items).startsWith("'+")).toBe(true);
  });

  it('restricts adminSettings route strictly to owner role', () => {
    const adminCtx = resolvePermissions(
      { authorized_emails: ['admin@shop.com'], staff_roles: { 'admin@shop.com': 'admin' } },
      'admin@shop.com',
    );
    const ownerCtx = resolvePermissions(
      { authorized_emails: ['owner@shop.com'], staff_roles: { 'owner@shop.com': 'owner' } },
      'owner@shop.com',
    );
    expect(canAccessRoute(adminCtx, 'adminSettings')).toBe(false);
    expect(canAccessRoute(ownerCtx, 'adminSettings')).toBe(true);
  });

  it('prevents Billing double-submit, negative split amounts, and invalid customer phone', async () => {
    const user = userEvent.setup();
    let resolveSale: (() => void) | null = null;
    const onSubmitSale = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveSale = resolve;
        }),
    );

    render(
      <BillingWorkspace
        inventory={[{ id: 'i1', name: 'Rice', price: 100, purchase_price: 70, stock: 10, unit: 'kg' }]}
        customers={[]}
        canViewCustomers={false}
        currency="Rs."
        locale="en-IN"
        onSubmitSale={onSubmitSale}
      />,
    );

    await user.click(screen.getByRole('button', { name: /Rice/i }));

    // Negative split check
    await user.click(screen.getByRole('radio', { name: 'Split' }));
    await user.type(screen.getByLabelText('Cash'), '-50');
    await user.type(screen.getByLabelText('UPI'), '150');
    await user.click(screen.getByRole('button', { name: /Complete Sale/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/negative/i);
    expect(onSubmitSale).not.toHaveBeenCalled();

    // Invalid phone check
    await user.click(screen.getByRole('radio', { name: 'Cash' }));
    await user.type(screen.getByLabelText(/Customer Phone/i), '12345');
    await user.click(screen.getByRole('button', { name: /Complete Sale/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/phone/i);
    expect(onSubmitSale).not.toHaveBeenCalled();

    // Clear phone and test rapid double submit lock
    await user.clear(screen.getByLabelText(/Customer Phone/i));
    await user.keyboard('{Control>}{Enter}{/Control}{Control>}{Enter}{/Control}');
    expect(onSubmitSale).toHaveBeenCalledTimes(1);
    resolveSale?.();
  });

  it('sums hasSizes stock in Dashboard low-stock watchlist and updates AreaChart activeIdx after async load', () => {
    const { rerender } = render(
      <DashboardWorkspace
        todayRevenue={0}
        todayCount={0}
        todayProfit={0}
        monthRevenue={0}
        lowStockItems={[
          {
            id: 's1',
            name: 'Shirt',
            stock: 0,
            hasSizes: true,
            sizes: { M: { stock: 2 }, L: { stock: 1 } },
            unit: 'pcs',
            threshold: 5,
          },
        ]}
        chart7d={[]}
        chart30d={[]}
        canViewCostPrice={false}
        currency="Rs."
        locale="en-IN"
        onOpenBilling={vi.fn()}
        onOpenInventory={vi.fn()}
      />,
    );
    expect(screen.getByText('3 pcs')).toBeInTheDocument();

    const { rerender: rerenderChart } = render(
      <AreaChart ariaLabel="7-day trend" data={[]} formatValue={(v) => `Rs. ${v}`} />,
    );
    rerenderChart(
      <AreaChart
        ariaLabel="7-day trend"
        data={[
          { label: 'Mon', value: 100 },
          { label: 'Tue', value: 450, isToday: true },
        ]}
        formatValue={(v) => `Rs. ${v}`}
      />,
    );
    expect(screen.getByText(/Tue \(Today\): Rs\. 450/)).toBeInTheDocument();
    void rerender;
  });
});
