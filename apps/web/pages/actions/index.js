import { useState } from 'react';
import Head from 'next/head';
import { orbLayout } from '../../components/orb/OrbSessionProvider';
import { Button } from '../../components/orb';
import { TemplatesCard, IntegrationsCard, EditActionDrawer } from '../../components/orb/actions';
// ActionsTable ("Your actions") commented out for now — see below.

// Actions page. DATA CONTAINER: owns the page data + the on/off state; swap for
// an API/state source later (the cards never change).

const DATA = {
  // Starter templates for the five user actions (mock — not wired).
  templates: [
    { id: 't_human', icon: 'phone', title: 'Connect to a person', status: 'added' },
    { id: 't_demo', icon: 'calendar', title: 'Book a demo or consultation', status: 'added' },
    { id: 't_reply', icon: 'file', title: 'Offer the form on “yes”', status: 'added' },
    { id: 't_smalltalk', icon: 'file', title: 'Small talk replies', status: 'added' },
    { id: 't_keyword', icon: 'link', title: 'Route by keyword', status: 'added' }
  ],
  integrations: [
    { id: 'zoho', icon: 'crm', name: 'Zoho CRM', desc: 'Connected · leads go to Sanvi’s .in account', connected: true },
    { id: 'email', icon: 'mail', name: 'Email', desc: 'Connected · frontdesk@sanvifertility.in', connected: true }
  ],
  // Mock cards for the five conversational actions the engine fires mid-chat
  // (domains/handoffActions.js + smallTalk.js). Not wired — illustrative only.
  actions: [
    { id: 'handoff_human', icon: 'phone', title: 'Connect to a person', triggers: '“talk to someone”, “speak to a human”, “call me back”', happens: 'Offers the in-chat connect form, then raises a support ticket.', stat: '34 handoffs', on: true },
    { id: 'handoff_demo', icon: 'calendar', title: 'Book a demo or consultation', triggers: '“book a demo”, “schedule a call”, “product tour”', happens: 'Offers the consultation form and captures the lead.', stat: '58 booked', on: true },
    { id: 'handoff_keyword', icon: 'link', title: 'Route by keyword', badge: { label: 'Your words', tone: 'tint' }, triggers: '“refund”, “complaint”, “cancel my order”', happens: 'Sends the chat straight to a person as a ticket.', stat: '12 routed', on: false },
    { id: 'handoff_reply', icon: 'file', title: 'Offer the form on “yes”', triggers: 'A “yes” to the bot’s follow-up offer', happens: 'Shows the connect form so they can share their details.', stat: '21 opened', on: true },
    { id: 'smalltalk', icon: 'user', title: 'Small talk replies', triggers: 'Greetings and thanks — “hi”, “thank you”', happens: 'Replies warmly without searching your knowledge.', stat: '140 replies', on: true }
  ]
};

export default function ActionsPage() {
  // "Your actions" table state kept for when the table is restored.
  // const [ons, setOns] = useState(() => Object.fromEntries(DATA.actions.map((a) => [a.id, a.on])));
  // const actions = DATA.actions.map((a) => ({ ...a, on: ons[a.id] }));
  // const toggle = (a, v) => setOns((s) => ({ ...s, [a.id]: v }));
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

          {/* "Your actions" table commented out for now.
          <div className="order-1 lg:order-2">
            <ActionsTable subtitle={`${actions.filter((a) => a.on).length} on · last 7 days`} actions={actions} onToggle={toggle} />
          </div> */}

          <div className="grid grid-cols-1 gap-3 lg:grid-cols-[630fr_480fr] lg:gap-7">
            <TemplatesCard templates={DATA.templates} />
            <IntegrationsCard integrations={DATA.integrations} />
          </div>
      </div>

      <EditActionDrawer open={!!edit} onClose={() => setEdit(null)} action={edit || {}} />
    </>
  );
}

ActionsPage.getLayout = orbLayout;
