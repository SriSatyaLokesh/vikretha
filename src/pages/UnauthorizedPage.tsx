import { useEffect, useState } from 'react';
import { doc, getDoc, serverTimestamp, setDoc } from 'firebase/firestore';
import { ShieldAlert } from 'lucide-react';
import { getShopConfigSync } from '@/lib/config';
import { getFirebaseDb } from '@/lib/firebase';
import { normalizeEmail } from '@/lib/rbac';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';

export interface UnauthorizedPageProps {
  email: string;
  uid?: string;
  shopId?: string;
  shopName: string;
  accessMode?: 'invite_only' | 'request_access';
  onSignOut: () => void;
}

export function UnauthorizedPage({
  email,
  uid = '',
  shopId,
  shopName,
  accessMode = 'invite_only',
  onSignOut,
}: UnauthorizedPageProps) {
  const effectiveShopId = shopId || getShopConfigSync().SHOP_ID;
  const normalizedEmail = normalizeEmail(email);
  const isRequestMode = accessMode === 'request_access';

  const [checkingRequest, setCheckingRequest] = useState(isRequestMode);
  const [alreadyRequested, setAlreadyRequested] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!isRequestMode || !effectiveShopId || !normalizedEmail) {
      setCheckingRequest(false);
      return;
    }

    let cancelled = false;
    setCheckingRequest(true);
    (async () => {
      try {
        const snap = await getDoc(doc(getFirebaseDb(), 'shops', effectiveShopId, 'access_requests', normalizedEmail));
        if (!cancelled && snap.exists()) {
          setAlreadyRequested(true);
        }
      } catch {
        // Non-fatal: allow user to submit request if read check fails
      } finally {
        if (!cancelled) setCheckingRequest(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [effectiveShopId, isRequestMode, normalizedEmail]);

  async function handleRequestAccess() {
    if (!effectiveShopId || !normalizedEmail) return;
    setSubmitting(true);
    setError('');
    try {
      await setDoc(doc(getFirebaseDb(), 'shops', effectiveShopId, 'access_requests', normalizedEmail), {
        email: normalizedEmail,
        uid: uid || '',
        requestedAt: serverTimestamp(),
      });
      setAlreadyRequested(true);
    } catch (err) {
      setError(`Could not send request: ${(err as Error)?.message || 'Permission denied'}`);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="flex min-h-dvh items-center justify-center bg-background p-6">
      <Card className="w-full max-w-md">
        <CardHeader>
          <div className="mb-2 inline-flex size-11 items-center justify-center rounded-xl bg-status-danger-bg text-status-danger-fg">
            <ShieldAlert className="size-5" aria-hidden="true" />
          </div>
          <CardTitle className="text-xl">{isRequestMode ? 'Access Required' : 'Access Pending'}</CardTitle>
          <CardDescription>
            <strong>{email}</strong> is signed in, but is not on the authorized staff list for {shopName}.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {isRequestMode ? (
            <>
              {alreadyRequested ? (
                <Alert variant="success">
                  <AlertDescription>
                    Your access request has been sent. Please wait for the shop owner to approve it.
                  </AlertDescription>
                </Alert>
              ) : (
                <p className="text-sm text-muted-foreground">
                  Your email does not have access to this shop yet. You can send an access request to the owner.
                </p>
              )}

              {error && (
                <Alert variant="destructive">
                  <AlertDescription>{error}</AlertDescription>
                </Alert>
              )}

              {!alreadyRequested && !checkingRequest && (
                <Button type="button" onClick={() => void handleRequestAccess()} disabled={submitting}>
                  {submitting ? 'Sending request...' : 'Request Access'}
                </Button>
              )}
            </>
          ) : (
            <p className="text-sm text-muted-foreground">
              Please check with owner/supervisor to grant permission to your email.
            </p>
          )}

          <Button type="button" variant="outline" onClick={onSignOut}>
            Sign Out
          </Button>
        </CardContent>
      </Card>
    </main>
  );
}
