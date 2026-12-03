import { forwardRef } from 'react';
import { cx } from './util';

// Text input (§9): 38 tall, r8, 1px control border, focus = 2px dark-grey.
// Mobile-first: 48 tall with 16px text (prevents iOS focus-zoom); collapses to
// the desktop 38/13px at `lg`. Font/size set explicitly here (no orb-body) so the
// mobile→desktop size switch is clean.
const BASE = 'w-full rounded-lg border border-orb-stroke bg-orb-white px-3.5 text-[16px] leading-6 text-orb-ink placeholder:text-orb-tertiary focus:border-orb-ink focus:outline-none focus:ring-1 focus:ring-orb-ink lg:px-3 lg:text-[13px] lg:leading-5';

export const Input = forwardRef(function Input({ className = '', ...rest }, ref) {
  return <input ref={ref} className={cx(BASE, 'h-12 lg:h-[38px]', className)} {...rest} />;
});

export const Textarea = forwardRef(function Textarea({ className = '', rows = 6, ...rest }, ref) {
  return <textarea ref={ref} rows={rows} className={cx(BASE, 'resize-y py-2.5 leading-relaxed lg:py-2', className)} {...rest} />;
});

export default Input;
