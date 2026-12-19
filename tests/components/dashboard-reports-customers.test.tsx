import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { buildSalesExportRows } from '@/lib/export-xlsx';
import { DashboardWorkspace } from '@/components/dashboard/DashboardWorkspace';
import { CustomersWorkspace } from '@/components/customers/CustomersWorkspace';
import { ReportsWorkspace } from '@/components/reports/ReportsWorkspace';

describe('Task 10: Dashboard, Customers, Reports & PII/Profit export gating', () => {
  it('redacts phone PII and profit/COGS from export rows when permissions are false', () => {
    const sampleSales = [
      {
        saleId: '20261218-0001',
        total: 500,
        cogs: 320,
        gross_profit: 180,
        payment_mode: 'cash',
        customer_name: 'Asha',
        customer_phone: '9876543210',
        items: [{ name: 'Rice', qty: 2, price: 250 }],
      },
    ];

    const redacted = buildSalesExportRows(sampleSales, { includePii: false, includeProfit: false });
    expect(redacted[0]).not.toHaveProperty('Customer Phone');
    expect(redacted[0]).not.toHaveProperty('COGS');
    expect(redacted[0]).not.toHaveProperty('Gross Profit');

    const full = buildSalesExportRows(sampleSales, { includePii: true, includeProfit: true });
    expect(full[0]['Customer Phone']).toBe('9876543210');
    expect(full[0]['Gross Profit']).toBe(180);
  });

  it('renders DashboardWorkspace with RBAC profit gating and zero axe violations', async () => {
    const { container } = render(
      <DashboardWorkspace
        todayRevenue={4200}
        todayCount={14}
        todayProfit={1100}
        weekRevenue={18500}
        weekCount={42}
        monthRevenue={64000}
        lowStockItems={[{ id: '1', name: 'Sugar', stock: 2, unit: 'kg', lowStockThreshold: 5 }]}
        chart7d={[
          { label: 'Mon', value: 1500, count: 5 },
          { label: 'Tue', value: 4200, count: 14, isToday: true },
        ]}
        chart30d={[
          { label: 'D1', value: 1800 },
          { label: 'D30', value: 4200, isToday: true },
        ]}
        canViewCostPrice={false}
        canCreateSale={false}
        currency="Rs."
        locale="en-IN"
        onOpenBilling={vi.fn()}
        onOpenInventory={vi.fn()}
      />,
    );

    expect(screen.queryByText(/Today Profit/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Today's Batch Cost/i)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /New Sale/i })).not.toBeInTheDocument();
    expect(screen.getByText('This Week')).toBeInTheDocument();
    expect(screen.getByText(/7-Day Sales Trend/i)).toBeInTheDocument();
    expect(await axe(container)).toHaveNoViolations();
  });

  it('renders full Dashboard parity: Batch Cost card, profit margins, Monthly Report Top 5, Export menu & sync badge', async () => {
    const user = userEvent.setup();
    const onRefreshSync = vi.fn();
    const onOpenBatches = vi.fn();
    const onSelectMonth = vi.fn();
    const onExportSalesMonth = vi.fn();
    const onExportSalesAll = vi.fn();
    const onExportInventory = vi.fn();

    const { container } = render(
      <DashboardWorkspace
        todayRevenue={5000}
        todayCount={10}
        todayProfit={1250}
        weekRevenue={24000}
        weekCount={51}
        monthRevenue={80000}
        monthCount={160}
        monthProfit={20000}
        todayBatchCost={9500}
        todayBatchCount={2}
        todayBatchRealizedProfit={1800}
        todayBatchProjProfit={4200}
        lowStockItems={[]}
        chart7d={[
          { label: 'Mon', value: 3000, count: 6 },
          { label: 'Tue', value: 5000, count: 10, isToday: true },
        ]}
        chart30d={[
          { label: '1 Dec', tickLabel: '1', value: 1200 },
          { label: '18 Dec', tickLabel: '18', value: 5000, isToday: true },
        ]}
        canViewCostPrice
        canCreateSale
        canExport
        syncStatus={{ pending: false, label: 'synced 02:15 pm' }}
        monthOptions={[
          { value: '2026-11', label: 'December 2026' },
          { value: '2026-10', label: 'November 2026' },
        ]}
        selectedMonth="2026-11"
        monthlyReport={{
          loading: false,
          revenue: 80000,
          count: 160,
          grossProfit: 20000,
          marginPct: 25,
          top5: [
            { itemId: 'p1', name: 'Basmati Rice 5kg', revenue: 32000 },
            { itemId: 'p2', name: 'Groundnut Oil 1L', revenue: 18000 },
          ],
        }}
        currency="Rs."
        locale="en-IN"
        onOpenBilling={vi.fn()}
        onOpenInventory={vi.fn()}
        onOpenBatches={onOpenBatches}
        onRefreshSync={onRefreshSync}
        onSelectMonth={onSelectMonth}
        onExportSalesMonth={onExportSalesMonth}
        onExportSalesAll={onExportSalesAll}
        onExportInventory={onExportInventory}
      />,
    );

    expect(screen.getByRole('button', { name: /New Sale/i })).toBeInTheDocument();
    expect(screen.getByText("Today's Batch Cost")).toBeInTheDocument();
    expect(screen.getAllByText(/25% margin/)).toHaveLength(2);
    expect(screen.getByText(/Earned: Rs\. 1,800/)).toBeInTheDocument();
    expect(screen.getByText('Monthly Report')).toBeInTheDocument();
    expect(screen.getByText('Basmati Rice 5kg')).toBeInTheDocument();
    expect(screen.getByText('Groundnut Oil 1L')).toBeInTheDocument();

    // Sync badge manual refresh
    await user.click(screen.getByRole('button', { name: /Sync status/i }));
    expect(onRefreshSync).toHaveBeenCalledTimes(1);

    // Batch cost card navigation
    await user.click(screen.getByRole('button', { name: /Today's Batch Cost/i }));
    expect(onOpenBatches).toHaveBeenCalledTimes(1);

    // Month picker change
    await user.selectOptions(screen.getByLabelText('Select month'), '2026-10');
    expect(onSelectMonth).toHaveBeenCalledWith('2026-10');

    // Export dropdown actions
    await user.click(screen.getByRole('button', { name: /Export Excel/i }));
    await user.click(screen.getByRole('menuitem', { name: 'Sales (This Month)' }));
    expect(onExportSalesMonth).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('button', { name: /Export Excel/i }));
    await user.click(screen.getByRole('menuitem', { name: 'Sales (All Time)' }));
    expect(onExportSalesAll).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('button', { name: /Export Excel/i }));
    await user.click(screen.getByRole('menuitem', { name: 'Inventory' }));
    expect(onExportInventory).toHaveBeenCalledTimes(1);

    expect(await axe(container)).toHaveNoViolations();
  });

  it('renders CustomersWorkspace and ReportsWorkspace with zero axe violations', async () => {
    const { container: custContainer } = render(
      <CustomersWorkspace
        customers={[{ id: 'c1', name: 'Ravi', phone: '9876543210', salesCount: 3, totalBilled: 1200 }]}
        currency="Rs."
        locale="en-IN"
        onCreateCustomer={vi.fn()}
        onSelectCustomer={vi.fn()}
      />,
    );
    expect(screen.getAllByText('Ravi').length).toBeGreaterThan(0);
    expect(await axe(custContainer)).toHaveNoViolations();

    const { container: repContainer } = render(
      <ReportsWorkspace
        sales={[
          {
            saleId: '20261218-0001',
            total: 500,
            cogs: 320,
            gross_profit: 180,
            payment_mode: 'upi',
            customer_name: 'Ravi',
            items: [{ name: 'Rice', qty: 1, price: 500 }],
          },
        ]}
        canViewCostPrice={false}
        canExport
        currency="Rs."
        locale="en-IN"
        onOpenReceipt={vi.fn()}
        onExport={vi.fn()}
      />,
    );
    expect(screen.queryByText('Profit')).not.toBeInTheDocument();
    expect(await axe(repContainer)).toHaveNoViolations();
  });
});
