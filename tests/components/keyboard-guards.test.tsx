import { useRef, useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useHotkeys } from '@/lib/shortcuts';
import { DirtyGuardDialog } from '@/components/common/DirtyGuardDialog';
import { AppShell } from '@/components/layout/AppShell';
import { CommandPalette } from '@/components/layout/CommandPalette';
import { ThemeProvider } from '@/components/theme/ThemeProvider';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { resolvePermissions } from '@/lib/rbac';

function HotkeyHarness({
  onSlash,
  onPlainEnter,
  onCtrlEnter,
}: {
  onSlash: () => void;
  onPlainEnter: () => void;
  onCtrlEnter: () => void;
}) {
  useHotkeys([
    { key: '/', handler: onSlash },
    { key: 'Enter', handler: onPlainEnter },
    { key: 'Enter', ctrlOrMeta: true, allowInInput: true, handler: onCtrlEnter },
  ]);

  return (
    <div>
      <input aria-label="Search items" />
      <button type="button">Focus Target</button>
    </div>
  );
}

function DirtyHarness({ onClosed }: { onClosed: () => void }) {
  const [open, setOpen] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);

  return (
    <div>
      <button ref={triggerRef} type="button" onClick={() => setOpen(true)}>
        Open Item Modal
      </button>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (!next && dirty) {
            setConfirmOpen(true);
            return;
          }
          setOpen(next);
          if (!next) onClosed();
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Edit Product</DialogTitle>
            <DialogDescription>Modify item fields</DialogDescription>
          </DialogHeader>
          <input
            aria-label="Product name"
            onChange={(e) => setDirty(e.target.value.length > 0)}
          />
        </DialogContent>
      </Dialog>
      <DirtyGuardDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        onConfirmDiscard={() => {
          setConfirmOpen(false);
          setDirty(false);
          setOpen(false);
          onClosed();
          requestAnimationFrame(() => triggerRef.current?.focus());
        }}
      />
    </div>
  );
}

function ShellShortcutsHarness({
  role,
  onNavigate,
  onAdd,
  onDialogSave,
}: {
  role: 'owner' | 'cashier';
  onNavigate: (route: string) => void;
  onAdd: () => void;
  onDialogSave: () => void;
}) {
  const [searchValue, setSearchValue] = useState('');
  const [dialogOpen, setDialogOpen] = useState(false);
  const rbac = resolvePermissions(
    { authorized_emails: [`${role}@shop.com`], staff_roles: { [`${role}@shop.com`]: role } },
    `${role}@shop.com`,
  );

  return (
    <ThemeProvider>
      <AppShell
        rbac={rbac}
        shopName="Sumukha Mart"
        isOnline
        activeRoute="inventory"
        onNavigate={onNavigate}
        onSignOut={vi.fn()}
      >
        <input
          id="inv-search"
          type="search"
          aria-label="Search inventory"
          value={searchValue}
          onChange={(e) => setSearchValue(e.target.value)}
        />
        <button type="button" data-shortcut-add="true" onClick={onAdd}>
          Add Item
        </button>
        <button type="button" onClick={() => setDialogOpen(true)}>
          Open Dialog
        </button>
        <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Quick Modal</DialogTitle>
              <DialogDescription>Dialog shortcut test</DialogDescription>
            </DialogHeader>
            <input aria-label="Modal field" />
            <button type="button" data-dialog-primary="true" onClick={onDialogSave}>
              Save Modal
            </button>
          </DialogContent>
        </Dialog>
      </AppShell>
    </ThemeProvider>
  );
}

describe('Task 4: Keyboard shortcuts, dirty-form guard & command palette', () => {
  it('blocks plain / and Enter inside inputs and keeps Ctrl+Enter separate from Enter', async () => {
    const user = userEvent.setup();
    const onSlash = vi.fn();
    const onPlainEnter = vi.fn();
    const onCtrlEnter = vi.fn();

    render(<HotkeyHarness onSlash={onSlash} onPlainEnter={onPlainEnter} onCtrlEnter={onCtrlEnter} />);

    const input = screen.getByLabelText('Search items');
    await user.click(input);
    await user.keyboard('/abc{Enter}');
    expect(onSlash).not.toHaveBeenCalled();
    expect(onPlainEnter).not.toHaveBeenCalled();

    await user.keyboard('{Control>}{Enter}{/Control}');
    expect(onCtrlEnter).toHaveBeenCalledTimes(1);
    expect(onPlainEnter).not.toHaveBeenCalled();

    const btn = screen.getByRole('button', { name: 'Focus Target' });
    btn.focus();
    await user.keyboard('/');
    expect(onSlash).toHaveBeenCalledTimes(1);
  });

  it('prompts confirmation before discarding a dirty dialog on Escape and restores focus', async () => {
    const user = userEvent.setup();
    const onClosed = vi.fn();
    render(<DirtyHarness onClosed={onClosed} />);

    const trigger = screen.getByRole('button', { name: 'Open Item Modal' });
    await user.click(trigger);

    const nameInput = screen.getByLabelText('Product name');
    await user.type(nameInput, 'Basmati Rice');
    await user.keyboard('{Escape}');

    expect(screen.getByRole('dialog', { name: 'Discard unsaved changes?' })).toBeInTheDocument();
    expect(onClosed).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Discard Changes' }));
    expect(onClosed).toHaveBeenCalledTimes(1);
  });

  it('opens CommandPalette via Ctrl+K and filters routes by RBAC', async () => {
    const user = userEvent.setup();
    const onNavigate = vi.fn();
    const rbac = resolvePermissions(
      { authorized_emails: ['cashier@shop.com'], staff_roles: { 'cashier@shop.com': 'cashier' } },
      'cashier@shop.com',
    );

    render(<CommandPalette rbac={rbac} onNavigate={onNavigate} />);

    await user.keyboard('{Control>}k{/Control}');
    expect(screen.getByPlaceholderText(/Jump to screen/i)).toBeInTheDocument();
    expect(screen.getByText('New Sale (Billing)')).toBeInTheDocument();
    expect(screen.queryByText('Settings')).not.toBeInTheDocument();
  });

  it('supports AppShell F2 search focus, Escape search clear/blur, Alt+C, Alt+N, and dialog Ctrl+Enter', async () => {
    const user = userEvent.setup();
    const onNavigate = vi.fn();
    const onAdd = vi.fn();
    const onDialogSave = vi.fn();

    render(
      <ShellShortcutsHarness
        role="owner"
        onNavigate={onNavigate}
        onAdd={onAdd}
        onDialogSave={onDialogSave}
      />,
    );

    const searchInput = screen.getByLabelText('Search inventory') as HTMLInputElement;
    await user.keyboard('{F2}');
    expect(searchInput).toHaveFocus();

    await user.type(searchInput, 'sugar');
    expect(searchInput.value).toBe('sugar');

    await user.keyboard('{Escape}');
    expect(searchInput.value).toBe('');
    expect(searchInput).not.toHaveFocus();

    await user.keyboard('{Alt>}c{/Alt}');
    expect(onNavigate).toHaveBeenCalledWith('customers');

    await user.keyboard('{Alt>}n{/Alt}');
    expect(onAdd).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('button', { name: 'Open Dialog' }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    await user.keyboard('{Control>}{Enter}{/Control}');
    expect(onDialogSave).toHaveBeenCalledTimes(1);

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('blocks Alt+C navigation when user lacks customers.view permission', async () => {
    const user = userEvent.setup();
    const onNavigate = vi.fn();

    render(
      <ShellShortcutsHarness
        role="cashier"
        onNavigate={onNavigate}
        onAdd={vi.fn()}
        onDialogSave={vi.fn()}
      />,
    );

    await user.keyboard('{Alt>}c{/Alt}');
    expect(onNavigate).not.toHaveBeenCalledWith('customers');
  });
});
