import { Card, Pill, Segmented, Button, IconRefresh, IconPlus } from '..';
import { OrbGauge } from '../charts';

// Test Orb readiness panel (4A): Support/Sales segment (both scores) + a score
// ring + status, then what to add to reach Ready.
// props: score, max, status {label,tone}, marker {at,label}, note, checkedAt,
//        toAddTitle, toAdd [string], onAdd, bot, onBot, bots [{value,label}]
export default function KnowledgeReadinessPanel({
  score, max = 100, status, marker, note, checkedAt, toAddTitle, toAdd = [], onAdd,
  bot, onBot, bots
}) {
  return (
    <Card title="Knowledge readiness" subtitle="How much of what visitors ask Orb can answer">
      {bots?.length > 0 && (
        <Segmented fullWidth className="mb-4" ariaLabel="Bot" options={bots} value={bot} onChange={onBot} />
      )}

      <div className="flex items-center gap-5">
        <div className="shrink-0"><OrbGauge value={score} max={max} markerLabel={marker?.label} /></div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            {status && <Pill tone={status.tone || 'neutral'}>{status.label}</Pill>}
            {marker?.label && <span className="orb-small text-orb-secondary">{marker.label}</span>}
          </div>
          <p className="mt-2 flex items-center gap-1.5 orb-small text-orb-tertiary"><IconRefresh size={13} />{checkedAt}</p>
        </div>
      </div>

      <p className="mt-4 orb-small text-orb-secondary">{note}</p>

      <div className="mt-4 border-t border-orb-hairline pt-4">
        <p className="orb-small-medium text-orb-secondary">{toAddTitle}</p>
        <ul className="mt-2 flex flex-col gap-2">
          {toAdd.map((t) => (
            <li key={t} className="flex items-start gap-2 orb-body text-orb-ink">
              <span className="mt-0.5 shrink-0 text-orb-ink"><IconPlus size={16} /></span>{t}
            </li>
          ))}
        </ul>
        <div className="mt-4"><Button onClick={onAdd}>Add knowledge</Button></div>
      </div>
    </Card>
  );
}
