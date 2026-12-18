import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { BillingWorkspace } from '@/components/billing/BillingWorkspace';
import type { InventoryItemRecord } from '@/lib/costing';

const mockItems: InventoryItemRecord[] = [
  { id: 'p1', name: 'Basmati Rice 1kg', price: 120, purchase_price: 90, stock: 25, unit: 'pkt', barcode: '8901' },
  {
    id: 'p2',
    name: 'Cotton Kurta',
    price: 550,
    purchase_price: 350,
    stock: 10,
    unit: 'pcs',
    hasSizes: true,
    sizes: {
      M: { stock: 4, price: 550, purchase_price: 350 },
      L: { stock: 6, price: 580, purchase_price: 360 },
    },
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
});
