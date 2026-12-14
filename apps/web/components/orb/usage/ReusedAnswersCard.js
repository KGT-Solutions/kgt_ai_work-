import { Card, Button } from '..';

// "Reused answers" — explains the no-cost reuse window.
//   • desktop: just the body text (the Plan meter is its own separate card).
//   • mobile: the Plan meter merges into this card (per Figma) — an inline
//     "Plan [bar] 26% used this month" row + a full-width "Plan & billing" button.
// props: body, usedPct, usedLabel, planNote, onManage
export default function ReusedAnswersCard({ body, usedPct, usedLabel, planNote = 'used this month', onManage }) {
  const hasPlan = usedLabel != null || usedPct != null;
  return (
    <Card title="Reused answers">
      <p className="orb-small leading-relaxed text-orb-secondary">{body}</p>
      {/* Mobile-only Plan meter — desktop shows the standalone PlanCard instead */}
      {hasPlan && (
        <div className="mt-4 lg:hidden">
          <div className="flex items-center gap-3">
            <span className="shrink-0 orb-small text-orb-secondary">Plan</span>
            <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-orb-base">
              <div className="h-full rounded-full bg-orb-ink" style={{ width: `${Math.max(0, Math.min(100, usedPct || 0))}%` }} />
            </div>
            <span className="shrink-0 orb-small text-orb-secondary">{usedLabel} {planNote}</span>
          </div>
          <Button onClick={onManage} className="mt-4 h-11 w-full justify-center">Plan &amp; billing</Button>
        </div>
      )}
    </Card>
  );
}
