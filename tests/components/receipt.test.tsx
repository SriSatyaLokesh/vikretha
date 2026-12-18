import { describe, expect, it, vi, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { ReceiptView } from '@/components/receipt/ReceiptView';

describe('Task 8: Receipt view accessibility & actions', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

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

  it('renders size_label, discount, payment_split, Back to home button, and WhatsApp fallbacks', async () => {
    const user = userEvent.setup();
    const onBackHome = vi.fn();
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);

    const { container } = render(
      <ReceiptView
        sale={{
          saleId: '20261218-0009',
          timestamp: new Date('2026-12-18T10:30:00Z'),
          items: [
            { name: 'Polo T-Shirt', size_label: 'Navy · M', qty: 2, price: 500, line_total: 1000 },
          ],
          subtotal: 1000,
          discount: 100,
          total: 900,
          payment_mode: 'split',
          payment_split: { cash: 400, upi: 500, card: 0 },
        }}
        shopName="Sumukha Mart"
        currency="Rs."
        locale="en-IN"
        whatsappNumber="+91 99998 88877"
        homeLabel="Dashboard"
        onBackHome={onBackHome}
        onNewSale={vi.fn()}
      />,
    );

    expect(screen.getByText('Navy · M')).toBeInTheDocument();
    expect(screen.getByText(/Discount/i)).toBeInTheDocument();
    expect(screen.getByText(/Cash Rs\. 400 · UPI Rs\. 500/i)).toBeInTheDocument();

    const backBtn = screen.getByRole('button', { name: /Back to Dashboard/i });
    await user.click(backBtn);
    expect(onBackHome).toHaveBeenCalledTimes(1);

    // Without customer_phone and without navigator.canShare, falls back to whatsappNumber
    await user.click(screen.getByRole('button', { name: /Share on WhatsApp/i }));
    await waitFor(() => {
      expect(openSpy).toHaveBeenCalledWith(
        expect.stringContaining('https://wa.me/919999888877?text='),
        '_blank',
        'noopener,noreferrer',
      );
    });

    expect(await axe(container)).toHaveNoViolations();
  });

  it('uses Web Share API with PNG File when no customer phone is present and suppresses fallback on AbortError', async () => {
    const user = userEvent.setup();
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);
    const toBlobSpy = vi
      .spyOn(HTMLCanvasElement.prototype, 'toBlob')
      .mockImplementation((cb) => cb(new Blob(['png'], { type: 'image/png' })));

    const canShare = vi.fn().mockReturnValue(true);
    const share = vi.fn().mockRejectedValue(Object.assign(new Error('Cancelled'), { name: 'AbortError' }));
    Object.defineProperty(navigator, 'canShare', { value: canShare, configurable: true });
    Object.defineProperty(navigator, 'share', { value: share, configurable: true });

    render(
      <ReceiptView
        sale={{
          saleId: '20261218-0010',
          items: [{ name: 'Rice 1kg', qty: 1, price: 120, line_total: 120 }],
          subtotal: 120,
          discount: 0,
          total: 120,
          payment_mode: 'cash',
        }}
        shopName="Sumukha Mart"
        currency="Rs."
        locale="en-IN"
        onNewSale={vi.fn()}
      />,
    );

    await user.click(screen.getByRole('button', { name: /Share on WhatsApp/i }));
    await waitFor(() => {
      expect(share).toHaveBeenCalledTimes(1);
    });
    expect(openSpy).not.toHaveBeenCalled();

    toBlobSpy.mockRestore();
    // Clean up navigator overrides
    delete (navigator as unknown as Record<string, unknown>).canShare;
    delete (navigator as unknown as Record<string, unknown>).share;
  });

  it('falls back to generic wa.me URL when neither customer_phone nor whatsappNumber is provided', async () => {
    const user = userEvent.setup();
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);

    render(
      <ReceiptView
        sale={{
          saleId: '20261218-0011',
          items: [{ name: 'Soap', qty: 1, price: 40, line_total: 40 }],
          subtotal: 40,
          discount: 0,
          total: 40,
          payment_mode: 'cash',
        }}
        shopName="Sumukha Mart"
        currency="Rs."
        locale="en-IN"
        onNewSale={vi.fn()}
      />,
    );

    await user.click(screen.getByRole('button', { name: /Share on WhatsApp/i }));
    await waitFor(() => {
      expect(openSpy).toHaveBeenCalledWith(
        expect.stringContaining('https://wa.me/?text='),
        '_blank',
        'noopener,noreferrer',
      );
    });
  });
});
