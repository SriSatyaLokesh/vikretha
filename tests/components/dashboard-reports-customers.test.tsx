import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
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
        currency="Rs."
        locale="en-IN"
        onOpenBilling={vi.fn()}
        onOpenInventory={vi.fn()}
      />,
    );

    expect(screen.queryByText(/Today Profit/i)).not.toBeInTheDocument();
    expect(screen.getByText(/7-Day Sales Trend/i)).toBeInTheDocument();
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
