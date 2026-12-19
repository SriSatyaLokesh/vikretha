import { useEffect, useState } from 'react';
import {
  PERMISSIONS,
  ROLE_DEFAULTS,
  ROLE_META,
  normalizeEmail,
  resolvePermissions,
  type PermissionKey,
  type ShopRBACConfig,
} from '@/lib/rbac';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { groupPermissionsByCategory } from '@/components/settings/StaffAndRbacSection';

export type OverrideChoice = 'inherit' | 'allow' | 'deny';

export interface UserOverridesDialogProps {
  open: boolean;
  email: string | null;
  cfg: ShopRBACConfig;
  onOpenChange: (open: boolean) => void;
  onSaveOverrides: (
    email: string,
    overrides: Partial<Record<PermissionKey, boolean>>,
  ) => Promise<void> | void;
  onClearOverrides: (email: string) => Promise<void> | void;
}

export function UserOverridesDialog({
  open,
  email,
  cfg,
  onOpenChange,
  onSaveOverrides,
  onClearOverrides,
}: UserOverridesDialogProps) {
  const normEmail = normalizeEmail(email);
  const resolved = resolvePermissions(cfg, normEmail);
  const roleKey = resolved.role || 'cashier';
  const roleLabel = ROLE_META[roleKey]?.label || roleKey;
  const roleDefaults: Partial<Record<PermissionKey, boolean>> = {
    ...(ROLE_DEFAULTS[roleKey] || ROLE_DEFAULTS.cashier),
    ...((cfg.role_permissions && cfg.role_permissions[roleKey]) || {}),
  };

  const [choices, setChoices] = useState<Partial<Record<PermissionKey, OverrideChoice>>>({});
  const [busy, setBusy] = useState<'save' | 'clear' | null>(null);

  useEffect(() => {
    if (!open || !normEmail) return;
    const next: Partial<Record<PermissionKey, OverrideChoice>> = {};
    const currentOv = resolvePermissions(cfg, normEmail).userOverrides || {};
    for (const perm of PERMISSIONS) {
      const ov = currentOv[perm.key];
      next[perm.key] = ov === true ? 'allow' : ov === false ? 'deny' : 'inherit';
    }
    setChoices(next);
    setBusy(null);
  }, [cfg, normEmail, open]);

  const grouped = groupPermissionsByCategory();

  async function handleSave() {
    if (!normEmail) return;
    const overrides: Partial<Record<PermissionKey, boolean>> = {};
    for (const perm of PERMISSIONS) {
      const choice = choices[perm.key] || 'inherit';
      if (choice === 'allow') overrides[perm.key] = true;
      else if (choice === 'deny') overrides[perm.key] = false;
    }
    setBusy('save');
    try {
      await onSaveOverrides(normEmail, overrides);
      onOpenChange(false);
    } finally {
      setBusy(null);
    }
  }

  async function handleClear() {
    if (!normEmail) return;
    setBusy('clear');
    try {
      await onClearOverrides(normEmail);
      onOpenChange(false);
    } finally {
      setBusy(null);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Permissions: {normEmail}</DialogTitle>
          <DialogDescription>
            Base Role: <strong>{roleLabel}</strong>. Override specific permissions just for{' '}
            <strong>{normEmail}</strong>.
          </DialogDescription>
        </DialogHeader>

        <div className="flex max-h-[58dvh] flex-col gap-4 overflow-y-auto pr-1">
          {grouped.map(([category, perms]) => (
            <div key={category} className="flex flex-col gap-2">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                {category}
              </h3>
              <div className="flex flex-col gap-2">
                {perms.map((perm) => {
                  const defaultOn = Boolean(roleDefaults[perm.key]);
                  const value = choices[perm.key] || 'inherit';
                  const selectId = `user-ov-${perm.key}`;
                  return (
                    <div
                      key={perm.key}
                      className="flex flex-col gap-2 rounded-xl border border-border p-3 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="flex flex-col gap-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <label htmlFor={selectId} className="text-sm font-semibold">
                            {perm.label}
                          </label>
                          {perm.sensitive && <Badge variant="warning">Sensitive</Badge>}
                        </div>
                        <span className="text-xs text-muted-foreground">{perm.desc}</span>
                      </div>

                      <select
                        id={selectId}
                        aria-label={`Override ${perm.label}`}
                        value={value}
                        disabled={busy !== null}
                        onChange={(e) =>
                          setChoices((prev) => ({
                            ...prev,
                            [perm.key]: e.target.value as OverrideChoice,
                          }))
                        }
                        className="min-h-10 shrink-0 rounded-lg border border-input bg-card px-2.5 py-1.5 text-sm font-medium text-card-foreground focus-visible:outline-2 focus-visible:outline-ring sm:w-44"
                      >
                        <option value="inherit">Default ({defaultOn ? 'On' : 'Off'})</option>
                        <option value="allow">Allow</option>
                        <option value="deny">Deny</option>
                      </select>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>

        <DialogFooter className="sm:justify-between">
          <Button
            type="button"
            variant="outline"
            disabled={busy !== null}
            onClick={() => void handleClear()}
          >
            {busy === 'clear' ? 'Clearing…' : 'Clear All Overrides'}
          </Button>
          <div className="flex flex-col-reverse gap-2 sm:flex-row">
            <Button type="button" variant="ghost" disabled={busy !== null} onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="button" disabled={busy !== null} onClick={() => void handleSave()}>
              {busy === 'save' ? 'Saving…' : 'Save Overrides'}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
