import { useState } from 'react';
import { cx } from '../ui';
import { IconChevronDown } from '../ui/icons';
import { chatImageUrl } from '../../lib/api';
import { AnswerSources } from './DocSource';

// Pieces shared by Leads, Conversations and the session drawer.

export const BOTS = {
  sales: { label: 'Sales bot', tone: 'green' },
  support: { label: 'Support bot', tone: 'blue' }
};

// Answers below this are flagged in the transcript for the reviewer's eye.
// Correct answers normally score 33-50% (engine/confidence.js), so not higher.
// (Display only — a weak answer isn't emailed; the team is alerted on handoffs.)
export const LOW_CONFIDENCE = 0.25;

// The AI summary's labelled lines (services/leads.js buildSummaryPrompt).
const LABELS = /^(intent|key questions|outcome|follow-up actions):\s*/i;

// "Intent: ..." is the summary's first line (the prompt asks for it); fall
// back to the first line of whatever the model wrote.
export function intentLine(summary) {
  const lines = String(summary || '').split('\n').map((l) => l.trim()).filter(Boolean);
  const intent = lines.find((l) => /^intent:/i.test(l)) || lines[0] || '';
  return intent.replace(/^intent:\s*/i, '');
}

export function outcomeLine(summary) {
  const line = String(summary || '').split('\n').map((l) => l.trim()).find((l) => /^outcome:/i.test(l));
  return line ? line.replace(/^outcome:\s*/i, '') : '';
}

/** The summary with its labels set apart; older summaries without labels render as plain text. */
export function SummaryText({ summary }) {
  const lines = String(summary || '').split('\n').map((l) => l.trim()).filter(Boolean);
  return (
    <div className="space-y-1 text-[13px] leading-relaxed text-fg-2">
      {lines.map((line, i) => {
        const label = line.match(LABELS);
        if (!label) return <p key={i} className={line.startsWith('•') ? 'pl-3' : ''}>{line}</p>;
        const rest = line.slice(label[0].length);
        return (
          <p key={i} className={cx(i > 0 && 'pt-1.5')}>
            <span className="text-[11px] font-medium uppercase tracking-[0.08em] text-fg-3">{label[1]}</span>
            {rest && <span className="ml-2 text-fg">{rest}</span>}
          </p>
        );
      })}
    </div>
  );
}

/**
 * The raw chat, folded away: the summary is what staff read first, and the
 * transcript is there for whoever wants to check the details.
 */
export function TranscriptToggle({ messages, showMeta = true, tenantId = null }) {
  const [open, setOpen] = useState(false);
  const count = messages?.length || 0;
  return (
    <section className="border-t border-white/[0.06] pt-4">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} disabled={!count}
        className="flex items-center gap-1.5 text-[13px] font-medium text-fg-3 transition hover:text-fg-2 disabled:cursor-default disabled:hover:text-fg-3">
        <IconChevronDown className={cx('h-4 w-4 transition-transform', open && 'rotate-180')} />
        {open ? 'Hide full transcript' : 'View full transcript'}
        <span className="font-normal">({count} {count === 1 ? 'message' : 'messages'})</span>
      </button>
      {open && <Transcript messages={messages} showMeta={showMeta} tenantId={tenantId} className="mt-3" />}
    </section>
  );
}

// The images a visitor attached to a turn, as thumbnails that open the full
// image in a new tab. Needs the tenant id to build the scoped image URL.
function MessageImages({ imageKeys, tenantId }) {
  if (!tenantId || !imageKeys?.length) return null;
  return (
    <div className="mt-1.5 flex flex-wrap gap-2">
      {imageKeys.map((key) => {
        const url = chatImageUrl(tenantId, key);
        return (
          <a key={key} href={url} target="_blank" rel="noreferrer noopener" className="block">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={url} alt="Attached by visitor" loading="lazy"
              className="h-20 w-20 rounded-lg border border-white/[0.1] object-cover" />
          </a>
        );
      })}
    </div>
  );
}

/**
 * messages: [{ role, content, createdAt?/at?, confidence? }], oldest first.
 * With showMeta, each bubble shows its time, and low-confidence answers are flagged.
 */
export function Transcript({ messages, showMeta = false, tenantId = null, className = 'max-h-96' }) {
  if (!messages?.length) return <p className="text-[13px] text-fg-3">The conversation isn't available.</p>;
  return (
    <ol className={cx('flex flex-col gap-2 overflow-y-auto pr-1', className)}>
      {messages.map((m, i) => {
        const at = m.createdAt || m.at;
        const low = showMeta && m.role === 'assistant' && typeof m.confidence === 'number' && m.confidence < LOW_CONFIDENCE;
        return (
          <li key={m.id || i} className={cx('max-w-[85%] whitespace-pre-line rounded-xl px-3 py-2 text-[13px] leading-relaxed',
            m.role === 'user' ? 'self-end bg-cyan-400/10 text-fg' : 'self-start bg-white/[0.04] text-fg-2',
            low && 'ring-1 ring-amber-400/30')}>
            <span className="mb-0.5 flex items-center gap-2 text-[10.5px] font-medium uppercase tracking-wide text-fg-3">
              {m.role === 'user' ? 'Visitor' : 'Assistant'}
              {m.source === 'voice' && (
                <span className="inline-flex items-center gap-1 rounded-full bg-violet-400/15 px-1.5 py-0.5 normal-case tracking-normal text-violet-200">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="h-3 w-3" aria-hidden="true">
                    <rect x="9" y="2" width="6" height="12" rx="3" /><path d="M5 10a7 7 0 0 0 14 0" /><line x1="12" y1="17" x2="12" y2="21" />
                  </svg>
                  Voice
                </span>
              )}
              {showMeta && at && <span className="font-normal normal-case tracking-normal">{new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>}
              {low && <span className="normal-case tracking-normal text-amber-300">Low confidence · {Math.round(m.confidence * 100)}%</span>}
            </span>
            {m.content}
            <MessageImages imageKeys={m.imageKeys} tenantId={tenantId} />
            {/* Where the answer came from (tenant-only review data). */}
            {showMeta && m.role === 'assistant' && <AnswerSources sources={m.sources} />}
          </li>
        );
      })}
    </ol>
  );
}
