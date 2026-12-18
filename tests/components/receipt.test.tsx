import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { axe } from 'vitest-axe';
import { ReceiptView } from '@/components/receipt/ReceiptView';

describe('Task 8: Receipt view accessibility & actions', () => {
  it('renders receipt summary, print and WhatsApp share controls with zero axe violations', async () => {
    const { container } = render(
      <ReceiptView
        sale={{
          saleId: '20261218-0001',
          items: [{ name: 'Rice 1kg', qty: 2, price: 60, line_total: 120 }],
          subtotal: 120,
          discount: 0,
          total: 120,
          payment_mode: 'upi',
          customer_name: 'Ramesh',
          customer_phone: '9876543210',
        }}
        shopName="Sumukha Mart"
        currency="Rs."
        locale="en-IN"
        onNewSale={vi.fn()}
      />,
    );

    expect(screen.getByText(/20261218-0001/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Print Receipt/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Share on WhatsApp/i })).toBeInTheDocument();
    expect(await axe(container)).toHaveNoViolations();
  });
});
