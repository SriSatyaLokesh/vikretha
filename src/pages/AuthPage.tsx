import { Fragment, useEffect, useState, type FormEvent, type ReactNode } from 'react';
import {
  createUserWithEmailAndPassword,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
} from 'firebase/auth';
import { doc, getDoc, serverTimestamp, setDoc } from 'firebase/firestore';
import { Check, Store } from 'lucide-react';
import { getShopConfigSync } from '@/lib/config';
import { getFirebaseAuth, getFirebaseDb } from '@/lib/firebase';
import type { ShopDocConfig } from '@/lib/shop-context';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

type AuthStep = 'signin' | 'create' | 'forgot';

const DEFAULT_TAGLINE = 'Fast counter billing. Zero monthly clutter.';
const DEFAULT_DESC =
  'Everything your shop needs — keyboard-first POS billing, WhatsApp receipts, batch inventory, and sales insights.';
const DEFAULT_FEATURES = [
  'Instant POS billing & WhatsApp Canvas receipts',
  'Multi-batch inventory with low-stock alerts',
  'Offline-first Firestore sync',
  'Role-based access control for cashiers & staff',
];

function stripTags(value: string): string {
  return value.replace(/<[^>]*>/g, '');
}

function renderSafeTagline(raw: string | undefined): ReactNode {
  const cleaned = String(raw || '')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .trim();
  if (!cleaned) return DEFAULT_TAGLINE;

  const tokens = cleaned.split(/(<br\s*\/?>|<span>[\s\S]*?<\/span>)/gi);
  return tokens.map((token, idx) => {
    if (!token) return null;
    if (/^<br\s*\/?>$/i.test(token)) {
      return <br key={`br-${idx}`} />;
    }
    const spanMatch = token.match(/^<span>([\s\S]*?)<\/span>$/i);
    if (spanMatch) {
      return (
        <span key={`span-${idx}`} className="text-sidebar-primary">
          {stripTags(spanMatch[1])}
        </span>
      );
    }
    return <Fragment key={`txt-${idx}`}>{stripTags(token)}</Fragment>;
  });
}

function friendlyAuthError(code?: string): string {
  const map: Record<string, string> = {
    'auth/user-not-found': 'No account found for this email. Create one below.',
    'auth/wrong-password': 'Wrong password. Try again or use Forgot Password.',
    'auth/invalid-credential': 'Invalid email or password.',
    'auth/email-already-in-use': 'An account already exists for this email.',
    'auth/weak-password': 'Password must be at least 6 characters.',
    'auth/invalid-email': 'Please enter a valid email address.',
    'auth/too-many-requests': 'Too many attempts. Please wait a moment and try again.',
    'auth/network-request-failed': 'No internet connection. Check your network.',
    'auth/user-disabled': 'This account has been disabled. Contact the shop owner.',
  };
  if (code && map[code]) return map[code];
  if (code) return `Sign-in error (${code}). Please try again.`;
  return 'Authentication failed. Please check your credentials and try again.';
}

export function AuthPage({ onAccountBootstrapped }: { onAccountBootstrapped?: () => Promise<void> | void }) {
  const shopCfg = getShopConfigSync();
  const [step, setStep] = useState<AuthStep>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [resetSent, setResetSent] = useState(false);
  const [loginCfg, setLoginCfg] = useState<ShopDocConfig>({});

  useEffect(() => {
    if (!shopCfg.SHOP_ID) return;
    let cancelled = false;
    (async () => {
      try {
        const snap = await getDoc(doc(getFirebaseDb(), 'shops', shopCfg.SHOP_ID, 'config', 'main'));
        if (!cancelled && snap.exists()) {
          setLoginCfg(snap.data() as ShopDocConfig);
        }
      } catch {
        // Non-blocking: fall back to static shop.config.js defaults
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [shopCfg.SHOP_ID]);

  const displayShop =
    String(loginCfg.shopName || loginCfg.shop_name || shopCfg.SHOP_NAME || 'Vikretha').trim() || 'Vikretha';
  const logoUrl = String(loginCfg.receiptLogoUrl || '').trim();
  const brandDesc = String(loginCfg.loginDesc || '').trim() || DEFAULT_DESC;
  const parsedFeatures =
    typeof loginCfg.loginFeatures === 'string'
      ? loginCfg.loginFeatures
          .split('\n')
          .map((f) => f.trim())
          .filter(Boolean)
      : [];
  const brandFeatures = parsedFeatures.length > 0 ? parsedFeatures : DEFAULT_FEATURES;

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
    } finally {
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
        await onAccountBootstrapped?.();
        window.location.hash = '#/dashboard';
      }
    } catch (err) {
      setError(friendlyAuthError((err as { code?: string }).code));
    } finally {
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
      setResetSent(true);
      setInfo(`Reset link sent to ${cleanEmail}. Check your inbox and spam folder.`);
    } catch (err) {
      setError(friendlyAuthError((err as { code?: string }).code));
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="grid min-h-dvh w-full bg-background lg:grid-cols-2">
      <section className="hidden flex-col justify-between bg-sidebar p-10 text-sidebar-foreground lg:flex">
        <div className="flex items-center gap-3">
          {logoUrl ? (
            <img src={logoUrl} alt={displayShop} className="h-10 w-auto max-w-[160px] rounded-xl object-contain" />
          ) : (
            <div className="flex size-10 items-center justify-center rounded-xl bg-sidebar-primary text-sidebar-primary-foreground">
              <Store className="size-5" aria-hidden="true" />
            </div>
          )}
          <span className="text-lg font-bold">{displayShop}</span>
        </div>

        <div className="flex max-w-md flex-col gap-5">
          {step === 'forgot' ? (
            <>
              <h1 className="text-4xl font-extrabold tracking-tight">
                Run your shop <span className="text-sidebar-primary">for free.</span>
              </h1>
              <p className="text-base text-sidebar-muted">
                {resetSent
                  ? 'Check your inbox or spam folder for the reset email — you can resend it anytime.'
                  : "Don't worry — password reset is just one email away."}
              </p>
            </>
          ) : (
            <>
              <h1 className="text-4xl font-extrabold tracking-tight">{renderSafeTagline(loginCfg.loginTagline)}</h1>
              <p className="text-base text-sidebar-muted">{brandDesc}</p>
              <ul className="flex flex-col gap-2.5 text-sm">
                {brandFeatures.map((item) => (
                  <li key={item} className="flex items-center gap-2.5">
                    <span className="inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-sidebar-primary text-sidebar-primary-foreground">
                      <Check className="size-3.5" aria-hidden="true" />
                    </span>
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>

        <p className="text-xs text-sidebar-muted">
          Powered by{' '}
          <a
            href="https://github.com/SriSatyaLokesh/vikretha"
            target="_blank"
            rel="noopener noreferrer"
            className="underline hover:text-sidebar-foreground"
          >
            Vikretha
          </a>
        </p>
      </section>

      <section className="flex items-center justify-center p-4 sm:p-8">
        <Card className="w-full max-w-md">
          <CardHeader>
            <div className="mb-1 flex items-center gap-2 lg:hidden">
              {logoUrl ? (
                <img src={logoUrl} alt="" aria-hidden="true" className="h-6 w-auto max-w-[100px] rounded object-contain" />
              ) : (
                <Store className="size-5 text-primary" aria-hidden="true" />
              )}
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
                  : resetSent
                    ? 'Reset email dispatched. Still missing it? Click Resend Email.'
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
                      setInfo('');
                      setResetSent(false);
                      setStep('forgot');
                    }}
                    className="cursor-pointer rounded font-medium text-primary hover:underline focus-visible:outline-2 focus-visible:outline-ring"
                  >
                    Forgot password?
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setError('');
                      setInfo('');
                      setStep('create');
                    }}
                    className="cursor-pointer rounded font-medium text-primary hover:underline focus-visible:outline-2 focus-visible:outline-ring"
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
                  className="cursor-pointer self-start rounded text-sm font-medium text-primary hover:underline focus-visible:outline-2 focus-visible:outline-ring"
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
                  {loading ? 'Sending...' : resetSent ? 'Resend Email' : 'Send Reset Email'}
                </Button>

                <button
                  type="button"
                  onClick={() => {
                    setError('');
                    setInfo('');
                    setResetSent(false);
                    setStep('signin');
                  }}
                  className="cursor-pointer self-start rounded text-sm font-medium text-primary hover:underline focus-visible:outline-2 focus-visible:outline-ring"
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
