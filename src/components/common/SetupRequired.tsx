import { Settings } from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';

export function SetupRequired({ missingField }: { missingField?: string }) {
  return (
    <main className="flex min-h-dvh items-center justify-center bg-background p-6">
      <Card className="w-full max-w-lg">
        <CardHeader>
          <div className="mb-2 inline-flex size-11 items-center justify-center rounded-xl bg-status-warning-bg text-status-warning-fg">
            <Settings className="size-5" />
          </div>
          <CardTitle className="text-xl">Setup Required</CardTitle>
          <CardDescription>
            {missingField
              ? `${missingField} is missing or still uses placeholder values in shop.config.js.`
              : 'Your Firebase configuration in shop.config.js is missing or incomplete.'}
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3 text-sm text-foreground">
          <ol className="flex list-decimal flex-col gap-2 pl-5">
            <li>Open Firebase Console and go to Project Settings → Your apps (Web config).</li>
            <li>Copy your <code className="rounded bg-muted px-1.5 py-0.5 text-xs">firebaseConfig</code> values.</li>
            <li>
              Paste them into <code className="rounded bg-muted px-1.5 py-0.5 text-xs">FIREBASE_CONFIG</code> in root{' '}
              <code className="rounded bg-muted px-1.5 py-0.5 text-xs">shop.config.js</code>.
            </li>
            <li>
              Set <code className="rounded bg-muted px-1.5 py-0.5 text-xs">SHOP_NAME</code> and{' '}
              <code className="rounded bg-muted px-1.5 py-0.5 text-xs">SHOP_ID</code>, then commit &amp; push.
            </li>
          </ol>
        </CardContent>
      </Card>
    </main>
  );
}
