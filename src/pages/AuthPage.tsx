import { useEffect, useState, type FormEvent } from 'react';
import {
  createUserWithEmailAndPassword,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
} from 'firebase/auth';
import { doc, getDoc, serverTimestamp, setDoc } from 'firebase/firestore';
import { Check, Store } from 'lucide-react';
import { getShopConfigSync } from '@/lib/config';
import { getFirebaseAuth, getFirebaseDb } from '@/lib/firebase';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

type AuthStep = 'signin' | 'create' | 'forgot';

function friendlyAuthError(code?: string): string {
  const map: Record<string, string> = {
    'auth/user-not-found': 'No account found for this email. Create one below.',
    'auth/wrong-password': 'Wrong password. Try again or use Forgot Password.',
    'auth/invalid-credential': 'Invalid email or password.',
    'auth/email-already-in-use': 'An account already exists for this email.',
    'auth/weak-password': 'Password must be at least 6 characters.',
    'auth/invalid-email': 'Please enter a valid email address.',
    'auth/too-many-requests': 'Too many attempts. Please wait a moment and try again.',
  };
  return (code && map[code]) || 'Authentication failed. Please check your credentials and try again.';
}

export function AuthPage() {
  const shopCfg = getShopConfigSync();
  const [step, setStep] = useState<AuthStep>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [branding, setBranding] = useState<{ shopName?: string; receiptLogoUrl?: string; loginDesc?: string }>({});

  useEffect(() => {
    if (!shopCfg.SHOP_ID) return;
    getDoc(doc(getFirebaseDb(), 'shops', shopCfg.SHOP_ID, 'config', 'main'))
      .then((snap) => {
        if (snap.exists()) setBranding(snap.data() as typeof branding);
      })
      .catch(() => {});
  }, [shopCfg.SHOP_ID]);

  const displayShop = branding.shopName || shopCfg.SHOP_NAME || 'Vikretha';

  async function handleSignIn(e: FormEvent) {
    e.preventDefault();
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !password) {
      setError('Enter your email and password.');
      return;
    }
    setLoading(true);
    setError('');
    try {
      await signInWithEmailAndPassword(getFirebaseAuth(), cleanEmail, password);
    } catch (err) {
      setError(friendlyAuthError((err as { code?: string }).code));
      setLoading(false);
    }
  }

  async function handleCreate(e: FormEvent) {
    e.preventDefault();
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !password) {
      setError('Enter your email and password.');
      return;
    }
    if (password.length < 6) {
      setError('Password must be at least 6 characters.');
      return;
    }
    if (password !== confirm) {
      setError('Passwords do not match.');
      return;
    }
    setLoading(true);
    setError('');
    try {
      const cred = await createUserWithEmailAndPassword(getFirebaseAuth(), cleanEmail, password);
      const userEmail = (cred.user.email || cleanEmail).trim().toLowerCase();
      const configRef = doc(getFirebaseDb(), 'shops', shopCfg.SHOP_ID, 'config', 'main');
      const snap = await getDoc(configRef);
      if (!snap.exists() && userEmail) {
        await setDoc(configRef, {
          shop_name: shopCfg.SHOP_NAME,
          authorized_emails: [userEmail],
          whatsapp_number: shopCfg.WHATSAPP_NUMBER || '',
          staff_roles: { [userEmail]: 'owner' },
          accessMode: 'invite_only',
          created_at: serverTimestamp(),
        });
        window.location.hash = '#/dashboard';
      }
    } catch (err) {
      setError(friendlyAuthError((err as { code?: string }).code));
      setLoading(false);
    }
  }

  async function handleForgot(e: FormEvent) {
    e.preventDefault();
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail) {
      setError('Enter your email address.');
      return;
    }
    setLoading(true);
    setError('');
    setInfo('');
    try {
      await sendPasswordResetEmail(getFirebaseAuth(), cleanEmail);
      setInfo(`Reset link sent to ${cleanEmail}. Check your inbox and spam folder.`);
    } catch (err) {
      setError(friendlyAuthError((err as { code?: string }).code));
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="grid min-h-dvh w-full bg-background lg:grid-cols-2">
      {/* Brand Panel */}
      <section className="hidden flex-col justify-between bg-sidebar p-10 text-sidebar-foreground lg:flex">
        <div className="flex items-center gap-3">
          {branding.receiptLogoUrl ? (
            <img src={branding.receiptLogoUrl} alt={displayShop} className="size-10 rounded-xl object-cover" />
          ) : (
            <div className="flex size-10 items-center justify-center rounded-xl bg-sidebar-primary text-sidebar-primary-foreground">
              <Store className="size-5" />
            </div>
          )}
          <span className="text-lg font-bold">{displayShop}</span>
        </div>

        <div className="flex max-w-md flex-col gap-5">
          <h1 className="text-4xl font-extrabold tracking-tight">
            Fast counter billing. Zero monthly clutter.
          </h1>
          <p className="text-base text-sidebar-muted">
            {branding.loginDesc ||
              'Everything your shop needs — keyboard-first POS billing, WhatsApp receipts, batch inventory, and sales insights.'}
          </p>
          <ul className="flex flex-col gap-2.5 text-sm">
            {[
              'Instant POS billing & WhatsApp Canvas receipts',
              'Multi-batch inventory with low-stock alerts',
              'Offline-first Firestore sync',
              'Role-based access control for cashiers & staff',
            ].map((item) => (
              <li key={item} className="flex items-center gap-2.5">
                <span className="inline-flex size-5 items-center justify-center rounded-full bg-sidebar-primary text-sidebar-primary-foreground">
                  <Check className="size-3.5" />
                </span>
                <span>{item}</span>
              </li>
            ))}
          </ul>
        </div>

        <p className="text-xs text-sidebar-muted">Powered by Vikretha</p>
      </section>

      {/* Form Panel */}
      <section className="flex items-center justify-center p-4 sm:p-8">
        <Card className="w-full max-w-md">
          <CardHeader>
            <div className="mb-1 flex items-center gap-2 lg:hidden">
              <Store className="size-5 text-primary" />
              <span className="font-bold">{displayShop}</span>
            </div>
            <CardTitle className="text-2xl">
              {step === 'signin' ? 'Welcome back' : step === 'create' ? 'Create account' : 'Reset password'}
            </CardTitle>
            <CardDescription>
              {step === 'signin'
                ? `Sign in to ${displayShop}`
                : step === 'create'
                  ? 'Set up your shop access'
                  : 'We will email you a password reset link.'}
            </CardDescription>
          </CardHeader>

          <CardContent>
            {step === 'signin' && (
              <form onSubmit={handleSignIn} className="flex flex-col gap-4">
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="email-input">Email</Label>
                  <Input
                    id="email-input"
                    type="email"
                    autoComplete="email"
                    placeholder="you@example.com"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="password-input">Password</Label>
                  <Input
                    id="password-input"
                    type="password"
                    autoComplete="current-password"
                    placeholder="••••••••"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                  />
                </div>

                {error && (
                  <Alert variant="destructive">
                    <AlertDescription>{error}</AlertDescription>
                  </Alert>
                )}

                <Button type="submit" disabled={loading} className="w-full">
                  {loading ? 'Signing in...' : 'Sign In'}
                </Button>

                <div className="flex items-center justify-between text-sm">
                  <button
                    type="button"
                    onClick={() => {
                      setError('');
                      setStep('forgot');
                    }}
                    className="cursor-pointer font-medium text-primary hover:underline focus-visible:outline-2 focus-visible:outline-ring rounded"
                  >
                    Forgot password?
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setError('');
                      setStep('create');
                    }}
                    className="cursor-pointer font-medium text-primary hover:underline focus-visible:outline-2 focus-visible:outline-ring rounded"
                  >
                    Create account
                  </button>
                </div>
              </form>
            )}

            {step === 'create' && (
              <form onSubmit={handleCreate} className="flex flex-col gap-4">
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="new-email-input">Email</Label>
                  <Input
                    id="new-email-input"
                    type="email"
                    autoComplete="email"
                    placeholder="you@example.com"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="new-password-input">Password</Label>
                  <Input
                    id="new-password-input"
                    type="password"
                    autoComplete="new-password"
                    placeholder="At least 6 characters"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="confirm-password-input">Confirm Password</Label>
                  <Input
                    id="confirm-password-input"
                    type="password"
                    autoComplete="new-password"
                    placeholder="Repeat password"
                    value={confirm}
                    onChange={(e) => setConfirm(e.target.value)}
                  />
                </div>

                {error && (
                  <Alert variant="destructive">
                    <AlertDescription>{error}</AlertDescription>
                  </Alert>
                )}

                <Button type="submit" disabled={loading} className="w-full">
                  {loading ? 'Creating account...' : 'Create Account'}
                </Button>

                <button
                  type="button"
                  onClick={() => {
                    setError('');
                    setStep('signin');
                  }}
                  className="cursor-pointer text-sm font-medium text-primary hover:underline focus-visible:outline-2 focus-visible:outline-ring rounded self-start"
                >
                  Back to Sign In
                </button>
              </form>
            )}

            {step === 'forgot' && (
              <form onSubmit={handleForgot} className="flex flex-col gap-4">
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="reset-email-input">Email</Label>
                  <Input
                    id="reset-email-input"
                    type="email"
                    autoComplete="email"
                    placeholder="you@example.com"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                  />
                </div>

                {error && (
                  <Alert variant="destructive">
                    <AlertDescription>{error}</AlertDescription>
                  </Alert>
                )}
                {info && (
                  <Alert variant="success">
                    <AlertDescription>{info}</AlertDescription>
                  </Alert>
                )}

                <Button type="submit" disabled={loading} className="w-full">
                  {loading ? 'Sending...' : 'Send Reset Email'}
                </Button>

                <button
                  type="button"
                  onClick={() => {
                    setError('');
                    setInfo('');
                    setStep('signin');
                  }}
                  className="cursor-pointer text-sm font-medium text-primary hover:underline focus-visible:outline-2 focus-visible:outline-ring rounded self-start"
                >
                  Back to Sign In
                </button>
              </form>
            )}
          </CardContent>
        </Card>
      </section>
    </main>
  );
}
