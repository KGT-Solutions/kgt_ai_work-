import { API_KEY_PLACEHOLDER, embedSnippet, demoSiteUrl } from '../../lib/api';
import { ButtonLink, CodeBlock, cx } from '../ui';
import { IconBolt, IconShield } from '../ui/icons';

// The widget snippets: the Sales Bot for public pages and the Support Bot for
// signed-in areas — only those the company deploys (bots, from
// Tenant.botPreference; omitted means both). Each snippet pins its bot with
// data-bot, so the API answers with that bot's persona and knowledge weighting;
// a snippet for a bot that isn't deployed is refused by the API.
//
// apiKey: the plaintext key when this browser holds one (just issued);
// otherwise the snippets carry a placeholder the tenant swaps for their key.

const SNIPPETS = [
  {
    bot: 'sales',
    title: 'Public Sales widget',
    icon: IconBolt,
    tone: 'text-green-300',
    filename: 'sales-widget.html',
    where: 'For your landing, pricing and product pages, and anywhere prospects browse. It answers questions about value, plans, pricing and features, and ends with a next step.'
  },
  {
    bot: 'support',
    title: 'Member Support widget',
    icon: IconShield,
    tone: 'text-brand-300',
    filename: 'support-widget.html',
    where: 'For logged-in customer dashboards, member or resident portals, and help centers. It gives grounded, step-by-step answers and hands off to your team when unsure.'
  }
];

export default function EmbedSnippets({ slug, apiKey, bots = ['support', 'sales'], className = '' }) {
  const shown = SNIPPETS.filter((s) => bots.includes(s.bot));
  return (
    <div className={cx('space-y-4', className)}>
      <div className={cx('grid gap-4', shown.length > 1 && 'xl:grid-cols-2')}>
        {shown.map((s) => {
          const Icon = s.icon;
          return (
            <section key={s.bot} className="min-w-0 space-y-2">
              <div className="flex items-center gap-2">
                <Icon className={cx('h-4 w-4', s.tone)} />
                <h3 className="text-sm font-semibold text-fg">{s.title}</h3>
                <code className="rounded bg-white/[0.06] px-1.5 py-0.5 text-[11px] text-fg-2">data-bot=&quot;{s.bot}&quot;</code>
              </div>
              <p className="text-[13px] leading-relaxed text-fg-3">{s.where}</p>
              <CodeBlock filename={s.filename} code={embedSnippet(slug, apiKey, s.bot)} />
              <ButtonLink href={demoSiteUrl(slug, apiKey, s.bot)} target="_blank" rel="noopener noreferrer" size="sm" variant="ghost">
                Try it on the demo website ↗
              </ButtonLink>
            </section>
          );
        })}
      </div>
      <p className="text-[12.5px] text-fg-3">
        Paste {shown.length > 1 ? 'a' : 'the'} snippet just before <code className="text-fg-2">{'</body>'}</code>. Use one widget per page.
        {!apiKey && <> Replace <code className="text-fg-2">{API_KEY_PLACEHOLDER}</code> with one of your API keys.</>}
        {!apiKey && <> The demo website asks for the key once, then remembers it in this browser.</>}
      </p>
    </div>
  );
}
