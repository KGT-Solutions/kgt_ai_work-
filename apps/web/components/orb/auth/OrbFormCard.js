// Centered form card for the auth/onboarding steps: header (title + subtitle),
// body, and a bordered footer. props: title, subtitle, children, footer, width
//
// Responsive: on mobile the card chrome drops away — no border/rounding, no
// internal side padding (the shell already supplies the 16px gutter), and the
// title grows to the mobile page-title (Montserrat 22). At `lg` it is the exact
// bordered white card as before (Inter 16 card-title, 28px padding).
export default function OrbFormCard({ title, subtitle, children, footer, width = 560, hideHeaderOnMobile = false }) {
  return (
    <div className="mx-auto flex w-full flex-col overflow-hidden bg-orb-white lg:rounded-2xl lg:border lg:border-orb-hairline" style={{ maxWidth: width }}>
      <div className={`${hideHeaderOnMobile ? 'max-lg:hidden ' : ''}lg:border-b lg:border-orb-hairline lg:px-7 lg:pb-5 lg:pt-6`}>
        <p className="font-orb-display text-[22px] font-bold leading-[28px] tracking-[-0.01em] text-orb-ink lg:font-orb-sans lg:text-[16px] lg:font-semibold lg:leading-[24px]">{title}</p>
        {subtitle && <p className="mt-1.5 text-[15px] leading-[22px] text-orb-secondary lg:mt-1 lg:text-[12px] lg:leading-[16px]">{subtitle}</p>}
      </div>
      <div className="pt-4 lg:px-7 lg:py-6">{children}</div>
      {footer && <div className="mt-4 border-t border-orb-hairline pt-3 lg:mt-0 lg:px-7 lg:py-4">{footer}</div>}
    </div>
  );
}
