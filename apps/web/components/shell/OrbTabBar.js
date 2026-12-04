import Link from 'next/link';
import { useRouter } from 'next/router';
import { MobileIcon } from '../orb';
import { cx } from '../orb/util';

// Bottom tab bar — Figma "Mobile/Tab bar" (node 1061:2763), mobile DS §7.
// The four pages people check most on a phone; everything else lives in the
// drawer (the top-bar menu button). Mobile only — desktop uses OrbSidebar.
//
// Spec: 56px tab row + bottom safe-area inset (the home-indicator area is reserved
// with env(safe-area-inset-bottom), not drawn). Tab = 24px icon in a 56×30 pill +
// an 11px label. Active = dark icon + label on a surface-base indicator; inactive =
// tertiary. Tickets carries a yellow count badge.
const TABS = [
  { key: 'overview', label: 'Overview', icon: 'overview', href: '/overview' },
  { key: 'conversations', label: 'Conversations', icon: 'conversations', href: '/conversations' },
  { key: 'tickets', label: 'Tickets', icon: 'tickets', href: '/tickets' },
  { key: 'leads', label: 'Leads & bookings', icon: 'leads', href: '/leads' }
];

export default function OrbTabBar({ ticketsCount = '27' }) {
  const router = useRouter();
  const isActive = (href) => router.pathname === href || router.pathname.startsWith(`${href}/`);

  return (
    <nav
      aria-label="Primary"
      className="fixed inset-x-0 bottom-0 z-30 border-t border-orb-hairline bg-orb-white lg:hidden"
      style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
    >
      <ul className="flex h-14">
        {TABS.map((t) => {
          const active = isActive(t.href);
          return (
            <li key={t.key} className="min-w-0 flex-1">
              <Link
                href={t.href}
                aria-current={active ? 'page' : undefined}
                className="flex h-full flex-col items-center gap-1 px-1 pb-0.5 pt-1.5 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-orb-ink"
              >
                <span className={cx('relative flex h-[30px] w-14 items-center justify-center rounded-[15px]', active && 'bg-orb-base')}>
                  <MobileIcon name={t.icon} size={24} className={active ? 'text-orb-ink' : 'text-orb-tertiary'} />
                  {t.key === 'tickets' && ticketsCount != null && ticketsCount !== '' && (
                    <span className="absolute -top-0.5 left-[33px] flex items-center rounded-[9px] bg-orb-yellow px-[5px] py-px text-[12px] font-medium leading-4 text-orb-ink">
                      {ticketsCount}
                    </span>
                  )}
                </span>
                <span className={cx('max-w-full truncate text-[11px] font-medium leading-[14px]', active ? 'text-orb-ink' : 'text-orb-tertiary')}>
                  {t.label}
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
