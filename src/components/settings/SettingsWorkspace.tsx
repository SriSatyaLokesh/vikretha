import { Check, Moon, Shield, Sun } from 'lucide-react';
import { DEFAULT_THEME_PALETTES, type ThemeId } from '@/lib/config';
import { THEME_TOKENS } from '@/lib/themes';
import { cn } from '@/lib/utils';
import { useTheme } from '@/components/theme/ThemeProvider';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Switch } from '@/components/ui/switch';
import { Label } from '@/components/ui/label';

export interface SettingsWorkspaceProps {
  shopName: string;
  userEmail: string;
  userRole: string;
  onOpenAdmin?: () => void;
  onSaveTheme?: (themeId: ThemeId) => Promise<void> | void;
}

export function SettingsWorkspace({
  shopName,
  userEmail,
  userRole,
  onOpenAdmin,
  onSaveTheme,
}: SettingsWorkspaceProps) {
  const { theme, dark, setTheme, setDark } = useTheme();

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">Settings</h1>
        <p className="text-sm text-muted-foreground">
          Appearance, cashier dark mode, and shop access for {shopName}
        </p>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Color Theme &amp; Display Mode</CardTitle>
          <CardDescription>
            Every palette is contrast-calibrated for long-shift cashier readability across light and dark counters.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-5">
          <div className="flex items-center justify-between gap-4 rounded-xl border border-border p-3.5">
            <div className="flex items-center gap-3">
              {dark ? <Moon className="size-5 text-primary" /> : <Sun className="size-5 text-primary" />}
              <div className="flex flex-col">
                <Label htmlFor="settings-dark-toggle" className="text-sm font-semibold">
                  Dark Mode
                </Label>
                <span className="text-xs text-muted-foreground">Reduces screen glare during evening shifts</span>
              </div>
            </div>
            <Switch id="settings-dark-toggle" checked={dark} onCheckedChange={setDark} />
          </div>

          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-4">
            {DEFAULT_THEME_PALETTES.map((p) => {
              const selected = theme === p.id;
              const preview = dark ? THEME_TOKENS[p.id].dark : THEME_TOKENS[p.id].light;
              return (
                <button
                  key={p.id}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => {
                    setTheme(p.id);
                    void onSaveTheme?.(p.id);
                  }}
                  className={cn(
                    'flex min-h-14 cursor-pointer items-center justify-between gap-2 rounded-xl border p-3 text-left transition-colors focus-visible:outline-2 focus-visible:outline-ring',
                    selected ? 'border-primary bg-primary-soft text-primary-soft-fg' : 'border-border bg-card hover:bg-muted/50',
                  )}
                >
                  <div className="flex items-center gap-2.5">
                    <span
                      className="size-5 shrink-0 rounded-full border border-black/15"
                      style={{ backgroundColor: preview.primary }}
                    />
                    <span className="text-sm font-semibold">{p.label}</span>
                  </div>
                  {selected && <Check className="size-4 shrink-0" />}
                </button>
              );
            })}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Account &amp; Permissions</CardTitle>
          <CardDescription>Signed in as {userEmail || 'staff user'}</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <span className="text-sm text-muted-foreground">Active Role:</span>
            <Badge variant="info">{userRole}</Badge>
          </div>
          {onOpenAdmin && (
            <Button type="button" variant="outline" onClick={onOpenAdmin}>
              <Shield className="size-4" />
              Manage Staff &amp; RBAC
            </Button>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
