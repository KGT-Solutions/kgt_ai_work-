import { Button, IconChat } from '..';

// First-time / empty state for the Tickets page — shown when there are no tickets
// yet. Inspired by the Figma empty-state (centred card → icon tile → headline →
// subtext → a subtle hint → two actions), with content fit to the current page:
// support hand-offs (visitors who ask for a person) + escalation. Responsive.
// props: onSetupEscalation
const TRIGGERS = ['talk to a human', 'speak to someone', 'call me back'];

export default function TicketsEmptyState({ onSetupEscalation }) {
  return (
    <div className="rounded-2xl border border-orb-hairline bg-orb-white px-5 py-12 lg:px-10 lg:py-16">
      <div className="mx-auto flex max-w-md flex-col items-center text-center">
        <span className="flex size-12 items-center justify-center rounded-xl bg-orb-subtle text-orb-ink">
          <IconChat size={22} />
        </span>

        <h2 className="mt-5 orb-card-title text-orb-ink">Tickets will show here</h2>
        <p className="mt-2 orb-body text-orb-secondary">
          When a visitor asks to talk to a person, Orb opens a ticket with their question and how to reach them — so your team can follow up.
        </p>

        {/* Subtle hint: the kinds of messages that create a hand-off ticket. */}
        <div className="mt-6 w-full rounded-xl bg-orb-subtle px-4 py-4">
          <p className="orb-small text-orb-secondary">Orb hands off when a visitor says things like:</p>
          <div className="mt-2.5 flex flex-wrap justify-center gap-2">
            {TRIGGERS.map((t) => (
              <span key={t} className="rounded-lg border border-orb-hairline bg-orb-white px-2.5 py-1 orb-small text-orb-secondary">“{t}”</span>
            ))}
          </div>
        </div>

        <div className="mt-6 flex w-full justify-center">
          <Button variant="primary" size="md" onClick={onSetupEscalation} className="w-full justify-center sm:w-auto">Set up escalation</Button>
        </div>
      </div>
    </div>
  );
}
