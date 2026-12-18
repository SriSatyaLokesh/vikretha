import { useState } from 'react';
import {
  BarChart3,
  LayoutDashboard,
  Package,
  PlusCircle,
  Settings,
  Shield,
  Users,
} from 'lucide-react';
import { canAccessRoute, type RBACContext } from '@/lib/rbac';
import { useHotkeys } from '@/lib/shortcuts';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command';

export interface CommandPaletteProps {
  rbac: RBACContext;
  onNavigate: (route: string) => void;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}

const ROUTE_COMMANDS = [
  { route: 'dashboard', label: 'Dashboard', shortcut: 'Alt+1', icon: LayoutDashboard },
  { route: 'billing', label: 'New Sale (Billing)', shortcut: 'Alt+2', icon: PlusCircle },
  { route: 'inventory', label: 'Inventory', shortcut: 'Alt+3', icon: Package },
  { route: 'customers', label: 'Customers', shortcut: 'Alt+4', icon: Users },
  { route: 'reports', label: 'Sales Reports', shortcut: 'Alt+5', icon: BarChart3 },
  { route: 'settings', label: 'Settings', shortcut: 'Alt+6', icon: Settings },
  { route: 'adminSettings', label: 'Staff & RBAC Permissions', shortcut: '', icon: Shield },
] as const;

export function CommandPalette({ rbac, onNavigate, open: controlledOpen, onOpenChange }: CommandPaletteProps) {
  const [internalOpen, setInternalOpen] = useState(false);
  const open = controlledOpen ?? internalOpen;
  const setOpen = onOpenChange ?? setInternalOpen;

  useHotkeys([
    {
      key: 'k',
      ctrlOrMeta: true,
      allowInInput: true,
      allowInDialog: true,
      handler: () => setOpen(!open),
    },
  ]);

  const allowedRoutes = ROUTE_COMMANDS.filter((item) => canAccessRoute(rbac, item.route));

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="p-0 sm:max-w-lg" hideClose>
        <DialogHeader className="sr-only">
          <DialogTitle>Command Palette</DialogTitle>
          <DialogDescription>Quickly jump to screens across Vikretha.</DialogDescription>
        </DialogHeader>
        <Command>
          <CommandInput placeholder="Jump to screen..." />
          <CommandList>
            <CommandEmpty>No matching screen found.</CommandEmpty>
            <CommandGroup heading="Navigation">
              {allowedRoutes.map((item) => {
                const Icon = item.icon;
                return (
                  <CommandItem
                    key={item.route}
                    value={item.label}
                    onSelect={() => {
                      setOpen(false);
                      onNavigate(item.route);
                    }}
                  >
                    <Icon className="size-4 text-muted-foreground" />
                    <span className="flex-1">{item.label}</span>
                    {item.shortcut && (
                      <kbd className="rounded bg-muted px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground">
                        {item.shortcut}
                      </kbd>
                    )}
                  </CommandItem>
                );
              })}
            </CommandGroup>
          </CommandList>
        </Command>
      </DialogContent>
    </Dialog>
  );
}
