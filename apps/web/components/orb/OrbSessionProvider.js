import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/router';
import { api, clientWorkspace, setToken } from '../../lib/api';
import { SessionContext } from '../shell/DashboardShell';
import OrbShell from '../shell/OrbShell';

// Authentication + data brain for the Orb console. This is the non-visual half
// of DashboardShell, lifted out so OrbShell can stay pure layout (and keep
// working for the unauthenticated /orb-preview routes). It confirms the client
// session, builds the tenant-bound `ws` once, and publishes both through the
// SAME SessionContext the classic dashboard uses — so useSession() behaves
// identically on Orb pages (session.name, session.tenant, ws).
//
// Compose it with OrbShell via `orbLayout` below; authenticated Orb pages
// declare `Page.getLayout = orbLayout`.

function OrbLoading() {
  return (
    <div className="orb-theme flex min-h-screen items-center justify-center bg-orb-white" aria-busy="true" aria-label="Loading">
      <div className="flex flex-col items-center gap-3">
        <div className="size-6 animate-spin rounded-full border-2 border-orb-stroke border-t-orb-ink" />
        <p className="orb-small text-orb-secondary">Loading your console…</p>
      </div>
    </div>
  );
}

export default function OrbSessionProvider({ children }) {
  const router = useRouter();
  const [session, setSession] = useState(null);

  // ① Auth gate — mirrors DashboardShell: confirm the session with the stored
  //    token. Only a rejected session (401/403) signs the user out; a network
  //    error keeps the token so a reload can retry.
  useEffect(() => {
    let alive = true;
    api.clientMe()
      .then((r) => { if (alive) setSession({ name: r.user.name || r.user.email, email: r.user.email, tenant: r.tenant }); })
      .catch((err) => {
        if (err.status !== 401 && err.status !== 403) return;
        setToken('client', null);
        router.replace(`/orb-signin?next=${encodeURIComponent(router.asPath)}`);
      });
    return () => { alive = false; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // ② Build the workspace API once, bound to this client's tenant + token.
  const ws = useMemo(() => clientWorkspace(), []);
  const value = useMemo(() => (session ? { ...session, audience: 'client', ws } : null), [session, ws]);

  // ③ Hold the page until the session is confirmed, then ④ provide the context.
  if (!value) return <OrbLoading />;
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

// getLayout wrapper for authenticated Orb pages: auth/ws provider on the
// outside, layout chrome inside. OrbShell itself is untouched, so preview
// routes can keep using it bare.
export const orbLayout = (page) => (
  <OrbSessionProvider>
    <OrbShell>{page}</OrbShell>
  </OrbSessionProvider>
);
