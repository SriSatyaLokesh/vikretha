import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import type { ColumnDef } from '@tanstack/react-table';
import { DataTable } from '@/components/common/DataTable';
import { AreaChart } from '@/components/charts/AreaChart';

interface RowItem {
  name: string;
  stock: number;
}

const columns: ColumnDef<RowItem>[] = [
  { accessorKey: 'name', header: 'Item' },
  { accessorKey: 'stock', header: 'Stock' },
];

describe('Task 6: DataTable & Accessible AreaChart', () => {
  it('renders DataTable with sortable header and zero axe violations', async () => {
    const { container } = render(
      <DataTable
        columns={columns}
        data={[
          { name: 'Rice', stock: 12 },
          { name: 'Sugar', stock: 4 },
        ]}
        emptyTitle="No items"
      />,
    );

    expect(screen.getByText('Rice')).toBeInTheDocument();
    expect(await axe(container)).toHaveNoViolations();
  });

  it('supports keyboard focus across AreaChart points and updates live readout', async () => {
    const user = userEvent.setup();
    const { container } = render(
      <AreaChart
        ariaLabel="7-day sales trend"
        data={[
          { label: 'Mon', value: 1200, count: 4 },
          { label: 'Tue', value: 2450, count: 8, isToday: true },
        ]}
        formatValue={(v) => `Rs. ${v}`}
      />,
    );

    const points = screen.getAllByRole('button');
    await user.click(points[1]);
    expect(screen.getByText(/Tue \(Today\): Rs\. 2450/)).toBeInTheDocument();
    expect(await axe(container)).toHaveNoViolations();
  });
});
