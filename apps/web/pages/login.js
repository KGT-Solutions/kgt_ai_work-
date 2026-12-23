import { useEffect, useState } from 'react';
import Head from 'next/head';
import Link from 'next/link';
import { useRouter } from 'next/router';
import { api, getToken, setToken } from '../lib/api';
import { OrbAuthShell, OrbFormCard } from '../components/orb/auth';
import { Field, Input, Button } from '../components/orb';

// Orb-styled client sign-in. Copies the existing login flow (lib/api clientLogin
// + clientMe, kgtClientToken in localStorage), just with the Orb look and a
// /overview destination. Honors ?next= (same-site only); skips the form if a
// valid session already exists.
export default function OrbSignIn() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  // Start in "checking": don't render the form until we know there's no valid
  // session, so a logged-in visitor never sees (or lands on) the sign-in page.
  const [checking, setChecking] = useState(true);

  const next = typeof router.query.next === 'string' && router.query.next.startsWith('/') && !router.query.next.startsWith('//')
    ? router.query.next : '/overview';

  useEffect(() => {
    if (!router.isReady) return;
    if (!getToken('client')) { setChecking(false); return; }
    api.clientMe()
      .then(() => router.replace(next)) // valid session → straight to the console
      .catch(() => { setToken('client', null); setChecking(false); });
  }, [router.isReady]); // eslint-disable-line react-hooks/exhaustive-deps

  const submit = async (e) => {
    e.preventDefault();
    if (loading) return;
    setLoading(true);
    setError('');
    try {
      const { token } = await api.clientLogin(email.trim(), password);
      setToken('client', token);
      router.push(next);
    } catch (err) {
      setError(err.message);
      setLoading(false);
    }
  };

  const topRight = (
    <span className="orb-small text-orb-secondary">
      <span className="hidden sm:inline">New to Orb? </span>
      <Link href="/register" className="orb-small-medium text-orb-ink underline">Create an account</Link>
    </span>
  );
  const disabled = !email.trim() || !password;

  // While verifying a stored token (or redirecting a valid session), show a
  // loader instead of the form.
  if (checking) {
    return (
      <>
        <Head><title>Log in · Orb</title></Head>
        <div className="orb-theme flex min-h-screen items-center justify-center bg-orb-white">
          <div className="size-6 animate-spin rounded-full border-2 border-orb-stroke border-t-orb-ink" aria-label="Loading" />
        </div>
      </>
    );
  }

  return (
    <>
      <Head><title>Log in · Orb</title></Head>
      <OrbAuthShell right={topRight}>
        <div className="flex flex-col gap-5 lg:items-center lg:gap-7 lg:pt-8">
          {/* "Welcome back" is the heading on mobile (left) and the big intro on desktop (centred). */}
          <div className="text-left lg:text-center">
            <h1 className="font-orb-display font-bold tracking-[-0.01em] text-[22px] leading-[28px] text-orb-ink lg:text-[26px] lg:leading-[32px]">Welcome back</h1>
            <p className="mt-1.5 text-[15px] leading-[22px] text-orb-secondary lg:text-[13px] lg:leading-[20px]">Log in to your Orb console.</p>
          </div>

          <OrbFormCard
            hideHeaderOnMobile
            title="Log in"
            subtitle="Use the email and password you signed up with."
            footer={(
              <div className="flex lg:justify-end">
                <Button type="submit" form="orb-signin-form" variant="primary" size="onb" disabled={disabled} className={disabled ? 'opacity-45' : ''}>
                  {loading ? 'Logging in…' : 'Log in'}
                </Button>
              </div>
            )}
          >
            <form id="orb-signin-form" onSubmit={submit} className="flex flex-col gap-5" noValidate>
              <Field label="Email"><Input type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@clinic.com" autoFocus /></Field>
              <div className="flex flex-col gap-2">
                <Field label="Password"><Input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
                <Link href={email.trim() ? `/forgot-password?email=${encodeURIComponent(email.trim())}` : '/forgot-password'} className="orb-small-medium text-orb-ink underline">Forgot your password?</Link>
              </div>
              {error && <p className="rounded-lg bg-orb-subtle px-3 py-2 orb-small text-orb-ink" role="alert">{error}</p>}
            </form>
          </OrbFormCard>
        </div>
      </OrbAuthShell>
    </>
  );
}
