import { useState } from 'react';
import Head from 'next/head';
import { orbLayout } from '../../components/orb/OrbSessionProvider';
import { Button } from '../../components/orb';
import { TemplatesCard, IntegrationsCard, ActionsTable, EditActionDrawer } from '../../components/orb/actions';

// Actions page. DATA CONTAINER: owns the page data + the on/off state; swap for
// an API/state source later (the cards never change).

const DATA = {
  templates: [
    { id: 'book', icon: 'calendar', title: 'Book a consultation', status: 'added' }
  ],
  integrations: [
    { id: 'zoho', icon: 'crm', name: 'Zoho CRM', desc: 'Connected · leads go to Sanvi’s .in account', connected: true },
    { id: 'email', icon: 'mail', name: 'Email', desc: 'Connected · frontdesk@sanvifertility.in', connected: true }
  ],
  actions: [
    { id: 'a1', icon: 'calendar', title: 'Book a first consultation', triggers: '“book an appointment”, “see a doctor”, “first visit”', happens: 'Books a slot in the branch calendar. Adds the lead to Zoho CRM.', stat: '58 booked', on: true }
  ]
};

export default function ActionsPage() {
  const [ons, setOns] = useState(() => Object.fromEntries(DATA.actions.map((a) => [a.id, a.on])));
  const actions = DATA.actions.map((a) => ({ ...a, on: ons[a.id] }));
  const toggle = (a, v) => setOns((s) => ({ ...s, [a.id]: v }));
  const [edit, setEdit] = useState(null); // the action being edited, or {} for new, or null when closed
  const openEdit = (a) => setEdit({ title: a?.title, subtitle: a ? `${a.title} · ${a.on ? 'on' : 'off'} · ${a.stat} in the last 7 days` : undefined });

  return (
    <>
      <Head><title>Actions · Orb</title></Head>
      {/* Mobile: "Your actions" first (DS: the main thing before supporting cards). */}
      <div className="mx-auto flex w-full max-w-[1200px] flex-col gap-3 lg:gap-7">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div>
              <h1 className="orb-page-title text-orb-ink">Actions</h1>
              <p className="mt-1 orb-body text-orb-secondary">What Orb can do for a visitor beyond answering. Orb only offers actions that are on.</p>
            </div>
            <Button variant="primary" size="md" onClick={() => setEdit({})} className="self-start">New action</Button>
          </div>

          <div className="order-1 lg:order-2">
            <ActionsTable subtitle="1 on · last 7 days" actions={actions} onToggle={toggle} />
          </div>

          <div className="order-2 grid grid-cols-1 gap-3 lg:order-1 lg:grid-cols-[630fr_480fr] lg:gap-7">
            <TemplatesCard templates={DATA.templates} />
            <IntegrationsCard integrations={DATA.integrations} />
          </div>
      </div>

      <EditActionDrawer open={!!edit} onClose={() => setEdit(null)} action={edit || {}} />
    </>
  );
}

ActionsPage.getLayout = orbLayout;
