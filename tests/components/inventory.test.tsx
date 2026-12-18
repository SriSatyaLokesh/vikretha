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

describe('Step 5: Stock by Batches tab & BatchModals', () => {
  const sizedItem: InventoryItemRecord = {
    id: '3',
    name: 'PVC Elbow',
    price: 45,
    purchase_price: 25,
    stock: 15,
    unit: 'pcs',
    hasSizes: true,
    sizes: {
      '25mm': { label: '25mm', stock: 10 },
      '32mm': { label: '32mm', stock: 5 },
    },
  };

  const untaggedItem: InventoryItemRecord = {
    id: '4',
    name: 'Gasket Ring',
    price: 30,
    purchase_price: 15,
    stock: 12,
    unit: 'pcs',
  };

  const taggedElsewhereItem: InventoryItemRecord = {
    id: '5',
    name: 'Brass Valve',
    price: 220,
    purchase_price: 150,
    stock: 6,
    batch_id: 'BATCH-20261210-OLD',
    unit: 'pcs',
  };

  const multiBatches: PurchaseBatchRecord[] = [
    {
      id: 'BATCH-OPEN-1',
      batch_id: 'BATCH-OPEN-1',
      label: 'Morning Lot',
      date: '2026-12-18',
      status: 'open',
      total_qty: 20,
      sold_qty: 5,
      total_cost: 1700,
      items: [
        {
          item_id: '1',
          name: 'Basmati Rice',
          size_key: null,
          qty_bought: 20,
          qty_sold: 5,
          qty_remaining: 15,
          unit_cost: 85,
          selling_price_at_purchase: 120,
        },
      ],
    },
    {
      id: 'BATCH-SOLD-2',
      batch_id: 'BATCH-SOLD-2',
      label: 'Evening Clear',
      date: '2026-12-17',
      status: 'sold_out',
      total_qty: 10,
      sold_qty: 10,
      total_cost: 1300,
      items: [
        {
          item_id: '2',
          name: 'Toor Dal',
          size_key: null,
          qty_bought: 10,
          qty_sold: 10,
          qty_remaining: 0,
          unit_cost: 130,
          selling_price_at_purchase: 160,
        },
      ],
    },
  ];

  it('filters Stock by Batches tab by search, status, date, and Reset, and passes axe', async () => {
    const user = userEvent.setup();
    const { container } = render(
      <InventoryWorkspace
        items={[...sampleInventory, sizedItem, untaggedItem]}
        batches={multiBatches}
        canEdit
        canDelete
        canViewCostPrice
        canManageBatches
        currency="Rs."
        locale="en-IN"
        onSaveItem={vi.fn()}
        onRestockItem={vi.fn()}
        onDeleteItem={vi.fn()}
        onCreateNewBatch={vi.fn()}
        onEditBatchQty={vi.fn()}
        onTagItemsToBatch={vi.fn()}
        onDeleteBatch={vi.fn()}
      />,
    );

    await user.click(screen.getByRole('tab', { name: /Stock by Batches/i }));

    expect(screen.getByText('Morning Lot')).toBeInTheDocument();
    expect(screen.getByText('Evening Clear')).toBeInTheDocument();

    // Filter by status = sold_out
    await user.selectOptions(screen.getByLabelText(/Filter batches by status/i), 'sold_out');
    expect(screen.queryByText('Morning Lot')).not.toBeInTheDocument();
    expect(screen.getByText('Evening Clear')).toBeInTheDocument();

    // Reset restores both
    await user.click(screen.getByRole('button', { name: /^Reset$/i }));
    expect(screen.getByText('Morning Lot')).toBeInTheDocument();
    expect(screen.getByText('Evening Clear')).toBeInTheDocument();

    // Search by item name
    await user.type(screen.getByLabelText(/Search batches or items/i), 'Basmati');
    expect(screen.getByText('Morning Lot')).toBeInTheDocument();
    expect(screen.queryByText('Evening Clear')).not.toBeInTheDocument();

    // Clear search & filter by date
    await user.click(screen.getByRole('button', { name: /^Reset$/i }));
    await user.type(screen.getByLabelText(/Filter batches by date/i), '2026-12-17');
    expect(screen.queryByText('Morning Lot')).not.toBeInTheDocument();
    expect(screen.getByText('Evening Clear')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /^Reset$/i }));
    expect(await axe(container)).toHaveNoViolations();
  });

  it('supports + New Batch with conditional sizes, live summary, and DirtyGuardDialog', async () => {
    const user = userEvent.setup();
    const onCreateNewBatch = vi.fn().mockResolvedValue(undefined);
    render(
      <InventoryWorkspace
        items={[...sampleInventory, sizedItem]}
        batches={multiBatches}
        canEdit
        canDelete={false}
        canViewCostPrice
        canManageBatches
        currency="Rs."
        locale="en-IN"
        onSaveItem={vi.fn()}
        onRestockItem={vi.fn()}
        onDeleteItem={vi.fn()}
        onCreateNewBatch={onCreateNewBatch}
        onEditBatchQty={vi.fn()}
        onTagItemsToBatch={vi.fn()}
        onDeleteBatch={vi.fn()}
      />,
    );

    await user.click(screen.getByRole('tab', { name: /Stock by Batches/i }));
    await user.click(screen.getByRole('button', { name: /\+ New Batch/i }));

    const dialog = screen.getByRole('dialog', { name: /Receive Stock Batch/i });
    await user.type(within(dialog).getByLabelText(/Batch Label/i), 'Afternoon Shipment');
    await user.selectOptions(within(dialog).getByLabelText(/Batch item 1/i), '3');

    // Conditional size selector appears for sized item
    const sizeSelect = within(dialog).getByLabelText(/Item size 1/i);
    await user.selectOptions(sizeSelect, '32mm');

    await user.type(within(dialog).getByLabelText(/Item quantity 1/i), '10');
    await user.clear(within(dialog).getByLabelText(/Unit cost 1/i));
    await user.type(within(dialog).getByLabelText(/Unit cost 1/i), '25');

    expect(within(dialog).getByText(/Total Cost/i)).toBeInTheDocument();
    expect(within(dialog).getByText(/Projected Profit/i)).toBeInTheDocument();

    // Dirty guard triggers on Escape
    await user.keyboard('{Escape}');
    const dirtyDialog = screen.getByRole('dialog', { name: 'Discard unsaved changes?' });
    await user.click(within(dirtyDialog).getByRole('button', { name: /Keep Editing/i }));

    await user.click(within(dialog).getByRole('button', { name: /Save Batch/i }));
    expect(onCreateNewBatch).toHaveBeenCalledWith(
      expect.objectContaining({
        label: 'Afternoon Shipment',
        skipInventoryUpdate: false,
        entries: [
          expect.objectContaining({
            item_id: '3',
            size_key: '32mm',
            qty_bought: 10,
            unit_cost: 25,
          }),
        ],
      }),
    );
  });

  it('supports Edit Qty, + Tag Items, and Delete Batch modals', async () => {
    const user = userEvent.setup();
    const onEditBatchQty = vi.fn().mockResolvedValue(undefined);
    const onTagItemsToBatch = vi.fn().mockResolvedValue(undefined);
    const onDeleteBatch = vi.fn().mockResolvedValue(undefined);

    render(
      <InventoryWorkspace
        items={[...sampleInventory, untaggedItem, taggedElsewhereItem]}
        batches={multiBatches}
        canEdit
        canDelete
        canViewCostPrice
        canManageBatches
        currency="Rs."
        locale="en-IN"
        onSaveItem={vi.fn()}
        onRestockItem={vi.fn()}
        onDeleteItem={vi.fn()}
        onCreateNewBatch={vi.fn()}
        onEditBatchQty={onEditBatchQty}
        onTagItemsToBatch={onTagItemsToBatch}
        onDeleteBatch={onDeleteBatch}
      />,
    );

    await user.click(screen.getByRole('tab', { name: /Stock by Batches/i }));

    // 1) Edit Qty
    await user.click(screen.getByRole('button', { name: /Edit qty for Basmati Rice/i }));
    const editDialog = screen.getByRole('dialog', { name: /Edit Batch Qty/i });
    const boughtInput = within(editDialog).getByLabelText(/Bought Quantity/i);

    await user.clear(boughtInput);
    await user.type(boughtInput, '3');
    await user.click(within(editDialog).getByRole('button', { name: /Save Changes/i }));
    expect(within(editDialog).getByRole('alert')).toHaveTextContent(/at least 5/i);

    await user.clear(boughtInput);
    await user.type(boughtInput, '25');
    expect(within(editDialog).getByText(/New batch remaining:/i)).toBeInTheDocument();
    expect(within(editDialog).getByText(/\+5 to inventory/i)).toBeInTheDocument();
    await user.click(within(editDialog).getByRole('button', { name: /Save Changes/i }));

    expect(onEditBatchQty).toHaveBeenCalledWith({
      batchDoc: multiBatches[0],
      itemIdx: 0,
      newQtyBought: 25,
      newUnitCost: 85,
    });

    // 2) + Tag Items
    await user.click(screen.getByRole('button', { name: /\+ Tag Items/i }));
    const tagDialog = screen.getByRole('dialog', { name: /Tag Items/i });
    expect(within(tagDialog).getByText('Gasket Ring')).toBeInTheDocument();
    expect(within(tagDialog).queryByText('Brass Valve')).not.toBeInTheDocument();

    await user.click(within(tagDialog).getByLabelText(/Show all items/i));
    expect(within(tagDialog).getByText('Brass Valve')).toBeInTheDocument();

    await user.click(within(tagDialog).getByLabelText(/Select Gasket Ring/i));
    await user.click(within(tagDialog).getByRole('button', { name: /Tag Selected Items/i }));

    expect(onTagItemsToBatch).toHaveBeenCalledWith({
      batchDoc: multiBatches[0],
      entries: [
        expect.objectContaining({
          item_id: '4',
          name: 'Gasket Ring',
          qty_bought: 12,
          unit_cost: 15,
        }),
      ],
    });

    // 3) Delete Batch
    await user.click(screen.getByRole('button', { name: /Delete Morning Lot/i }));
    const delDialog = screen.getByRole('dialog', { name: /Delete Batch — Morning Lot/i });
    const delCheckbox = within(delDialog).getByRole('checkbox', {
      name: /Also delete items from inventory/i,
    });
    expect(delCheckbox).not.toBeChecked();
    await user.click(delCheckbox);
    await user.click(within(delDialog).getByRole('button', { name: /^Delete Batch$/i }));

    expect(onDeleteBatch).toHaveBeenCalledWith({
      batchDoc: multiBatches[0],
      deleteItems: true,
    });
  });

  it('never renders the word "Purchase" or cost fields when cost_price.view is false', async () => {
    const user = userEvent.setup();
    render(
      <InventoryWorkspace
        items={[...sampleInventory, untaggedItem]}
        batches={multiBatches}
        canEdit
        canDelete={false}
        canViewCostPrice={false}
        canManageBatches
        currency="Rs."
        locale="en-IN"
        onSaveItem={vi.fn()}
        onRestockItem={vi.fn()}
        onDeleteItem={vi.fn()}
        onCreateNewBatch={vi.fn()}
        onEditBatchQty={vi.fn()}
        onTagItemsToBatch={vi.fn()}
        onDeleteBatch={vi.fn()}
      />,
    );

    await user.click(screen.getByRole('tab', { name: /Stock by Batches/i }));
    expect(screen.queryByText(/Purchase/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Unit Cost/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Total Cost/i)).not.toBeInTheDocument();

    // Open + New Batch modal
    await user.click(screen.getByRole('button', { name: /\+ New Batch/i }));
    expect(screen.queryByText(/Purchase/i)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/Unit cost/i)).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /^Cancel$/i }));

    // Open Edit Qty modal
    await user.click(screen.getByRole('button', { name: /Edit qty for Basmati Rice/i }));
    expect(screen.queryByText(/Purchase/i)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/Unit Cost/i)).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /^Cancel$/i }));

    // Open + Tag Items modal
    await user.click(screen.getByRole('button', { name: /\+ Tag Items/i }));
    expect(screen.queryByText(/Purchase/i)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/Unit cost/i)).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /^Cancel$/i }));

    // Open Delete Batch modal
    await user.click(screen.getByRole('button', { name: /Delete Morning Lot/i }));
    expect(screen.queryByText(/Purchase/i)).not.toBeInTheDocument();
  });
});
