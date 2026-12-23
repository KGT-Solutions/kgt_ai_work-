// Simulated, API-SHAPED session data for the Conversations "Real" mode. Used only
// as a fallback when ws.listSessions returns nothing (dev/demo), so the wired UI
// — per-bot counts, Summarize, Pause/Resume, Export — can be previewed with
// content. Shapes mirror the real Sessions API (listSessions → { sessions },
// getSession → session with messages, sessionCounts → { sales, support }).

const now = Date.now();
const iso = (minsAgo) => new Date(now - minsAgo * 60000).toISOString();

export const SIM_SESSIONS = [
  { id: 'sim-1', botType: 'support', leads: [{ email: 'ananya.r@example.com', status: 'CONTACTED' }], messageCount: 6, startedAt: iso(42), lastMessageAt: iso(40), summary: 'Intent: IVF cost and insurance\nKey questions: price of one cycle; Star Health cover\nOutcome: price given, insurance ticket raised, consultation booked', summaryStatus: 'done' },
  { id: 'sim-2', botType: 'support', leads: [], messageCount: 4, startedAt: iso(75), lastMessageAt: iso(73), summary: 'Intent: Insurance acceptance for IVF', summaryStatus: 'done' },
  { id: 'sim-3', botType: 'sales', leads: [{ email: 'meera.j@example.com', status: 'NEW' }], messageCount: 5, startedAt: iso(130), lastMessageAt: iso(128), summary: '', summaryStatus: 'none' },
  { id: 'sim-4', botType: 'sales', leads: [], messageCount: 8, startedAt: iso(200), lastMessageAt: iso(195), summary: 'Intent: Egg-freezing storage fee', summaryStatus: 'pending' },
  { id: 'sim-5', botType: 'support', leads: [{ email: 'rohit.k@example.com', status: 'NEW' }], messageCount: 3, startedAt: iso(260), lastMessageAt: iso(258), summary: 'Intent: Wants to talk to a doctor now', summaryStatus: 'done' },
  { id: 'sim-6', botType: 'sales', leads: [], messageCount: 7, startedAt: iso(320), lastMessageAt: iso(318), summary: 'Intent: Sunday branch opening hours', summaryStatus: 'done' }
];

export const SIM_COUNTS = {
  support: SIM_SESSIONS.filter((s) => s.botType === 'support').length,
  sales: SIM_SESSIONS.filter((s) => s.botType === 'sales').length
};

const MESSAGES = {
  'sim-1': [
    { role: 'user', content: 'IVF ka total kharcha kitna hai? Medicines included?', createdAt: iso(42) },
    { role: 'assistant', content: 'One IVF cycle at Sanvi starts at ₹1,65,000, including medicines up to ₹40,000. Your doctor confirms the final plan at the first consultation.', createdAt: iso(42) },
    { role: 'user', content: 'Star Health cover karta hai kya?', createdAt: iso(41) },
    { role: 'assistant', content: 'I don’t have Sanvi’s insurance details yet. I can pass your question to the team with your number so they can confirm.', createdAt: iso(41) },
    { role: 'user', content: 'Theek hai. Kharadi mein first consultation book karna hai.', createdAt: iso(40) },
    { role: 'assistant', content: 'You’re booked at Sanvi Kharadi on Thu 5 Nov, 10 am. The front desk will call to confirm within 2 hours.', createdAt: iso(40) }
  ],
  'sim-2': [
    { role: 'user', content: 'Do you accept Star Health insurance for IVF?', createdAt: iso(75) },
    { role: 'assistant', content: 'Insurance details aren’t in my knowledge yet. I’ve noted your question for the team.', createdAt: iso(75) }
  ],
  'sim-3': [
    { role: 'user', content: 'Which doctors work at the Kharadi branch?', createdAt: iso(130) },
    { role: 'assistant', content: 'Dr. Sanjana Patil and Dr. Amit Rao consult at Kharadi. Would you like to book a first consultation?', createdAt: iso(130) },
    { role: 'user', content: 'Yes, please.', createdAt: iso(129) }
  ],
  'sim-4': [
    { role: 'user', content: 'Egg freezing ki storage fee kitni hai?', createdAt: iso(200) },
    { role: 'assistant', content: 'Egg storage is ₹25,000 per year at Sanvi. The first year is included in the freezing package.', createdAt: iso(200) }
  ],
  'sim-5': [
    { role: 'user', content: 'Can I talk to a doctor right now?', createdAt: iso(260) },
    { role: 'assistant', content: 'I’ll connect you with the Sanvi team. Please share your number and they’ll call you back shortly.', createdAt: iso(260) }
  ],
  'sim-6': [
    { role: 'user', content: 'Sunday ko Baner branch khula hai?', createdAt: iso(320) },
    { role: 'assistant', content: 'Baner is open Sunday 9 am–1 pm. Would you like the address?', createdAt: iso(320) }
  ]
};

export const SIM_DETAILS = Object.fromEntries(SIM_SESSIONS.map((s) => [s.id, {
  ...s,
  tenantId: 'sim',
  summarizedAt: s.summaryStatus === 'done' ? s.lastMessageAt : null,
  pausedAt: s.id === 'sim-4' ? iso(190) : null, // one paused session to preview Resume
  messages: MESSAGES[s.id] || []
}]));
