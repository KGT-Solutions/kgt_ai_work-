import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Button, Input, IconMail } from '..';
import { useSession } from '../../shell/DashboardShell';

// Who gets the "new lead / handoff" alert emails (ws.getNotifications /
// updateNotifications). `recipients` is who's emailed right now; `teamEmail` is
// the editable comma-separated override (null → the account email is used).
// Orb translation of the dashboard AlertRecipients.
export default function AlertRecipients() {
  const { ws } = useSession();
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ['orb-notifications'], queryFn: () => ws.getNotifications() });
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');

  const save = useMutation({
    mutationFn: (teamEmail) => ws.updateNotifications(teamEmail),
    onSuccess: (res) => { qc.setQueryData(['orb-notifications'], res); setEditing(false); }
  });

  if (!data) return null;
  const { recipients = [], teamEmail } = data;

  return (
    <div className="flex flex-col gap-2 rounded-xl border border-orb-hairline bg-orb-subtle px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
      <p className="flex min-w-0 items-start gap-2 orb-small text-orb-secondary">
        <span className="mt-0.5 shrink-0 text-orb-ink"><IconMail size={16} /></span>
        <span className="min-w-0">
          New leads and handoffs are emailed to{' '}
          <span className="text-orb-ink">{recipients.length ? recipients.join(', ') : 'no one yet'}</span>
          {!teamEmail && recipients.length > 0 && <span> (your account email)</span>}.
        </span>
      </p>

      {editing ? (
        <form
          onSubmit={(e) => { e.preventDefault(); save.mutate(draft); }}
          className="flex w-full gap-2 sm:w-auto"
        >
          <Input
            autoFocus
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="team@company.com, sales@company.com"
            aria-label="Alert email addresses"
            className="min-w-0 flex-1 sm:w-72"
          />
          <Button type="submit" size="md" variant="primary" disabled={save.isPending || save.isLoading} className={(save.isPending || save.isLoading) ? 'opacity-45' : ''}>
            {(save.isPending || save.isLoading) ? 'Saving…' : 'Save'}
          </Button>
          <Button type="button" size="md" onClick={() => setEditing(false)}>Cancel</Button>
        </form>
      ) : (
        <Button size="md" className="shrink-0" onClick={() => { setDraft(teamEmail || ''); setEditing(true); }}>Change</Button>
      )}
    </div>
  );
}
