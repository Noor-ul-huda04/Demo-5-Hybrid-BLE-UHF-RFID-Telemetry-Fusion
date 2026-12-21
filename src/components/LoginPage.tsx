import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Activity, ArrowLeft, ArrowRight, Box, CircleCheck, Eye, EyeOff, LockKeyhole } from 'lucide-react';
import { useAuth } from '../lib/authContext.tsx';
import type { MlAuthSessionInfo } from '../types/telemetry.ts';

const crossingSteps = [
  { label: 'Package scanned', icon: Box, color: 'bg-sky-300/15 text-sky-200' },
  { label: 'Tote movement detected', icon: Activity, color: 'bg-blue-300/15 text-blue-200' },
  { label: 'Crossing checked', icon: CircleCheck, color: 'bg-teal-300/15 text-teal-200' },
];

export function LoginPage({
  appName,
  logoUrl,
  returnToAlert,
  onBack,
  onSignedIn,
}: {
  appName: string;
  logoUrl: string;
  returnToAlert: boolean;
  onBack: () => void;
  onSignedIn: (session: MlAuthSessionInfo) => void;
}) {
  const { hasLocalOperators, signInLocal } = useAuth();
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const titleRef = useRef<HTMLHeadingElement>(null);
  const creatingAccount = !hasLocalOperators;

  useEffect(() => {
    const previousTitle = document.title;
    document.title = `Sign in · ${appName}`;
    titleRef.current?.focus({ preventScroll: true });
    return () => { document.title = previousTitle; };
  }, [appName]);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setError('');
    try {
      const session = await signInLocal({
        email: String(form.get('email') ?? '').trim(),
        password: String(form.get('password') ?? ''),
        operatorName: String(form.get('operatorName') ?? '').trim() || undefined,
      });
      onSignedIn(session);
    } catch (cause) {
      setError(cause instanceof TypeError ? 'Could not reach DockSense. Please try again.'
        : cause instanceof Error ? cause.message : 'Could not sign in. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="grid min-h-dvh bg-white lg:grid-cols-[minmax(0,0.93fr)_minmax(0,1.07fr)]" aria-labelledby="login-title">
      <div className="relative isolate flex min-h-28 flex-col overflow-hidden bg-ink px-6 py-6 sm:px-10 sm:py-8 lg:order-2 lg:min-h-dvh lg:px-12 xl:px-16">
        <img src="/images/warehouse-dashboard.webp" alt="" fetchPriority="high"
          className="absolute inset-0 -z-20 size-full object-cover object-center" />
        <div aria-hidden="true" className="absolute inset-0 -z-10 bg-linear-to-r from-slate-950 via-slate-950/80 to-slate-950/35" />
        <div className="flex items-center gap-3 text-white">
          <img src={logoUrl} alt="" width={36} height={36} className="size-9 rounded-xl ring-1 ring-white/25" />
          <span className="text-sm font-semibold">{appName}</span>
        </div>
        <div className="hidden flex-1 items-center py-12 text-white lg:flex">
          <div className="w-full max-w-xl">
            <h2 className="max-w-[18ch] font-display text-4xl font-semibold leading-[1.12] tracking-tight xl:text-5xl">
              Know what crosses the dock
            </h2>
            <p className="mt-4 max-w-sm text-sm text-blue-100">
              DockSense matches package scans with tote movement to check what passed through the door.
            </p>
            <ol aria-label="How DockSense checks a crossing"
              className="mt-9 grid grid-cols-3 divide-x divide-white/15 rounded-2xl border border-white/20 bg-slate-950/65 p-2 backdrop-blur-sm">
              {crossingSteps.map(({ label, icon: Icon, color }) => (
                <li key={label} className="grid content-start gap-3 p-2.5 xl:p-4">
                  <span className={`grid size-9 place-items-center rounded-lg ${color}`}>
                    <Icon className="size-4" aria-hidden="true" />
                  </span>
                  <span className="text-caption font-semibold leading-snug">{label}</span>
                </li>
              ))}
            </ol>
          </div>
        </div>
      </div>

      <section className="flex flex-col bg-linear-to-br from-white via-canvas/65 to-accent-tint/60 px-5 py-6 sm:px-10 lg:order-1 lg:px-12 lg:py-8">
        <button type="button" onClick={onBack} className="warehouse-secondary self-start border-outline">
          <ArrowLeft className="size-4" aria-hidden="true" /> Back to dashboard
        </button>
        <div className="mx-auto flex w-full max-w-md flex-1 items-center py-7 lg:pb-14">
          <div className="warehouse-panel w-full rounded-3xl p-6 shadow-lg shadow-blue-950/5 sm:p-8">
            <span className="mb-4 grid size-11 place-items-center rounded-xl bg-accent-tint text-action" aria-hidden="true">
              <LockKeyhole className="size-[1.125rem]" />
            </span>
            <h1 ref={titleRef} id="login-title" tabIndex={-1} className="warehouse-page-title">
              {creatingAccount ? 'Create your account' : 'Sign in'}
            </h1>
            <p className="mt-2 text-sm text-slate-600">
              {creatingAccount ? 'The first account can manage settings and users.'
                : returnToAlert ? 'Sign in to acknowledge the selected alert.'
                : 'Use your warehouse account to continue.'}
            </p>
            <form onSubmit={submit} className="mt-7 grid gap-4">
              {error && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
              {creatingAccount && (
                <label className="grid gap-1.5 text-sm font-semibold text-ink">
                  Name <span className="sr-only">(optional)</span>
                  <input name="operatorName" autoComplete="name" className="warehouse-field min-h-11 w-full" />
                </label>
              )}
              <label className="grid gap-1.5 text-sm font-semibold text-ink">
                Email
                <input name="email" type="email" autoComplete="username" required className="warehouse-field min-h-11 w-full" />
              </label>
              <div className="grid gap-1.5">
                <label htmlFor="login-password" className="text-sm font-semibold text-ink">Password</label>
                <div className="relative">
                  <input
                    id="login-password"
                    name="password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete={creatingAccount ? 'new-password' : 'current-password'}
                    required
                    minLength={creatingAccount ? 6 : undefined}
                    className="warehouse-field min-h-11 w-full pr-11"
                  />
                  <button type="button" onClick={() => setShowPassword(!showPassword)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="warehouse-icon-action absolute top-1/2 right-0.5 -translate-y-1/2">
                    {showPassword ? <EyeOff className="size-4" aria-hidden="true" /> : <Eye className="size-4" aria-hidden="true" />}
                  </button>
                </div>
                {creatingAccount && <p className="text-caption text-slate-600">Use at least 6 characters.</p>}
              </div>
              <button type="submit" disabled={busy}
                className="warehouse-primary mt-1 flex min-h-12 items-center justify-center gap-2 px-4 text-sm shadow-md shadow-brand/15">
                {busy ? 'Signing in…' : creatingAccount ? 'Create account' : 'Sign in'}
                <ArrowRight className="size-4" aria-hidden="true" />
              </button>
            </form>
          </div>
        </div>
      </section>
    </main>
  );
}
