import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';

const SHORTCUTS = [
  { keys: 'Ctrl / Cmd + K', desc: 'Open quick navigation command palette' },
  { keys: 'F2 / /', desc: 'Focus product or catalog search' },
  { keys: 'Arrow Keys', desc: 'Move across product grid cards or table items' },
  { keys: 'Ctrl / Cmd + Enter', desc: 'Submit sale or active modal primary action' },
  { keys: 'Alt + 1..6', desc: 'Jump between Dashboard, Billing, Inventory, Customers, Reports, Settings' },
  { keys: 'Alt + C', desc: 'Jump directly to Customers' },
  { keys: 'Alt + N / A', desc: 'Trigger page Add / Ad-hoc action when available' },
  { keys: 'Esc', desc: 'Clear & blur search, or close active popup' },
  { keys: '?', desc: 'Open this keyboard shortcuts guide' },
];

export function ShortcutHelpDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Keyboard Shortcuts</DialogTitle>
          <DialogDescription>Navigate and bill quickly without leaving the keyboard.</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-2">
          {SHORTCUTS.map((s) => (
            <div key={s.keys} className="flex items-center justify-between gap-4 rounded-lg border border-border px-3 py-2 text-sm">
              <span className="text-foreground">{s.desc}</span>
              <kbd className="shrink-0 rounded-md bg-muted px-2 py-1 text-xs font-semibold text-foreground">
                {s.keys}
              </kbd>
            </div>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}
