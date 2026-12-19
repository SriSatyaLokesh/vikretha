import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { axe } from 'vitest-axe';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';

describe('Task 3: shadcn/ui base primitives accessibility & touch targets', () => {
  it('renders accessible Button, Input + Label, Card, and semantic Badge with zero axe violations', async () => {
    const { container } = render(
      <Card>
        <CardHeader>
          <CardTitle>POS Item</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="sku-input">Barcode</Label>
            <Input id="sku-input" placeholder="Scan barcode" />
          </div>
          <div className="flex items-center gap-2">
            <Badge variant="success">In Stock</Badge>
            <Button type="button">Add Item</Button>
          </div>
        </CardContent>
      </Card>,
    );

    const btn = screen.getByRole('button', { name: 'Add Item' });
    expect(btn.className).toMatch(/min-h-11|h-11|h-10/);
    expect(await axe(container)).toHaveNoViolations();
  });

  it('renders Dialog with accessible Title and Description and zero axe violations', async () => {
    const { baseElement } = render(
      <Dialog open onOpenChange={() => {}}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Edit Item</DialogTitle>
            <DialogDescription>Update stock and pricing details.</DialogDescription>
          </DialogHeader>
          <Button type="button">Save</Button>
        </DialogContent>
      </Dialog>,
    );

    expect(screen.getByRole('dialog', { name: 'Edit Item' })).toBeInTheDocument();
    expect(await axe(baseElement)).toHaveNoViolations();
  });
});
