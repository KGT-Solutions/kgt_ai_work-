const prisma = require('../lib/prisma');
const { logger } = require('../lib/logger');
const { sendMail, maskAddress } = require('./mailer');
const { store, keys } = require('../lib/sharedStore');
const { chatImagePath } = require('./shared/chatImage');
const { emailTypeEnabled } = require('./emailConnection');

// Absolute base for image links in an email — the API's own public URL. Links
// are only rendered when it is set; otherwise the alert notes the attachment in
// words and the recipient opens it from the dashboard.
const imageBase = () => String(process.env.PUBLIC_API_URL || '').replace(/\/+$/, '');

// The visitor images on one transcript message, as absolute URLs. Empty when
// there are none or no public base is configured.
function imageLinks(tenantId, message) {
  const base = imageBase();
  if (!base || !message.imageKeys?.length) return [];
  return message.imageKeys.map((key) => `${base}${chatImagePath(tenantId, key, 'image/jpeg')}`);
}

// Alert emails to the TENANT'S OWN team, so someone can follow up while the
// visitor is still around:
//   - lead captured: a visitor left their email in a chat (services/leads.js);
//   - needs attention: the bot handed the visitor off to a person
//     (services/tenantChat.js).
// Recipients: the mailbox the company set up in the Email section (connected
// Google/Microsoft account, else its custom SMTP From address), else the
// signup email, else the tenant's dashboard users. (Tenant.teamEmail is no
// longer read or set.) Visitor-typed text goes only to these addresses, which the
// tenant controls — never to an address typed into the chat.
//
// The widget is public, so anyone can make the bot hand off over and over.
// Needs-attention alerts are throttled: one per conversation per
// ALERT_SESSION_COOLDOWN_MIN, and at most ALERT_TENANT_MAX_PER_HOUR per
// tenant (lead alerts count toward the same hourly cap). A throttled alert is
// logged, not lost: the conversation is in the dashboard's Conversations section and
// the handoff is a ticket. TEAM_ALERTS_ENABLED=false turns all of it off.
//
// Everything here is fire-and-forget and never throws into the chat reply.

const env = (name) => String(process.env[name] || '').trim();
const numberEnv = (name, fallback) => {
  const n = Number(env(name));
  return env(name) !== '' && Number.isFinite(n) && n >= 0 ? n : fallback;
};

const sessionCooldownMs = () => numberEnv('ALERT_SESSION_COOLDOWN_MIN', 30) * 60 * 1000;
const tenantMaxPerHour = () => numberEnv('ALERT_TENANT_MAX_PER_HOUR', 20);
const alertsEnabled = () => env('TEAM_ALERTS_ENABLED').toLowerCase() !== 'false';
const MAX_RECIPIENTS = 5;
const TRANSCRIPT_LINES = 6;
const LINE_CHARS = 500;
const HOUR_MS = 60 * 60 * 1000;

// Held in lib/sharedStore.js rather than in a Map here, so the throttle is one
// throttle however many API instances are running: with a Map per process, two
// containers meant two cooldowns and twice the hourly cap, and the tenant's
// team got the duplicate emails this is meant to prevent. A restart still
// forgets the throttle, which only means one extra alert.
//
// It also bounds the memory: the per-session cooldown now expires with the
// cooldown itself, where the Map held one entry per conversation for the life
// of the process and never evicted any of them.

/** Peek, deliberately: it must not consume an allowance that may not be used. */
async function underTenantCap(tenantId) {
  return (await store().countWindow(keys.alertTenant(tenantId), HOUR_MS)) < tenantMaxPerHour();
}
function recordSend(tenantId) {
  return store().incrWindow(keys.alertTenant(tenantId), HOUR_MS);
}
async function sessionOnCooldown(tenantId, sessionId) {
  return (await store().get(keys.alertSession(tenantId, sessionId))) !== null;
}
function markSessionAlerted(tenantId, sessionId) {
  return store().set(keys.alertSession(tenantId, sessionId), 1, sessionCooldownMs());
}

/** For tests: clears the whole shared store, throttles included. */
function resetAlertThrottle() {
  return store().reset();
}

const isEmail = (s) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);

/** "Acme Support <help@acme.com>" or "help@acme.com" → "help@acme.com"; anything else → null. */
function addressOf(raw) {
  const s = String(raw || '').trim();
  const angled = s.match(/<([^<>\s]+)>\s*$/);
  const addr = (angled ? angled[1] : s).trim().toLowerCase();
  return isEmail(addr) && addr.length <= 254 ? addr : null;
}

/**
 * The mailbox the company set up in the Email section: a connected Google /
 * Microsoft account first (the same precedence services/mailer.js sends with),
 * else its enabled custom SMTP's From address. Reads the stored rows only —
 * no token refresh, no decryption — so it's cheap for the dashboard to show.
 * @returns {Promise<string|null>}
 */
async function emailSectionMailbox(tenantId) {
  if (!tenantId) return null;
  try {
    const [oauth, smtp] = await Promise.all([
      prisma.tenantEmailSettings.findUnique({ where: { tenantId } }),
      prisma.tenantSmtpConfig.findUnique({ where: { tenantId } })
    ]);
    const connected = oauth && oauth.provider && oauth.refreshToken && oauth.authMode === 'own_client' &&
      oauth.clientId && oauth.clientSecret;
    const fromOauth = connected ? addressOf(oauth.oauthEmail) : null;
    if (fromOauth) return fromOauth;
    if (smtp && smtp.isEnabled && smtp.smtpHost && smtp.smtpPass) return addressOf(smtp.smtpFrom) || addressOf(smtp.smtpUser);
  } catch (err) {
    logger.warn(`[alerts] could not read the Email-section mailbox (tenant ${tenantId}): ${err.message}`);
  }
  return null;
}

/**
 * Who gets the team alerts, and why: the Email-section mailbox; with none set
 * up, the signup email; failing that, the first dashboard users.
 * @returns {Promise<{ recipients: string[], source: 'email-section'|'signup'|'users'|'none' }>}
 */
async function alertRecipients(tenant) {
  const mailbox = await emailSectionMailbox(tenant.id);
  if (mailbox) return { recipients: [mailbox], source: 'email-section' };
  const signup = addressOf(tenant.signupEmail);
  if (signup) return { recipients: [signup], source: 'signup' };
  const users = await prisma.tenantUser.findMany({
    where: { tenantId: tenant.id }, orderBy: { createdAt: 'asc' }, take: MAX_RECIPIENTS, select: { email: true }
  });
  const emails = users.map((u) => addressOf(u.email)).filter(Boolean);
  return emails.length ? { recipients: emails, source: 'users' } : { recipients: [], source: 'none' };
}

/** @returns {Promise<string[]>} who on the tenant's team gets alerts; may be empty */
async function teamRecipients(tenant) {
  return (await alertRecipients(tenant)).recipients;
}

// ── Email bodies

const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const BOT_LABEL = { sales: 'Sales', support: 'Support' };
const clip = (s, n = LINE_CHARS) => { const t = String(s || '').trim(); return t.length > n ? `${t.slice(0, n).trimEnd()}…` : t; };

// Opens Leads & Summaries on that view, with the conversation's drawer open when
// sessionId is given — or, for view 'tickets', the Tickets page (support stream);
// for 'improvements', the Knowledge page's Improvements tab; for 'sessions'
// (handoffs), that visitor's chat in Conversations.
function dashboardLink(view, sessionId) {
  const base = env('DASHBOARD_URL').replace(/\/+$/, '');
  if (!base) return null;
  if (view === 'tickets') return `${base}/dashboard/tickets`;
  if (view === 'sessions') {
    return `${base}/dashboard/conversations${sessionId ? `?${new URLSearchParams({ session: sessionId })}` : ''}`;
  }
  if (view === 'improvements') {
    const qs = new URLSearchParams({ tab: 'improvements', ...(sessionId ? { session: sessionId } : {}) }).toString();
    return `${base}/dashboard/documents?${qs}`;
  }
  const qs = new URLSearchParams({ ...(view ? { view } : {}), ...(sessionId ? { session: sessionId } : {}) }).toString();
  return `${base}/dashboard/leads${qs ? `?${qs}` : ''}`;
}

// Internal email: a plain, scannable layout. rows: [label, value]; transcript: [{ role, content }];
// summary: the AI conversation summary (plain text, one item per line), when there is one.
function alertEmail({ tenant, subject, heading, intro, rows, transcript, summary, view, sessionId }) {
  const link = dashboardLink(view, sessionId);
  // Each message, with any images the visitor attached noted beneath it — a
  // link when a public base is configured, otherwise a word that there's one.
  const lines = transcript.flatMap((m) => {
    const head = `${m.role === 'user' ? 'Visitor' : 'Bot'}: ${clip(m.content)}`;
    const urls = imageLinks(tenant.id, m);
    const imgs = urls.length
      ? urls.map((u) => `  📎 ${u}`)
      : (m.imageKeys?.length ? [`  📎 ${m.imageKeys.length} image(s) attached — open in the dashboard`] : []);
    return [head, ...imgs];
  });
  const text = [
    heading, '', intro, '',
    ...rows.map(([k, v]) => `${k}: ${v}`),
    ...(summary ? ['', 'AI summary:', summary] : []),
    ...(lines.length ? ['', 'Latest messages:', ...lines] : []),
    ...(link ? ['', `Open in the dashboard: ${link}`] : []),
    '', `-- KGT AI Hub alert for ${tenant.name}`
  ].join('\n');

  const td = 'padding:4px 0;font-size:14px;line-height:1.5;vertical-align:top;';
  const html = `<!doctype html><html><body style="margin:0;padding:24px 12px;background:#f4f6fa;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:600px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;">
<tr><td style="padding:22px 28px 8px;"><h1 style="margin:0 0 8px;font-size:19px;color:#0f172a;">${escapeHtml(heading)}</h1>
<p style="margin:0 0 14px;font-size:14px;line-height:1.6;color:#334155;">${escapeHtml(intro)}</p>
<table role="presentation" cellspacing="0" cellpadding="0">${rows.map(([k, v]) =>
    `<tr><td style="${td}color:#64748b;padding-right:14px;white-space:nowrap;">${escapeHtml(k)}</td><td style="${td}color:#0f172a;">${escapeHtml(v)}</td></tr>`).join('')}</table>
</td></tr>
${summary ? `<tr><td style="padding:8px 28px 4px;"><p style="margin:0 0 8px;font-size:12px;font-weight:600;letter-spacing:.06em;text-transform:uppercase;color:#64748b;">AI summary</p>
<p style="margin:0;padding:10px 14px;border-left:3px solid #22d3ee;border-radius:6px;background:#f8fafc;font-size:14px;line-height:1.6;color:#0f172a;">${escapeHtml(summary).replace(/\n/g, '<br>')}</p></td></tr>` : ''}
${lines.length ? `<tr><td style="padding:8px 28px 4px;"><p style="margin:0 0 8px;font-size:12px;font-weight:600;letter-spacing:.06em;text-transform:uppercase;color:#64748b;">Latest messages</p>
${transcript.map((m) => {
      const urls = imageLinks(tenant.id, m);
      const imgHtml = urls.length
        ? `<div style="margin:2px 0 8px;">${urls.map((u) => `<a href="${escapeHtml(u)}" style="display:inline-block;margin:0 6px 6px 0;"><img src="${escapeHtml(u)}" alt="Attached by visitor" width="88" height="88" style="width:88px;height:88px;object-fit:cover;border-radius:8px;border:1px solid #e2e8f0;" /></a>`).join('')}</div>`
        : (m.imageKeys?.length ? `<p style="margin:0 0 8px;font-size:12px;color:#64748b;">📎 ${m.imageKeys.length} image(s) attached — open in the dashboard</p>` : '');
      return `<p style="margin:0 0 ${imgHtml ? '2px' : '8px'};padding:8px 12px;border-radius:8px;font-size:13px;line-height:1.5;white-space:pre-line;${m.role === 'user' ? 'background:#ecfeff;color:#0f172a;' : 'background:#f8fafc;color:#334155;'}"><strong>${m.role === 'user' ? 'Visitor' : 'Bot'}:</strong> ${escapeHtml(clip(m.content))}</p>${imgHtml}`;
    }).join('')}</td></tr>` : ''}
${link ? `<tr><td style="padding:10px 28px 4px;"><a href="${escapeHtml(link)}" style="display:inline-block;padding:9px 16px;border-radius:8px;background:#0f172a;color:#ffffff;font-size:14px;text-decoration:none;">Open in the dashboard</a></td></tr>` : ''}
<tr><td style="padding:16px 28px 20px;font-size:12px;color:#94a3b8;">KGT AI Hub alert for ${escapeHtml(tenant.name)}. Change who gets these on the Leads &amp; Summaries page.</td></tr>
</table></body></html>`;
  return { subject, text, html };
}

async function recentTranscript(tenantId, sessionId) {
  if (!sessionId) return [];
  const rows = await prisma.chatMessage.findMany({
    where: { sessionId, session: { tenantId } }, orderBy: [{ createdAt: 'desc' }, { role: 'asc' }], take: TRANSCRIPT_LINES,
    select: { role: true, content: true, imageKeys: true }
  });
  return rows.reverse();
}

async function send({ tenant, kind, mail, replyTo, now }) {
  const to = await teamRecipients(tenant);
  if (!to.length) {
    logger.warn(`[alerts] ${kind} NOT sent (tenant ${tenant.slug || tenant.id}): no Email-section mailbox, signup email or dashboard user to send it to`);
    return { sent: false, reason: 'no-recipient' };
  }
  await recordSend(tenant.id);
  // These alerts are KGT → the tenant's own team ("a visitor chatted / left a
  // lead"), so they go out from the PLATFORM mailbox (SMTP_FROM,
  // connect@kgt.solutions) — deliberately NOT the tenant's own SMTP/OAuth.
  // Passing no tenantId skips the tenant-sender precedence in services/mailer.js
  // and uses the platform transport. (The visitor-facing confirmation in
  // services/leads.js still sends from the tenant's own sender.) Reply-To is the
  // visitor, so the team can still answer them straight from the alert.
  const result = await sendMail({ to, ...mail, replyTo, label: `${kind}, tenant ${tenant.slug || tenant.id}` });
  if (result.sent) logger.info(`[alerts] ${kind} sent via ${result.via} to ${to.map(maskAddress).join(', ')} (tenant ${tenant.slug || tenant.id})`);
  return result;
}

/**
 * A visitor left their email. The alert's Reply-To is the visitor, so the
 * team can answer straight from their inbox. Never throws.
 * @param {{ tenant: object, lead: { id, botType, email, sessionId }, summary?: string|null }} params
 *   summary: the AI conversation summary (services/leads.js waits for it, briefly)
 */
async function notifyLeadCaptured({ tenant, lead, summary = null }) {
  try {
    if (!alertsEnabled()) return { sent: false, reason: 'disabled' };
    // Per-email toggle (dashboard → Email settings). The lead is still captured
    // and visible in the dashboard; only the team email is suppressed.
    if (!await emailTypeEnabled(tenant.id, 'leadAlerts')) {
      logger.info(`[alerts] lead alert SKIPPED (lead ${lead.id}, tenant ${tenant.slug || tenant.id}): "new lead" emails are turned off for this tenant`);
      return { sent: false, reason: 'disabled-by-tenant' };
    }
    const now = Date.now();
    if (!await underTenantCap(tenant.id)) {
      logger.warn(`[alerts] lead alert THROTTLED (lead ${lead.id}, tenant ${tenant.slug || tenant.id}): hourly cap reached; the lead is in the dashboard`);
      return { sent: false, reason: 'throttled' };
    }
    const bot = BOT_LABEL[lead.botType] || 'Support';
    const transcript = await recentTranscript(tenant.id, lead.sessionId);
    const mail = alertEmail({
      tenant,
      // The visitor's address stays in the subject, so each lead is its own thread in the inbox.
      subject: `New Lead Captured from ${bot} Bot! ${lead.email}`,
      heading: `New Lead Captured from ${bot} Bot!`,
      intro: `A visitor shared their email with your ${bot} bot. Reply to this email to reach them directly.` +
        (summary ? '' : ' The AI summary of the conversation will be on the Leads & Summaries page shortly.'),
      rows: [['Email', lead.email], ['Bot', bot], ['Time', new Date(now).toUTCString()], ['Session', lead.sessionId || '—']],
      transcript,
      summary,
      view: 'leads'
    });
    return await send({ tenant, kind: 'lead alert', mail, replyTo: lead.email, now });
  } catch (err) {
    logger.error(`[alerts] ERROR: lead alert FAILED (lead ${lead.id}, tenant ${tenant.id}): ${err.stack || err.message}`);
    return { sent: false, reason: 'exception' };
  }
}

/**
 * Whether a turn needs a person's attention: the bot handed the visitor off to
 * a person. Off-topic redirects ("what's the capital of France?") are not, and
 * neither is an ordinary answer — a reply that scored low but still answered is
 * reviewable in Improvements and Conversations, not emailed. (A below-the-gate
 * reply never reaches here as an answer: the gate turns it into a handoff.)
 */
function needsAttention(result) {
  if (!result || result.offTopic) return null;
  if (result.handoff) return 'handoff';
  return null;
}

/**
 * Called after every chat turn; sends an alert only when needsAttention() says
 * so and the throttle allows. Never throws.
 * @param {{ tenant: object, botType: string, sessionId: string, query: string, result: object }} params
 */
async function notifyIfNeedsAttention({ tenant, botType, sessionId, query, result }) {
  try {
    const reason = needsAttention(result);
    if (!reason || !alertsEnabled()) return { sent: false, reason: reason ? 'disabled' : 'not-needed' };
    // Per-email toggle (dashboard → Email settings). The handoff is still filed
    // as a ticket and the conversation is in Sessions; only the email is held.
    if (!await emailTypeEnabled(tenant.id, 'attentionAlerts')) {
      logger.info(`[alerts] needs-attention alert SKIPPED (session ${sessionId}, tenant ${tenant.slug || tenant.id}): these emails are turned off for this tenant`);
      return { sent: false, reason: 'disabled-by-tenant' };
    }
    const now = Date.now();
    if (await sessionOnCooldown(tenant.id, sessionId)) return { sent: false, reason: 'session-cooldown' };
    if (!await underTenantCap(tenant.id)) {
      logger.warn(`[alerts] needs-attention alert THROTTLED (session ${sessionId}, tenant ${tenant.slug || tenant.id}): hourly cap reached`);
      return { sent: false, reason: 'throttled' };
    }
    await markSessionAlerted(tenant.id, sessionId);

    const bot = BOT_LABEL[botType] || 'Support';
    // The confidence behind the handoff, shown for context (how weak the match was).
    const pct = typeof result.confidence === 'number' ? `${Math.round(result.confidence * 100)}%` : 'n/a';
    const mail = alertEmail({
      tenant,
      subject: `${bot} bot handed a visitor to your team`,
      heading: 'A visitor needs a person',
      // No "filed as a ticket" claim: only a support visitor with someone to get
      // back to becomes a ticket (services/recordStream.js); a miss is in Improvements.
      intro: `Your ${bot} bot couldn't help with this and offered a follow-up from your team.`,
      rows: [['Question', clip(query, 300)], ['Bot', bot], ['Confidence', pct], ['Session', sessionId], ['Time', new Date(now).toUTCString()]],
      transcript: await recentTranscript(tenant.id, sessionId),
      view: 'sessions',
      sessionId
    });
    return await send({ tenant, kind: 'handoff alert', mail, now });
  } catch (err) {
    logger.error(`[alerts] ERROR: needs-attention alert FAILED (session ${sessionId}, tenant ${tenant.id}): ${err.stack || err.message}`);
    return { sent: false, reason: 'exception' };
  }
}

/**
 * A visitor submitted the in-chat connect form ("Raise a ticket" on support,
 * "Book consultancy" on sales). Alerts the team with the details they gave, with
 * the visitor as Reply-To so the team can answer from their inbox. Reuses the
 * handoff/attention toggle and the hourly cap. Never throws.
 * @param {{ tenant: object, ticket: { id, query, botType, sessionId, contactEmail, visitorName, contactPhone }, botType: string, via?: 'form'|'chat' }} params
 *   via: 'chat' when a support visitor left their email in the conversation
 *   (services/leads.js ensureSupportContact) rather than submitting the form
 */
async function notifyTicketFiled({ tenant, ticket, botType, via = 'form' }) {
  try {
    if (!alertsEnabled()) return { sent: false, reason: 'disabled' };
    // Shares the handoff/needs-attention toggle: both are "the bot sent someone
    // to your team". The ticket/lead is saved and in the dashboard regardless.
    if (!await emailTypeEnabled(tenant.id, 'attentionAlerts')) {
      logger.info(`[alerts] ticket alert SKIPPED (ticket ${ticket.id}, tenant ${tenant.slug || tenant.id}): these emails are turned off for this tenant`);
      return { sent: false, reason: 'disabled-by-tenant' };
    }
    const now = Date.now();
    // One alert per visitor per ALERT_SESSION_COOLDOWN_MIN, like the handoff
    // alert's per-chat cooldown. Without it, one visitor resubmitting the form
    // sent an email each time AND used up the tenant's hourly cap, silencing
    // real lead and handoff alerts. Every ticket is still saved and listed.
    const who = ticket.contactEmail ? `ticket:${String(ticket.contactEmail).toLowerCase()}` : ticket.sessionId && `ticket-session:${ticket.sessionId}`;
    if (who && await sessionOnCooldown(tenant.id, who)) {
      logger.info(`[alerts] ticket alert skipped (ticket ${ticket.id}, tenant ${tenant.slug || tenant.id}): this visitor was alerted recently; the ticket is in the dashboard`);
      return { sent: false, reason: 'visitor-cooldown' };
    }
    if (!await underTenantCap(tenant.id)) {
      logger.warn(`[alerts] ticket alert THROTTLED (ticket ${ticket.id}, tenant ${tenant.slug || tenant.id}): hourly cap reached; the ticket is in the dashboard`);
      return { sent: false, reason: 'throttled' };
    }
    if (who) await markSessionAlerted(tenant.id, who);
    const bot = BOT_LABEL[botType] || 'Support';
    const sales = botType === 'sales';
    const noun = sales ? 'consultancy request' : 'support ticket';
    const email = ticket.contactEmail || '';
    const mail = alertEmail({
      tenant,
      subject: `New ${noun} from your ${bot} bot${email ? ` — ${email}` : ''}`,
      heading: sales ? 'New consultancy request' : 'New support ticket',
      intro: (via === 'chat'
        ? `A visitor left their email with your ${bot} bot and is waiting for your team.`
        : `A visitor submitted the ${sales ? '“Book consultancy”' : '“Raise a ticket”'} form.`) +
        (email ? ' Reply to this email to reach them directly.' : ''),
      rows: [
        ['Name', ticket.visitorName || '—'],
        ['Email', email || '—'],
        ['Phone', ticket.contactPhone || '—'],
        ['Request', clip(ticket.query, 300)],
        ['Bot', bot],
        ['Time', new Date(now).toUTCString()],
        ['Session', ticket.sessionId || '—']
      ],
      transcript: await recentTranscript(tenant.id, ticket.sessionId),
      view: sales ? 'leads' : 'tickets',
      sessionId: ticket.sessionId
    });
    return await send({ tenant, kind: 'ticket alert', mail, replyTo: email || undefined, now });
  } catch (err) {
    logger.error(`[alerts] ERROR: ticket alert FAILED (ticket ${ticket?.id}, tenant ${tenant.id}): ${err.stack || err.message}`);
    return { sent: false, reason: 'exception' };
  }
}

module.exports = {
  dashboardLink,
  notifyLeadCaptured,
  notifyTicketFiled,
  notifyIfNeedsAttention,
  needsAttention,
  teamRecipients,
  alertRecipients,
  emailSectionMailbox,
  resetAlertThrottle
};
