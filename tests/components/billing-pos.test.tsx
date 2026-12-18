import { describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { BillingWorkspace } from '@/components/billing/BillingWorkspace';
import type { InventoryItemRecord } from '@/lib/costing';

const mockItems: InventoryItemRecord[] = [
  {
    id: 'p1',
    name: 'Basmati Rice 1kg',
    price: 120,
    purchase_price: 90,
    stock: 25,
    unit: 'pkt',
    barcode: '8901',
    type: 'Grocery',
    brand: 'IndiaGate',
  },
  {
    id: 'p2',
    name: 'Cotton Kurta',
    price: 550,
    purchase_price: 350,
    stock: 10,
    unit: 'pcs',
    type: 'Apparel',
    brand: 'FabWear',
    hasSizes: true,
    sizes: {
      M: { label: 'Medium', color: 'Ivory', width: '40in', psi: 'Regular', stock: 4, price: 550, purchase_price: 350 },
      L: { label: 'Large', stock: 6, price: 580, purchase_price: 360 },
    },
  },
  {
    id: 'p3',
    name: 'Polo T-Shirt',
    price: 799,
    purchase_price: 450,
    stock: 0,
    unit: 'pcs',
    type: 'Apparel',
    brand: 'SportLine',
    has_colors: true,
    has_sizes: true,
    variants: [
      { color: 'Navy', size: 'M', qty: 3, price: 799, purchase_price: 450, barcode: 'POLO-NV-M' },
      { color: 'Navy', size: 'L', qty: 0, price: 799, purchase_price: 450, barcode: 'POLO-NV-L' },
      { color: 'Crimson', size: 'S', qty: 5, price: 820, purchase_price: 470, barcode: 'POLO-CR-S' },
    ],
  },
  {
    id: 'p4',
    name: 'Ceramic Mug',
    price: 250,
    purchase_price: 120,
    stock: 8,
    unit: 'pc',
    color: 'Matte Black',
    type: 'Home',
    brand: 'CraftCo',
    barcode: 'MUG-01',
  },
];

describe('Task 7: Billing POS keyboard workflow, focus preservation & validation', () => {
  it('supports / search focus, arrow grid navigation, focus preservation on qty +, and split validation', async () => {
    const user = userEvent.setup();
    const onSubmitSale = vi.fn().mockResolvedValue('20261218-0001');

    const { container } = render(
      <BillingWorkspace
        inventory={mockItems}
        customers={[]}
        canViewCustomers={false}
        currency="Rs."
        locale="en-IN"
        onSubmitSale={onSubmitSale}
      />,
    );

    const focusProbe = screen.getByRole('button', { name: /Other item/i });
    focusProbe.focus();
    await user.keyboard('/');
    expect(screen.getByLabelText(/Search products or scan barcode/i)).toHaveFocus();

    await user.click(screen.getByRole('button', { name: /Basmati Rice 1kg/i }));
    const incBtn = screen.getByRole('button', { name: /Increase quantity of Basmati Rice 1kg/i });
    incBtn.focus();
    await user.click(incBtn);
    expect(incBtn).toHaveFocus();

    // Verify sibling inline card stepper is rendered without nested buttons
    expect(screen.getByRole('button', { name: /Decrease card quantity of Basmati Rice 1kg/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Add one more Basmati Rice 1kg/i })).toBeInTheDocument();

    // Switch to Split payment and test mismatched split validation
    await user.click(screen.getByRole('radio', { name: 'Split' }));
    await user.keyboard('{Control>}{Enter}{/Control}');

    expect(await screen.findByRole('alert')).toHaveTextContent(/Split amounts/i);
    expect(onSubmitSale).not.toHaveBeenCalled();

    expect(await axe(container)).toHaveNoViolations();
  });

  it('prompts dirty-form confirmation when closing ad-hoc item modal with typed data', async () => {
    const user = userEvent.setup();
    render(
      <BillingWorkspace
        inventory={mockItems}
        customers={[]}
        canViewCustomers={false}
        currency="Rs."
        locale="en-IN"
        onSubmitSale={vi.fn()}
      />,
    );

    await user.click(screen.getByRole('button', { name: /Other item/i }));
    await user.type(screen.getByLabelText(/Item name/i), 'Gift Wrap');
    await user.keyboard('{Escape}');

    expect(screen.getByRole('dialog', { name: 'Discard unsaved changes?' })).toBeInTheDocument();
  });

  it('supports Type/Brand filters, flat color pill, has_colors variants picker, and color_variant barcode scan', async () => {
    const user = userEvent.setup();
    const { container } = render(
      <BillingWorkspace
        inventory={mockItems}
        customers={[]}
        canViewCustomers={false}
        currency="Rs."
        locale="en-IN"
        onSubmitSale={vi.fn()}
      />,
    );

    // Flat color pill visible for non-variant colored item
    expect(screen.getByText('Matte Black')).toBeInTheDocument();
    // Barcode visible
    expect(screen.getByText('8901')).toBeInTheDocument();

    // Type & Brand filters
    await user.selectOptions(screen.getByLabelText(/Filter by type/i), 'Apparel');
    expect(screen.queryByRole('button', { name: /Basmati Rice 1kg/i })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Cotton Kurta/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Polo T-Shirt/i })).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText(/Filter by brand/i), 'FabWear');
    expect(screen.queryByRole('button', { name: /Polo T-Shirt/i })).not.toBeInTheDocument();

    // Open hasSizes picker and verify width & psi metadata
    await user.click(screen.getByRole('button', { name: /Cotton Kurta/i }));
    const sizeDialog = screen.getByRole('dialog');
    expect(within(sizeDialog).getByText(/Medium · Ivory/i)).toBeInTheDocument();
    expect(within(sizeDialog).getByText(/W: 40in · PSI: Regular/i)).toBeInTheDocument();
    await user.keyboard('{Escape}');

    // Reset filters and open has_colors + has_sizes picker
    await user.selectOptions(screen.getByLabelText(/Filter by type/i), '');
    await user.selectOptions(screen.getByLabelText(/Filter by brand/i), '');

    await user.click(screen.getByRole('button', { name: /Polo T-Shirt/i }));
    const variantDialog = screen.getByRole('dialog');
    expect(within(variantDialog).getByText('Navy')).toBeInTheDocument();
    expect(within(variantDialog).getByText('Crimson')).toBeInTheDocument();

    // Navigate with ArrowDown to Crimson -> S (since Navy L has 0 stock and is disabled) and press Enter
    await user.keyboard('{ArrowDown}{Enter}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByText('Crimson · S')).toBeInTheDocument();
    expect(screen.getByText('In cart ✓')).toBeInTheDocument();

    // Scan color_variant barcode via search Enter
    const searchInput = screen.getByLabelText(/Search products or scan barcode/i) as HTMLInputElement;
    await user.click(searchInput);
    await user.type(searchInput, 'POLO-NV-M{Enter}');
    expect(searchInput.value).toBe('');
    expect(screen.getByText('Navy · M')).toBeInTheDocument();

    expect(await axe(container)).toHaveNoViolations();
  });

  it('supports arrow navigation from search, split Fill/Auto-fill, phone validation, and cashier lookup', async () => {
    const user = userEvent.setup();
    const onLookupCustomerByPhone = vi
      .fn()
      .mockResolvedValue({ id: 'c99', name: 'Kavya Rao', phone: '9876543210' });

    const { container } = render(
      <BillingWorkspace
        inventory={mockItems}
        customers={[]}
        canViewCustomers={false}
        currency="Rs."
        locale="en-IN"
        onLookupCustomerByPhone={onLookupCustomerByPhone}
        onSubmitSale={vi.fn()}
      />,
    );

    // ArrowRight from search moves .product-card--active to second card and Enter adds it
    const searchInput = screen.getByLabelText(/Search products or scan barcode/i);
    await user.click(searchInput);
    await user.keyboard('{ArrowRight}');
    const cards = container.querySelectorAll('.product-card');
    expect(cards[1]).toHaveClass('product-card--active');

    // Add Basmati Rice (120) via Alt+1
    await user.keyboard('{Alt>}1{/Alt}');
    expect(screen.getByRole('button', { name: /Increase quantity of Basmati Rice 1kg/i })).toBeInTheDocument();

    // Split payment Fill & Auto-fill
    await user.click(screen.getByRole('radio', { name: 'Split' }));
    expect(screen.getByText(/Total to split:/i)).toBeInTheDocument();

    await user.type(screen.getByLabelText('Cash'), '50');
    expect(screen.getByText(/Remaining:/i)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Fill UPI/i }));
    expect((screen.getByLabelText('UPI') as HTMLInputElement).value).toBe('70');
    expect(screen.getByText(/✓ Split matches total/i)).toBeInTheDocument();

    await user.clear(screen.getByLabelText('UPI'));
    await user.click(screen.getByRole('button', { name: /Auto-fill/i }));
    expect((screen.getByLabelText('UPI') as HTMLInputElement).value).toBe('70');

    // Live phone validation & cashier lookup
    const phoneInput = screen.getByLabelText(/Customer Phone/i);
    await user.type(phoneInput, '1234');
    expect(screen.getByText(/Phone must be 10 digits or start with \+91/i)).toBeInTheDocument();

    await user.clear(phoneInput);
    await user.type(phoneInput, '9876543210');
    await waitFor(() => {
      expect(onLookupCustomerByPhone).toHaveBeenCalledWith('9876543210');
      expect((screen.getByLabelText(/Customer Name/i) as HTMLInputElement).value).toBe('Kavya Rao');
    });

    expect(await axe(container)).toHaveNoViolations();
  });

  it('prompts to save ad-hoc items after sale and renders confirmation screen with live sync badge', async () => {
    const user = userEvent.setup();
    let syncCb: ((synced: boolean) => void) | null = null;
    const subscribeSaleSync = vi.fn((_saleId: string, cb: (synced: boolean) => void) => {
      syncCb = cb;
      return () => {};
    });
    const onSaveAdhocToInventory = vi.fn().mockResolvedValue(undefined);
    const onViewReceipt = vi.fn();
    const onSubmitSale = vi.fn().mockResolvedValue('20261218-0042');

    const { container } = render(
      <BillingWorkspace
        inventory={mockItems}
        customers={[]}
        canViewCustomers
        canEditInventory
        currency="Rs."
        locale="en-IN"
        onSaveAdhocToInventory={onSaveAdhocToInventory}
        subscribeSaleSync={subscribeSaleSync}
        onViewReceipt={onViewReceipt}
        onSubmitSale={onSubmitSale}
      />,
    );

    await user.click(screen.getByRole('button', { name: /Other item/i }));
    await user.type(screen.getByLabelText(/Item name/i), 'Gift Box');
    await user.type(screen.getByLabelText(/Price/i), '75');
    await user.click(screen.getByRole('button', { name: /Add to Cart/i }));

    await user.click(screen.getByRole('button', { name: /Complete Sale/i }));
    expect(onSubmitSale).toHaveBeenCalledTimes(1);

    // Ad-hoc Save to Inventory prompt appears
    const saveDialog = await screen.findByRole('dialog', { name: /Save to Inventory\?/i });
    await user.type(within(saveDialog).getByLabelText(/Starting stock/i), '12');
    await user.click(within(saveDialog).getByRole('button', { name: /Yes, Add to Inventory/i }));

    expect(onSaveAdhocToInventory).toHaveBeenCalledWith({
      name: 'Gift Box',
      price: 75,
      stock: 12,
    });

    // Confirmation view appears with pending sync badge
    expect(await screen.findByText('#20261218-0042')).toBeInTheDocument();
    expect(screen.getByText(/⏳ Syncing to server.../i)).toBeInTheDocument();

    act(() => {
      syncCb?.(true);
    });
    expect(await screen.findByText(/✓ Synced to server/i)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /View Receipt/i }));
    expect(onViewReceipt).toHaveBeenCalledWith('20261218-0042');

    expect(await axe(container)).toHaveNoViolations();
  });
});
