// Central map: a thrown signup/onboarding error → a NoticeBox descriptor.
//
// lib/api.js attaches `err.status` and `err.data` (the API's extra fields, e.g.
// `{ code, attemptsLeft, retryAfter }`). Branch on the stable `code` first, then
// fall back to status, then to a generic notice — so ANY error still surfaces,
// and NEVER in red ("needs you" is the yellow marker, per the Orb design system).
//
// Descriptor shape (consumed by <NoticeBox>):
//   { kind, tone: 'info'|'needs-you', title, body, pill?: { label, tone? } }
//
// `kind` lets the step branch behaviour (e.g. swap the CTA on 'account-exists').

export function describeSignupError(err) {
  if (!err) return null;
  const data = err.data || {};
  const code = data.code;
  const status = err.status;

  // 0G — the email already has an account/started signup: offer log-in instead.
  if (code === 'ACCOUNT_EXISTS' || code === 'EMAIL_EXISTS' || code === 'ALREADY_REGISTERED') {
    return {
      kind: 'account-exists',
      tone: 'info',
      title: "You've already started with this email",
      pill: { label: 'Saved', tone: 'tint' },
      body: 'Log in to pick up where you left off. Everything you added is saved.'
    };
  }

  // 0H — the 6-digit code didn't match. Show tries-left when the API sends it.
  if (code === 'OTP_MISMATCH' || code === 'INVALID_OTP' || code === 'OTP_INVALID') {
    const left = data.attemptsLeft;
    const tries = Number.isInteger(left)
      ? ` ${left} ${left === 1 ? 'try' : 'tries'} left; after that we'll send a new code.`
      : '';
    return {
      kind: 'otp-mismatch',
      tone: 'needs-you',
      title: "That code didn't match",
      pill: { label: 'Not accepted', tone: 'yellow' },
      body: `Check you're using the latest email from us and try again.${tries}`
    };
  }

  if (code === 'OTP_EXPIRED') {
    return {
      kind: 'otp-expired',
      tone: 'needs-you',
      title: 'That code has expired',
      pill: { label: 'Expired', tone: 'yellow' },
      body: 'Ask for a new code, then enter the latest one.'
    };
  }

  // Generic fallback — still a yellow "needs you", carrying the server's message.
  return {
    kind: 'error',
    tone: 'needs-you',
    title: 'Something went wrong',
    body: err.message || 'Please try again.'
  };
}
