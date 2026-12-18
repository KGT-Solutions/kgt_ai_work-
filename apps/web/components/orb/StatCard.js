import Card, { CardExpandButton } from './Card';
import Pill from './Pill';

// Small figure card (e.g. "Answered by Orb 87%", "Cost per enquiry ₹65").
// §3.2 Console/Figure for the number; an optional delta Pill below.
//
// props: title, value, delta ({ tone, label }), onExpand, expandable
//        center — stack the title + figure horizontally centred (no header row);
//                 used by the Overview 2×2 tiles.
export default function StatCard({ title, value, delta, onExpand, expandable = true, className = '', center = false }) {
  // Centred variant: drop the header row and centre the title + figure in the
  // body so both read as one centred stack.
  if (center) {
    return (
      <Card className={className} bodyClassName="flex flex-col items-center justify-center gap-2 text-center">
        {title && <h3 className="orb-card-title text-orb-ink">{title}</h3>}
        <p className="orb-figure text-orb-ink">{value}</p>
        {delta && <Pill tone={delta.tone || 'neutral'}>{delta.label}</Pill>}
      </Card>
    );
  }
  return (
    <Card
      title={title}
      headerRight={expandable ? <CardExpandButton onClick={onExpand} label={`Expand ${title}`} /> : null}
      className={className}
    >
      <p className="orb-figure text-orb-ink">{value}</p>
      {delta && <div className="mt-3"><Pill tone={delta.tone || 'neutral'}>{delta.label}</Pill></div>}
    </Card>
  );
}
