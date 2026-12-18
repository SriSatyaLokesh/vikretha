import { ShieldAlert } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';

export function UnauthorizedPage({
  email,
  shopName,
  onSignOut,
}: {
  email: string;
  shopName: string;
  onSignOut: () => void;
}) {
  return (
    <main className="flex min-h-dvh items-center justify-center bg-background p-6">
      <Card className="w-full max-w-md">
        <CardHeader>
          <div className="mb-2 inline-flex size-11 items-center justify-center rounded-xl bg-status-danger-bg text-status-danger-fg">
            <ShieldAlert className="size-5" />
          </div>
          <CardTitle className="text-xl">Access Pending</CardTitle>
          <CardDescription>
            <strong>{email}</strong> is signed in, but is not on the authorized staff list for {shopName}.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <p className="text-sm text-muted-foreground">
            Ask the shop owner to add your email in Staff &amp; RBAC Settings, then sign in again.
          </p>
          <Button type="button" variant="outline" onClick={onSignOut}>
            Sign Out
          </Button>
        </CardContent>
      </Card>
    </main>
  );
}
