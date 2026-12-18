import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import type { InventoryItemRecord, PurchaseBatchRecord } from '@/lib/costing';
import { InventoryWorkspace } from '@/components/inventory/InventoryWorkspace';

const sampleInventory: InventoryItemRecord[] = [
  {
    id: '1',
    name: 'Basmati Rice',
    price: 120,
    purchase_price: 85,
    stock: 20,
    unit: 'kg',
    unitType: 'other',
    barcode: '8901',
    type: 'Grains',
    brand: 'IndiaGate',
    color: 'White',
  },
  {
    id: '2',
    name: 'Toor Dal',
    price: 160,
    purchase_price: 130,
    stock: 2,
    lowStockThreshold: 5,
    unit: 'kg',
    unitType: 'other',
    barcode: '8902',
    type: 'Pulses',
    brand: 'Tata',
  },
];

const sampleBatches: PurchaseBatchRecord[] = [
  {
    id: 'BATCH-20261218-A1',
    batch_id: 'BATCH-20261218-A1',
    label: 'Morning Lot',
    date: '2026-12-18',
    status: 'open',
    items: [
      {
        item_id: '1',
        name: 'Basmati Rice',
        size_key: null,
        qty_bought: 20,
        qty_sold: 0,
        qty_remaining: 20,
        unit_cost: 85,
        selling_price_at_purchase: 120,
      },
    ],
  },
];

describe('Task 9 & Step 4: Inventory RBAC gating, variants, GST/margin, filters & batches', () => {
  it('hides purchase price & margin columns when cost_price.view is false', async () => {
    const { container } = render(
      <InventoryWorkspace
        items={sampleInventory}
        batches={sampleBatches}
        canEdit
        canDelete={false}
        canViewCostPrice={false}
        canManageBatches
        currency="Rs."
        locale="en-IN"
        onSaveItem={vi.fn()}
        onRestockItem={vi.fn()}
        onDeleteItem={vi.fn()}
      />,
    );

    expect(screen.queryByText(/Purchase/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/85/)).not.toBeInTheDocument();
    expect(await axe(container)).toHaveNoViolations();
  });

  it('prompts dirty guard on Escape and flags duplicate barcodes', async () => {
    const user = userEvent.setup();
    render(
      <InventoryWorkspace
        items={sampleInventory}
        canEdit
        canDelete={false}
        canViewCostPrice
        currency="Rs."
        locale="en-IN"
        onSaveItem={vi.fn()}
        onRestockItem={vi.fn()}
        onDeleteItem={vi.fn()}
      />,
    );

    await user.click(screen.getByRole('button', { name: /Add Item/i }));
    await user.type(screen.getByLabelText(/Item Name/i), 'Wheat Flour');
    await user.type(screen.getByLabelText(/Selling Price/i), '55');
    await user.type(screen.getByLabelText(/Barcode/i), '8901');
    await user.click(screen.getByRole('button', { name: /Save Item/i }));

    expect(await screen.findByRole('alert')).toHaveTextContent(/already used/i);

    await user.keyboard('{Escape}');
    expect(screen.getByRole('dialog', { name: 'Discard unsaved changes?' })).toBeInTheDocument();
  });

  it('saves Brand, Type, Color, custom unit, and Selling/Purchase GST with live margin preview', async () => {
    const user = userEvent.setup();
    const onSaveItem = vi.fn().mockResolvedValue(undefined);
    render(
      <InventoryWorkspace
        items={sampleInventory}
        canEdit
        canDelete={false}
        canViewCostPrice
        currency="Rs."
        locale="en-IN"
        purchaseGstPct={5}
        sellingGstPct={5}
        onSaveItem={onSaveItem}
        onRestockItem={vi.fn()}
        onDeleteItem={vi.fn()}
      />,
    );

    await user.click(screen.getByRole('button', { name: /Add Item/i }));
    const dialog = screen.getByRole('dialog');

    await user.type(within(dialog).getByLabelText(/Item Name/i), 'Wood Primer');
    await user.type(within(dialog).getByLabelText(/^Brand$/i), 'Asian Paints');
    await user.type(within(dialog).getByLabelText(/^Type$/i), 'Paints');
    await user.type(within(dialog).getByLabelText(/^Color$/i), 'White');

    await user.click(within(dialog).getByRole('radio', { name: 'Other' }));
    await user.type(within(dialog).getByLabelText(/Custom unit/i), 'ltr');
    await user.type(within(dialog).getByLabelText(/^Stock$/i), '12');

    await user.type(within(dialog).getByLabelText(/Purchase Cost/i), '80');
    await user.click(within(dialog).getByLabelText(/Add GST/i, { selector: '#inv-purchase-gst-cb' }));

    await user.type(within(dialog).getByLabelText(/Selling Price/i), '100');
    await user.click(within(dialog).getByLabelText(/Add GST/i, { selector: '#inv-selling-gst-cb' }));

    expect(within(dialog).getByText(/Margin: 20%/)).toBeInTheDocument();

    await user.click(within(dialog).getByRole('button', { name: /Save Item/i }));
    expect(onSaveItem).toHaveBeenCalledTimes(1);
    expect(onSaveItem.mock.calls[0][0]).toMatchObject({
      name: 'Wood Primer',
      brand: 'Asian Paints',
      type: 'Paints',
      color: 'White',
      unitType: 'other',
      unit: 'ltr',
      stock: 12,
      price: 105,
      selling_gst_applied: true,
      selling_gst_pct: 5,
      selling_base_price: 100,
      purchase_price: 84,
      purchase_gst_applied: true,
      purchase_gst_pct: 5,
      purchase_base_price: 80,
    });
  });

  it('builds Has Colors + nested Has Sizes variants and standalone Has sizes?', async () => {
    const user = userEvent.setup();
    const onSaveItem = vi.fn().mockResolvedValue(undefined);
    render(
      <InventoryWorkspace
        items={sampleInventory}
        canEdit
        canDelete={false}
        canViewCostPrice
        currency="Rs."
        locale="en-IN"
        onSaveItem={onSaveItem}
        onRestockItem={vi.fn()}
        onDeleteItem={vi.fn()}
      />,
    );

    // 1) Color + Size variants
    await user.click(screen.getByRole('button', { name: /Add Item/i }));
    let dialog = screen.getByRole('dialog');
    await user.type(within(dialog).getByLabelText(/Item Name/i), 'Polo Shirt');
    await user.type(within(dialog).getByLabelText(/Selling Price/i), '499');
    await user.click(within(dialog).getByLabelText(/Has Colors/i));
    await user.click(within(dialog).getByLabelText(/^Has Sizes$/i));

    await user.type(within(dialog).getByLabelText(/Color name/i), 'Blue');
    await user.type(within(dialog).getByLabelText(/Size label/i), 'M');
    await user.clear(within(dialog).getByLabelText(/Size quantity/i));
    await user.type(within(dialog).getByLabelText(/Size quantity/i), '4');

    await user.click(within(dialog).getByRole('button', { name: /Save Item/i }));
    expect(onSaveItem).toHaveBeenCalledTimes(1);
    expect(onSaveItem.mock.calls[0][0]).toMatchObject({
      name: 'Polo Shirt',
      has_colors: true,
      has_sizes: true,
      stock: 4,
      variants: [{ color: 'Blue', size: 'M', qty: 4 }],
    });

    // 2) Standalone Has sizes?
    await user.click(screen.getByRole('button', { name: /Add Item/i }));
    dialog = screen.getByRole('dialog');
    await user.type(within(dialog).getByLabelText(/Item Name/i), 'PVC Pipe');
    await user.type(within(dialog).getByLabelText(/Selling Price/i), '250');
    await user.click(within(dialog).getByLabelText(/Has sizes\?/i));

    await user.type(within(dialog).getByLabelText(/Size label/i), '10x12');
    await user.type(within(dialog).getByLabelText(/Size color/i), 'White');
    await user.type(within(dialog).getByLabelText(/Size width/i), '4ft');
    await user.type(within(dialog).getByLabelText(/Size PSI/i), '150');
    await user.clear(within(dialog).getByLabelText(/Size quantity/i));
    await user.type(within(dialog).getByLabelText(/Size quantity/i), '3');

    await user.click(within(dialog).getByRole('button', { name: /Save Item/i }));
    expect(onSaveItem).toHaveBeenCalledTimes(2);
    expect(onSaveItem.mock.calls[1][0]).toMatchObject({
      name: 'PVC Pipe',
      hasSizes: true,
      sizes: {
        '10x12-white': {
          label: '10x12',
          color: 'White',
          width: '4ft',
          psi: '150',
          stock: 3,
        },
      },
    });
  });

  it('filters by multi-select Type/Brand/Batch + Price min-max and opens ItemBatchBreakdownDialog', async () => {
    const user = userEvent.setup();
    render(
      <InventoryWorkspace
        items={sampleInventory}
        batches={sampleBatches}
        canEdit
        canDelete={false}
        canViewCostPrice
        canManageBatches
        currency="Rs."
        locale="en-IN"
        onSaveItem={vi.fn()}
        onRestockItem={vi.fn()}
        onDeleteItem={vi.fn()}
      />,
    );

    // Filter by Type = Grains -> hides Toor Dal
    await user.click(screen.getByRole('button', { name: /Filter by type/i }));
    await user.click(screen.getByRole('checkbox', { name: 'Grains' }));
    await user.keyboard('{Escape}');

    expect(screen.getAllByText('Basmati Rice').length).toBeGreaterThan(0);
    expect(screen.queryByText('Toor Dal')).not.toBeInTheDocument();

    // Reset filters -> both items return
    await user.click(screen.getByRole('button', { name: /^Reset$/i }));
    expect(screen.getAllByText('Toor Dal').length).toBeGreaterThan(0);

    // Price filter Min 140 -> hides Basmati Rice (120)
    await user.type(screen.getByLabelText(/Minimum price/i), '140');
    expect(screen.queryByText('Basmati Rice')).not.toBeInTheDocument();
    expect(screen.getAllByText('Toor Dal').length).toBeGreaterThan(0);
    await user.click(screen.getByRole('button', { name: /^Reset$/i }));

    // Open ItemBatchBreakdownDialog from batch peek button
    const batchPeekBtns = screen.getAllByRole('button', { name: /1 batch/i });
    await user.click(batchPeekBtns[0]);
    const breakdownDialog = screen.getByRole('dialog', { name: /Stock by Batch — Basmati Rice/i });
    expect(within(breakdownDialog).getByText('Morning Lot')).toBeInTheDocument();
    expect(within(breakdownDialog).getByText('20 / 0')).toBeInTheDocument();
  });

  it('defaults standalone Restock GST to purchaseGstPct and logs restock to purchase batch', async () => {
    const user = userEvent.setup();
    const onRestockItem = vi.fn().mockResolvedValue(undefined);
    render(
      <InventoryWorkspace
        items={sampleInventory}
        batches={sampleBatches}
        canEdit
        canDelete={false}
        canViewCostPrice
        canManageBatches
        currency="Rs."
        locale="en-IN"
        purchaseGstPct={5}
        onSaveItem={vi.fn()}
        onRestockItem={onRestockItem}
        onDeleteItem={vi.fn()}
      />,
    );

    const restockBtn = screen.getAllByRole('button', { name: /Restock Basmati Rice/i })[0];
    await user.click(restockBtn);

    const dialog = screen.getByRole('dialog', { name: /Restock Basmati Rice/i });
    await user.type(within(dialog).getByLabelText(/Incoming Quantity/i), '10');
    await user.clear(within(dialog).getByLabelText(/Unit Purchase Cost/i));
    await user.type(within(dialog).getByLabelText(/Unit Purchase Cost/i), '100');
    await user.click(within(dialog).getByLabelText(/Add GST to unit cost/i));

    expect(within(dialog).getByLabelText(/GST percentage/i)).toHaveValue(5);

    await user.selectOptions(within(dialog).getByLabelText(/Restock batch/i), 'BATCH-20261218-A1');
    await user.click(within(dialog).getByRole('button', { name: /Confirm Restock/i }));

    expect(onRestockItem).toHaveBeenCalledWith(
      sampleInventory[0],
      10,
      105,
      { enabled: true, targetBatchId: 'BATCH-20261218-A1' },
    );
  });
});
