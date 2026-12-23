import { useEffect, useState } from 'react';
import Head from 'next/head';
import Link from 'next/link';
import { useRouter } from 'next/router';
import { api, getToken, setToken } from '../lib/api';
import { OrbAuthShell, OrbFormCard } from '../components/orb/auth';
import { Field, Input, Button, NoticeBox } from '../components/orb';

// Orb-styled password reset (Figma "0M · Reset your password", node 1084:11711).
// Same two-step API as the legacy /forgot-password (publicAuth.routes.js), re-skinned:
//   1. email        → requestPasswordReset → emails a 6-digit code
//   2. code + new pw → resetPassword       → signs out other devices
// The design (0M) uses a single Code input (not OTP boxes) and no confirm field.
const MIN_PASSWORD_LEN = 10; // mirrors the API

export default function OrbForgotPassword() {
  const router = useRouter();
  const [step, setStep] = useState('email'); // email | reset | done
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [noAccount, setNoAccount] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  // Force a signed-in visitor off the reset page into the console.
  const [checking, setChecking] = useState(true);

  useEffect(() => {
    if (!router.isReady) return;
    if (!getToken('client')) { setChecking(false); return; }
    api.clientMe()
      .then(() => router.replace('/overview'))
      .catch(() => { setToken('client', null); setChecking(false); });
  }, [router.isReady]); // eslint-disable-line react-hooks/exhaustive-deps

  // Prefill the email handed off from the sign-in page (?email=).
  useEffect(() => {
    if (!router.isReady) return;
    const q = router.query.email;
    if (typeof q === 'string' && q) setEmail(q);
  }, [router.isReady]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!cooldown) return undefined;
    const id = setTimeout(() => setCooldown((c) => Math.max(0, c - 1)), 1000);
    return () => clearTimeout(id);
  }, [cooldown]);

  const emailOk = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());

  const sendCode = async (e) => {
    e?.preventDefault();
    if (!emailOk) { setError('Enter the email address you signed up with.'); return; }
    setBusy(true); setError(''); setNoAccount(false);
    try {
      const r = await api.requestPasswordReset(email.trim());
      setCode('');
      setCooldown(r?.resendInSeconds || 60);
      setStep('reset');
    } catch (err) {
      if (err.status === 429 && err.data?.retryAfter) {
        // A code went out moments ago — it's still valid, so go to step 2.
        setCooldown(err.data.retryAfter);
        setStep('reset');
      } else {
        setNoAccount(err.data?.code === 'EMAIL_NOT_FOUND');
        setError(err.message);
      }
    } finally { setBusy(false); }
  };

  const save = async (e) => {
    e?.preventDefault();
    if (code.trim().length !== 6) { setError('Enter all 6 digits of the code.'); return; }
    if (password.length < MIN_PASSWORD_LEN) { setError(`Use at least ${MIN_PASSWORD_LEN} characters for your new password.`); return; }
    setBusy(true); setError('');
    try {
      const res = await api.resetPassword(email.trim(), code.trim(), password);
      // If the API keeps us signed in on this device (returns a token), honour the
      // "you'll stay signed in here" copy; otherwise show the confirmation.
      if (res?.token) { setToken('client', res.token); router.push('/overview'); return; }
      setStep('done');
    } catch (err) {
      setError(err.message);
      if (err.data?.field !== 'newPassword') setCode(''); // a wrong code is retyped; a short password isn't the code's fault
    } finally { setBusy(false); }
  };

  const topRight = (
    <span className="orb-small text-orb-secondary">
      <Link href="/login" className="orb-small-medium text-orb-ink underline">Log in</Link>
    </span>
  );

  if (checking) {
    return (
      <>
        <Head><title>Reset your password · Orb</title></Head>
        <div className="orb-theme flex min-h-screen items-center justify-center bg-orb-white">
          <div className="size-6 animate-spin rounded-full border-2 border-orb-stroke border-t-orb-ink" aria-label="Loading" />
        </div>
      </>
    );
  }

  return (
    <>
      <Head><title>Reset your password · Orb</title></Head>
      <OrbAuthShell right={topRight}>
        {step === 'email' && (
          <OrbFormCard
            title="Reset your password"
            subtitle="Enter the email you sign in with and we’ll send you a 6-digit code."
            footer={(
              <div className="flex lg:justify-end">
                <Button type="submit" form="orb-reset-email" variant="primary" size="onb" disabled={!emailOk || busy}>
                  {busy ? 'Sending…' : 'Send code'}
                </Button>
              </div>
            )}
          >
            <form id="orb-reset-email" onSubmit={sendCode} className="flex flex-col gap-5" noValidate>
              <Field label="Email">
                <Input type="email" autoComplete="username" value={email} onChange={(e) => { setEmail(e.target.value); setNoAccount(false); }} placeholder="you@clinic.com" autoFocus />
              </Field>
              {error && (
                <NoticeBox
                  role="alert"
                  tone="needs-you"
                  title={noAccount ? 'No account with that email' : 'Couldn’t send the code'}
                  body={noAccount
                    ? <>Check the spelling, or <Link href="/register" className="orb-small-medium text-orb-ink underline">create an account</Link>.</>
                    : error}
                />
              )}
            </form>
          </OrbFormCard>
        )}

        {step === 'reset' && (
          <OrbFormCard
            title="Reset your password"
            subtitle="Choose a new password"
            footer={(
              <div className="flex lg:justify-end">
                <Button type="submit" form="orb-reset-save" variant="primary" size="onb" disabled={code.trim().length !== 6 || password.length < MIN_PASSWORD_LEN || busy}>
                  {busy ? 'Saving…' : 'Save new password'}
                </Button>
              </div>
            )}
          >
            <form id="orb-reset-save" onSubmit={save} className="flex flex-col gap-5" noValidate>
              <p className="-mt-1 orb-small text-orb-secondary">We emailed a 6-digit code to {email.trim() || 'your email'}. It works for 10 minutes.</p>
              <Field label="Code">
                <Input inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} placeholder="000000" autoFocus />
              </Field>
              <Field label="New password" helper={`At least ${MIN_PASSWORD_LEN} characters.`}>
                <Input type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
              </Field>
              <p className="orb-small text-orb-secondary">Saving it signs you out on every other device. You’ll stay signed in here.</p>
              {error && <NoticeBox role="alert" tone="needs-you" title="Couldn’t reset your password" body={error} />}
              <button
                type="button"
                onClick={sendCode}
                disabled={cooldown > 0 || busy}
                className="self-start orb-small-medium text-orb-ink underline focus:outline-none disabled:text-orb-tertiary disabled:no-underline"
              >
                {cooldown > 0 ? `Send a new code in ${cooldown}s` : 'Send a new code'}
              </button>
            </form>
          </OrbFormCard>
        )}

        {step === 'done' && (
          <OrbFormCard title="Password updated" subtitle="Your password has been changed.">
            <div className="flex flex-col gap-5">
              <p className="orb-body text-orb-secondary">You’ve been signed out on your other devices. Log in with your new password.</p>
              <div className="flex lg:justify-end">
                <Button variant="primary" size="onb" onClick={() => router.push('/login')}>Go to log in</Button>
              </div>
            </div>
          </OrbFormCard>
        )}
      </OrbAuthShell>
    </>
  );
}
