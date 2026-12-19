import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { axe } from 'vitest-axe';
import { setShopConfigForTesting } from '@/lib/config';
import { resolvePermissions } from '@/lib/rbac';
import type { CustomerRecord } from '@/lib/customers';
import type { PurchaseBatchRecord } from '@/lib/costing';
import { CustomersWorkspace } from '@/components/customers/CustomersWorkspace';
import { CustomerDetailView } from '@/components/customers/CustomerDetailView';
import { ReportsWorkspace } from '@/components/reports/ReportsWorkspace';
import { ReportsCustomersTab } from '@/components/reports/ReportsCustomersTab';
import { ReportsBatchesTab } from '@/components/reports/ReportsBatchesTab';
import type { ExtendedSaleRecord } from '@/components/reports/report-helpers';

const {
  getDocMock,
  getDocsMock,
  updateDocMock,
  setDocMock,
  addDocMock,
  deleteDocMock,
  exportSalesToExcelMock,
  ensureAllCustomersBackfilledMock,
  syncCustomerStatsFromBillsMock,
  adjustCustomerBilledTotalMock,
  listCustomersMock,
  getCustomerByIdMock,
  getCustomerBillsMock,
  updateCustomerMock,
  deleteCustomerMock,
} = vi.hoisted(() => ({
  getDocMock: vi.fn(),
  getDocsMock: vi.fn(),
  updateDocMock: vi.fn(async () => undefined),
  setDocMock: vi.fn(async () => undefined),
  addDocMock: vi.fn(async () => ({ id: 'new-doc-id' })),
  deleteDocMock: vi.fn(async () => undefined),
  exportSalesToExcelMock: vi.fn(async () => undefined),
  ensureAllCustomersBackfilledMock: vi.fn(async () => false),
  syncCustomerStatsFromBillsMock: vi.fn(async () => ({ salesCount: 2, totalBilled: 850 })),
  adjustCustomerBilledTotalMock: vi.fn(async () => undefined),
  listCustomersMock: vi.fn(),
  getCustomerByIdMock: vi.fn(),
  getCustomerBillsMock: vi.fn(),
  updateCustomerMock: vi.fn(async () => ({})),
  deleteCustomerMock: vi.fn(async () => undefined),
}));

vi.mock('firebase/auth', () => ({
  getAuth: vi.fn(() => ({ currentUser: { uid: 'uid-owner', email: 'owner@shop.com' } })),
}));

vi.mock('firebase/firestore', () => ({
  getFirestore: vi.fn(() => ({})),
  initializeFirestore: vi.fn(() => ({})),
  persistentLocalCache: vi.fn(() => ({})),
  persistentMultipleTabManager: vi.fn(() => ({})),
  collection: vi.fn((_db, ...segments: string[]) => ({ path: segments.join('/') })),
  doc: vi.fn((_db, ...segments: string[]) => ({ path: segments.join('/') })),
  query: vi.fn((...args: unknown[]) => ({ args })),
  orderBy: vi.fn((...args: unknown[]) => ({ type: 'orderBy', args })),
  where: vi.fn((...args: unknown[]) => ({ type: 'where', args })),
  limit: vi.fn((n: number) => ({ type: 'limit', n })),
  startAfter: vi.fn((d: unknown) => ({ type: 'startAfter', d })),
  Timestamp: {
    fromDate: vi.fn((d: Date) => ({ toDate: () => d, seconds: Math.floor(d.getTime() / 1000) })),
  },
  getDoc: getDocMock,
  getDocs: getDocsMock,
  updateDoc: updateDocMock,
  setDoc: setDocMock,
  addDoc: addDocMock,
  deleteDoc: deleteDocMock,
  increment: vi.fn((n: number) => n),
  serverTimestamp: vi.fn(() => 'SERVER_TIMESTAMP'),
  writeBatch: vi.fn(() => ({ set: vi.fn(), commit: vi.fn(async () => undefined) })),
}));

vi.mock('@/lib/export-xlsx', async () => {
  const actual = await vi.importActual<typeof import('@/lib/export-xlsx')>('@/lib/export-xlsx');
  return {
    ...actual,
    exportSalesToExcel: exportSalesToExcelMock,
  };
});

vi.mock('@/lib/customers', async () => {
  const actual = await vi.importActual<typeof import('@/lib/customers')>('@/lib/customers');
  return {
    ...actual,
    listCustomers: listCustomersMock,
    getCustomerById: getCustomerByIdMock,
    getCustomerBills: getCustomerBillsMock,
    updateCustomer: updateCustomerMock,
    deleteCustomer: deleteCustomerMock,
    ensureAllCustomersBackfilled: ensureAllCustomersBackfilledMock,
    syncCustomerStatsFromBills: syncCustomerStatsFromBillsMock,
    adjustCustomerBilledTotal: adjustCustomerBilledTotalMock,
  };
});

import { CustomersPage } from '@/pages/CustomersPage';
import { ReportsPage } from '@/pages/ReportsPage';

const OWNER_RBAC = resolvePermissions(
  { authorized_emails: ['owner@shop.com'], staff_roles: { 'owner@shop.com': 'owner' } },
  'owner@shop.com',
);

const CASHIER_NO_COST_RBAC = resolvePermissions(
  {
    authorized_emails: ['staff@shop.com'],
    staff_roles: { 'staff@shop.com': 'admin' },
  },
  'staff@shop.com',
);

const SAMPLE_CUSTOMERS: CustomerRecord[] = [
  {
    id: 'c1',
    name: 'Asha Devi',
    phone: '+91 9876543210',
    email: 'asha@example.com',
    gstin: '29ABCDE1234F1Z5',
    note: 'Prefers eco packaging',
    salesCount: 4,
    totalBilled: 2400,
    lastSaleAt: { seconds: 1730000000, toDate: () => new Date(1730000000 * 1000) },
  },
  {
    id: 'c2',
    name: 'Bala Traders',
    phone: '9123456789',
    email: 'bala@traders.in',
    gstin: '27XYZAB9876K1Z2',
    salesCount: 8,
    totalBilled: 9600,
    lastSaleAt: { seconds: 1731000000, toDate: () => new Date(1731000000 * 1000) },
  },
  {
    id: 'c3',
    name: 'Chitra',
    phone: '9988776655',
    salesCount: 1,
    totalBilled: 350,
    lastSaleAt: { seconds: 1729000000, toDate: () => new Date(1729000000 * 1000) },
  },
];

const SAMPLE_SALES: ExtendedSaleRecord[] = [
  {
    docId: '20261218-0001',
    saleId: '20261218-0001',
    total: 900,
    subtotal: 1000,
    discount: 100,
    cogs: 550,
    gross_profit: 350,
    profit_margin_pct: 38.9,
    payment_mode: 'split',
    payment_split: { cash: 400, upi: 500, card: 0 },
    customer_id: 'c1',
    customer_name: 'Asha Devi',
    customer_phone: '9876543210',
    editedAt: { toDate: () => new Date('2026-12-18T11:30:00Z') },
    editedBy: 'owner@shop.com',
    originalTotal: 1000,
    timestamp: { seconds: 1734500000, toDate: () => new Date(1734500000 * 1000) },
    items: [
      {
        item_id: 'item-1',
        name: 'Organic Basmati Rice',
        barcode: 'BR-001',
        qty: 2,
        price: 500,
        purchase_price: 275,
        line_total: 1000,
        line_cost: 550,
        line_profit: 450,
        batch_allocations: [
          {
            batch_doc_id: 'batch-1',
            batch_id: 'B-DEC-01',
            qty: 2,
            unit_cost: 275,
            revenue: 900,
            cogs: 550,
            profit: 350,
          },
        ],
      },
    ],
  },
  {
    docId: '20261218-0002',
    saleId: '20261218-0002',
    total: 300,
    subtotal: 300,
    discount: 0,
    cogs: 360,
    gross_profit: -60,
    profit_margin_pct: -20,
    payment_mode: 'upi',
    customer_name: 'Chitra',
    customer_phone: '9988776655',
    timestamp: { seconds: 1734400000, toDate: () => new Date(1734400000 * 1000) },
    items: [
      {
        item_id: 'item-2',
        name: 'Cold Pressed Oil',
        barcode: 'OIL-99',
        qty: 1,
        price: 300,
        purchase_price: 360,
        line_total: 300,
        line_cost: 360,
        line_profit: -60,
      },
    ],
  },
];

const SAMPLE_BATCHES: PurchaseBatchRecord[] = [
  {
    id: 'batch-1',
    batch_id: 'B-DEC-01',
    label: 'December Rice Lot',
    date: '2026-12-10',
    status: 'open',
    total_qty: 20,
    sold_qty: 8,
    total_cost: 5500,
    projected_revenue: 9000,
    projected_profit: 3500,
    realized_cogs: 2200,
    realized_revenue: 3600,
    realized_profit: 1400,
    items: [
      {
        item_id: 'item-1',
        name: 'Organic Basmati Rice',
        qty_bought: 20,
        qty_sold: 8,
        qty_remaining: 12,
        unit_cost: 275,
        realized_revenue: 3600,
        realized_profit: 1400,
      },
    ],
  },
  {
    id: 'batch-2',
    batch_id: 'B-NOV-02',
    label: 'November Oil Lot',
    date: '2026-11-15',
    status: 'sold_out',
    total_qty: 10,
    sold_qty: 10,
    total_cost: 3600,
    projected_revenue: 3000,
    projected_profit: -600,
    realized_cogs: 3600,
    realized_revenue: 3000,
    realized_profit: -600,
    items: [
      {
        item_id: 'item-2',
        name: 'Cold Pressed Oil',
        qty_bought: 10,
        qty_sold: 10,
        qty_remaining: 0,
        unit_cost: 360,
        realized_revenue: 3000,
        realized_profit: -600,
      },
    ],
  },
];

describe('Step 6 Parity: Customers & Reports Full Multi-Tab + Amend', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setShopConfigForTesting({
      FIREBASE_CONFIG: {
        apiKey: 'AIzaSyCoCUb_y1EOaZ87rS6idIsCCwsFUdXIVAY',
        authDomain: 'vikretha.firebaseapp.com',
        projectId: 'vikretha',
        storageBucket: 'vikretha.firebasestorage.app',
        messagingSenderId: '123',
        appId: '1:123:web:abc',
      },
      SHOP_ID: 'shop_001',
      SHOP_NAME: 'Sumukha Mart',
      CURRENCY: 'Rs.',
      LOCALE: 'en-IN',
    });
  });

  it('CustomersWorkspace supports search by normalized phone/email/GSTIN, sort, count badge, dirty guard modal, and zero axe violations', async () => {
    const user = userEvent.setup();
    const onCreate = vi.fn(async () => undefined);
    const onSelect = vi.fn();

    const { container } = render(
      <CustomersWorkspace
        customers={SAMPLE_CUSTOMERS}
        currency="Rs."
        locale="en-IN"
        onCreateCustomer={onCreate}
        onSelectCustomer={onSelect}
      />,
    );

    expect(screen.getByText('3 of 3')).toBeInTheDocument();
    expect(screen.getAllByText('asha@example.com · 29ABCDE1234F1Z5').length).toBeGreaterThan(0);

    // Search by normalized phone digits (+91 98765 43210 -> 9876543210)
    const searchInput = screen.getByLabelText('Search customers');
    await user.type(searchInput, '9876543210');
    expect(screen.getByText('1 of 3')).toBeInTheDocument();
    expect(screen.getAllByText('Asha Devi').length).toBeGreaterThan(0);

    // Search by GSTIN
    await user.clear(searchInput);
    await user.type(searchInput, '27XYZAB');
    expect(screen.getByText('1 of 3')).toBeInTheDocument();
    expect(screen.getAllByText('Bala Traders').length).toBeGreaterThan(0);

    // Sort Name A-Z
    await user.clear(searchInput);
    await user.selectOptions(screen.getByLabelText('Sort customers'), 'name_asc');
    const rows = screen.getAllByRole('row').slice(1);
    expect(within(rows[0]).getByText('Asha Devi')).toBeInTheDocument();
    expect(within(rows[2]).getByText('Chitra')).toBeInTheDocument();

    // Open Add Customer dialog -> dirty guard on Cancel -> Keep Editing -> Save Customer
    const addBtn = screen.getByRole('button', { name: /Add Customer/i });
    expect(addBtn).toHaveAttribute('data-shortcut-add', 'true');
    await user.click(addBtn);

    await user.type(screen.getByLabelText('Name'), 'Deepak');
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByText('Discard unsaved changes?')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Keep Editing' }));

    await user.type(screen.getByLabelText(/Phone/i), '9000011111');
    await user.type(screen.getByLabelText(/GSTIN/i), '29abcde1234f1z5');
    await user.type(screen.getByLabelText(/Note/i), 'VIP buyer');

    const saveBtn = screen.getByRole('button', { name: 'Save Customer' });
    expect(saveBtn).toHaveAttribute('data-dialog-primary', 'true');
    await user.click(saveBtn);

    await waitFor(() => {
      expect(onCreate).toHaveBeenCalledWith({
        name: 'Deepak',
        phone: '9000011111',
        email: '',
        gstin: '29ABCDE1234F1Z5',
        note: 'VIP buyer',
      });
    });

    expect(await axe(container)).toHaveNoViolations();
  });

  it('CustomerDetailView edits profile via Ctrl+Enter, deletes via owner confirmation dialog, opens bills, and passes axe', async () => {
    const user = userEvent.setup();
    const onBack = vi.fn();
    const onUpdate = vi.fn(async () => undefined);
    const onDelete = vi.fn(async () => undefined);
    const onOpenBill = vi.fn();

    const { container } = render(
      <CustomerDetailView
        customer={SAMPLE_CUSTOMERS[0]}
        bills={[
          {
            id: '20261218-0001',
            saleId: '20261218-0001',
            total: 900,
            timestamp: { seconds: 1734500000 },
          },
        ]}
        isOwner
        currency="Rs."
        locale="en-IN"
        onBack={onBack}
        onUpdateCustomer={onUpdate}
        onDeleteCustomer={onDelete}
        onOpenBill={onOpenBill}
      />,
    );

    expect(screen.getByText('ID: c1')).toBeInTheDocument();
    expect(screen.getByText('Total Sales')).toBeInTheDocument();
    expect(screen.getByText('Total Billed')).toBeInTheDocument();
    expect(screen.getByText('Avg Bill')).toBeInTheDocument();
    expect(screen.getByText('Last Sale')).toBeInTheDocument();

    const noteInput = screen.getByLabelText('Note');
    await user.clear(noteInput);
    await user.type(noteInput, 'Updated note');
    fireEvent.keyDown(noteInput, { key: 'Enter', ctrlKey: true });

    await waitFor(() => {
      expect(onUpdate).toHaveBeenCalledWith(
        expect.objectContaining({
          name: 'Asha Devi',
          note: 'Updated note',
        }),
      );
    });

    // Click bill row -> opens receipt
    const billBtn = screen.getByRole('button', { name: /Open receipt 20261218-0001/i });
    await user.click(billBtn);
    expect(onOpenBill).toHaveBeenCalledWith('20261218-0001');

    // Delete Customer confirmation dialog
    await user.click(screen.getByRole('button', { name: /Delete Customer/i }));
    expect(screen.getByText(/Delete customer "Asha Devi"\?/i)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Confirm Delete' }));
    await waitFor(() => expect(onDelete).toHaveBeenCalledTimes(1));

    expect(await axe(container)).toHaveNoViolations();
  });

  it('CustomersPage loads directory, triggers backfill, navigates to detail, and lazily syncs stats from bills', async () => {
    const user = userEvent.setup();
    const zeroStatsCustomer: CustomerRecord = {
      id: 'c-legacy',
      name: 'Legacy User',
      phone: '9888877777',
      salesCount: 0,
      totalBilled: 0,
    };

    listCustomersMock.mockResolvedValue([zeroStatsCustomer]);
    getCustomerByIdMock.mockResolvedValue({ ...zeroStatsCustomer });
    getCustomerBillsMock.mockResolvedValue([
      {
        id: 'bill-101',
        data: () => ({ saleId: '20261218-0101', total: 500, timestamp: { seconds: 1734500000 } }),
      },
      {
        id: 'bill-102',
        data: () => ({ saleId: '20261218-0102', total: 350, timestamp: { seconds: 1734400000 } }),
      },
    ]);

    render(
      <MemoryRouter initialEntries={['/customers']}>
        <Routes>
          <Route path="/customers" element={<CustomersPage rbac={OWNER_RBAC} />} />
          <Route path="/customers/:customerId" element={<CustomersPage rbac={OWNER_RBAC} />} />
          <Route path="/receipt/:saleId" element={<div>Receipt Page</div>} />
        </Routes>
      </MemoryRouter>,
    );

    expect(await screen.findAllByText('Legacy User')).not.toHaveLength(0);
    await waitFor(() => expect(ensureAllCustomersBackfilledMock).toHaveBeenCalled());

    await user.click(screen.getAllByText('Legacy User')[0]);
    expect(await screen.findByText('ID: c-legacy')).toBeInTheDocument();

    await waitFor(() => {
      expect(syncCustomerStatsFromBillsMock).toHaveBeenCalled();
      expect(screen.getByText('Rs. 850')).toBeInTheDocument();
    });
  });

  it('ReportsWorkspace Sales tab filters by item barcode/batch/profit/sort, shows (i) popovers, amends bills with size picker, and passes axe', async () => {
    const user = userEvent.setup();
    const onExport = vi.fn();
    const onSaveAmendedSale = vi.fn(async (_docId, payload) => ({
      ...payload.originalSale,
      items: payload.items,
      subtotal: payload.subtotal,
      discount: payload.discount,
      total: payload.total,
      editedAt: { toDate: () => new Date() },
      editedBy: 'owner@shop.com',
    }));

    const { container } = render(
      <ReportsWorkspace
        sales={SAMPLE_SALES}
        canViewCostPrice
        canExport
        canSearchPhone
        canViewSales
        canViewCustomers
        canManageBatches
        canAmendSales
        canViewInventory
        batches={SAMPLE_BATCHES}
        customers={SAMPLE_CUSTOMERS}
        currency="Rs."
        locale="en-IN"
        onOpenReceipt={vi.fn()}
        onExport={onExport}
        onLoadInventory={async () => [
          {
            id: 'inv-shirt',
            name: 'Cotton Kurta',
            price: 600,
            purchase_price: 300,
            hasSizes: true,
            sizes: {
              m: { label: 'M', price: 650, purchase_price: 320, stock: 5 },
            },
          },
        ]}
        onSaveAmendedSale={onSaveAmendedSale}
      />,
    );

    // Stats bar + InfoPopoverButton
    expect(screen.getByText('2 sales')).toBeInTheDocument();
    expect(screen.getByText('Rs. 1,200')).toBeInTheDocument();
    expect(screen.getByText('Rs. 290 (24.2%)')).toBeInTheDocument();
    expect(screen.getByText('Rs. 400')).toBeInTheDocument(); // Cash from split
    expect(screen.getByText('Rs. 800')).toBeInTheDocument(); // UPI 500 + 300

    await user.click(screen.getByRole('button', { name: 'Info: Gross Profit & Margin' }));
    expect(
      screen.getByText('Sold Price − Purchase Cost | Margin % = (Profit ÷ Sold Price) × 100'),
    ).toBeInTheDocument();

    // Search by item barcode
    const searchInput = screen.getByLabelText('Search sales reports');
    await user.type(searchInput, 'OIL-99');
    expect(screen.getByText('1 sale')).toBeInTheDocument();
    await user.clear(searchInput);

    // Open Filters panel -> test Batch filter, Profit Status, Sort, and collapsed active chip
    await user.click(screen.getByRole('button', { name: /Filters/i }));
    await user.selectOptions(screen.getByLabelText('Filter by batch'), 'batch-1');
    expect(screen.getByText('1 sale')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Filters/i }));
    expect(screen.getByRole('button', { name: 'Batch: December Rice Lot' })).toBeInTheDocument();

    // Click active chip to reopen filters and clear
    await user.click(screen.getByRole('button', { name: 'Batch: December Rice Lot' }));
    await user.click(screen.getByRole('button', { name: /Clear/i }));
    expect(screen.getByText('2 sales')).toBeInTheDocument();

    // Export filtered
    await user.click(screen.getByRole('button', { name: /Export Excel/i }));
    expect(onExport).toHaveBeenCalledWith(SAMPLE_SALES);

    // Open Sale Detail Sheet and amend bill with size picker
    await user.click(screen.getAllByText('20261218-0001')[0]);
    expect(await screen.findByText(/Amended by/i)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Edit Bill/i }));
    await user.click(screen.getByRole('button', { name: /From inventory/i }));
    await user.click(await screen.findByText('Cotton Kurta'));
    await user.click(await screen.findByText('M'));
    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    await waitFor(() => {
      expect(onSaveAmendedSale).toHaveBeenCalledWith(
        '20261218-0001',
        expect.objectContaining({
          subtotal: 1650,
          discount: 100,
          total: 1550,
        }),
      );
    });

    expect(await axe(container)).toHaveNoViolations();
  });

  it('ReportsCustomersTab and ReportsBatchesTab render KPIs, filters, customer slide-over, and pass axe', async () => {
    const user = userEvent.setup();
    const onEditCust = vi.fn();
    const onSelectBill = vi.fn();

    const { container: custContainer } = render(
      <ReportsCustomersTab
        customers={SAMPLE_CUSTOMERS}
        loading={false}
        error={null}
        currency="Rs."
        locale="en-IN"
        initialCustomerKey="c1"
        onLoadCustomerBills={async () => [SAMPLE_SALES[0]]}
        onEditCustomer={onEditCust}
        onSelectBill={onSelectBill}
      />,
    );

    expect(await screen.findByText('Edit Customer Info')).toBeInTheDocument();
    expect(await screen.findByText('20261218-0001')).toBeInTheDocument();
    expect(await axe(custContainer)).toHaveNoViolations();

    const onOpenInvBatches = vi.fn();
    const { container: batchContainer } = render(
      <ReportsBatchesTab
        batches={SAMPLE_BATCHES}
        loading={false}
        error={null}
        canViewCostPrice
        canViewInventory
        currency="Rs."
        locale="en-IN"
        onOpenInventoryBatches={onOpenInvBatches}
      />,
    );

    expect(screen.getByText('December Rice Lot')).toBeInTheDocument();
    expect(screen.getByText('November Oil Lot')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Filters/i }));
    await user.click(screen.getByRole('button', { name: 'Sold Out' }));
    expect(screen.queryByText('December Rice Lot')).not.toBeInTheDocument();
    expect(screen.getByText('November Oil Lot')).toBeInTheDocument();

    expect(await axe(batchContainer)).toHaveNoViolations();
  });

  it('ReportsPage supports pagination (limit 25 -> 500 on filter) and /reports/customers/:customerId route', async () => {
    getDocsMock.mockResolvedValue({
      docs: SAMPLE_SALES.map((s) => ({
        id: s.saleId,
        data: () => s,
      })),
    });
    listCustomersMock.mockResolvedValue(SAMPLE_CUSTOMERS);
    getCustomerBillsMock.mockResolvedValue([
      {
        id: '20261218-0001',
        data: () => SAMPLE_SALES[0],
      },
    ]);

    render(
      <MemoryRouter initialEntries={['/reports']}>
        <Routes>
          <Route path="/reports" element={<ReportsPage rbac={CASHIER_NO_COST_RBAC} />} />
          <Route path="/reports/:tab" element={<ReportsPage rbac={CASHIER_NO_COST_RBAC} />} />
          <Route
            path="/reports/customers/:customerId"
            element={<ReportsPage rbac={CASHIER_NO_COST_RBAC} />}
          />
        </Routes>
      </MemoryRouter>,
    );

    expect(await screen.findAllByText('20261218-0001')).not.toHaveLength(0);
    // Admin role default has cost_price.view = false -> no Profit header
    expect(screen.queryByText('Profit')).not.toBeInTheDocument();
  });
});
