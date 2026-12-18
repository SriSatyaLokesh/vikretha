import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { InventoryWorkspace } from '@/components/inventory/InventoryWorkspace';

const sampleInventory = [
  { id: '1', name: 'Basmati Rice', price: 120, purchase_price: 85, stock: 20, unit: 'kg', barcode: '8901' },
  { id: '2', name: 'Toor Dal', price: 160, purchase_price: 130, stock: 2, lowStockThreshold: 5, unit: 'kg', barcode: '8902' },
];

describe('Task 9: Inventory RBAC gating, dirty guard & duplicate barcode validation', () => {
  it('hides purchase price & margin columns when cost_price.view is false', async () => {
    const { container } = render(
      <InventoryWorkspace
        items={sampleInventory}
        canEdit
        canDelete={false}
        canViewCostPrice={false}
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
});
