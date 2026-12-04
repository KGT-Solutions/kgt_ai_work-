'use strict';

// Decides WHEN the in-chat connect form ("Book consultancy" / "Raise a ticket")
// is shown. The engine already decides whether a reply *invites* contact
// (result.awaitingContact / missReason); this gate decides whether that invite
// actually surfaces a form on this turn, so the form is earned by the
// conversation instead of popping up at the start or on every miss.
//
// Capture itself is still form-only (services/connectForm.js files the record on
// submit). This module only picks the moment.
//
// The pipeline, in order:
//   1. Hard triggers — the visitor explicitly asked for a human/demo, or the
//      bot genuinely can't serve the turn (budget exhausted / provider outage).
//      These open immediately, regardless of how far the chat has gone.
//   2. Gates — a sandbox test chat never captures; an auto-offer needs minimum
//      engagement and must not have been offered already this session.
//   3. Readiness — a repeated on-topic knowledge gap (2nd miss), or clear
//      buying intent on the sales bot, earns the offer.
// Off-topic turns never reach here with an invite (the engine redirects them
// with no awaitingContact), so they can't trigger the form.

// The visitor's own prior turns required before the bot may *auto*-offer the
// form. Keeps it from opening at the very start; a hard trigger bypasses it.
const MIN_ENGAGEMENT_TURNS = Number(process.env.FORM_MIN_ENGAGEMENT_TURNS ?? 2);
// On-topic knowledge-gap misses that must already have happened this session
// before a further gap auto-offers. 1 ⇒ the form appears on the 2nd miss.
const MIN_PRIOR_MISSES = Number(process.env.FORM_MIN_PRIOR_MISSES ?? 1);

/**
 * Why the engine is inviting contact on this reply, inferred from the reply
 * itself — no new field threaded through the engine.
 *   'explicit' — a "talk to a human / book a demo" handoff action (no missReason)
 *   'service'  — the bot can't serve the turn (budget / outage)
 *   'gap'      — an on-topic knowledge gap the bot couldn't answer
 *   null       — an ordinary answer, or an off-topic redirect
 * @param {object} reply the engine result (handoff, awaitingContact, missReason)
 * @returns {('explicit'|'service'|'gap'|null)}
 */
function offerSource(reply) {
  if (!reply) return null;
  const miss = reply.missReason;
  // A budget/outage fallback: the bot literally can't answer right now.
  if (miss === 'budget' || miss === 'outage') return 'service';
  // An explicit human/demo handoff action carries a contact invite but no
  // missReason — the visitor asked for it.
  if (reply.awaitingContact && !miss) return 'explicit';
  // An on-topic gap: the model read the docs and found no answer.
  if ((reply.awaitingContact || reply.handoff) && miss === 'no_answer') return 'gap';
  return null;
}

/**
 * The decision. Pure and synchronous — the caller gathers the signals (the
 * store read for `alreadyOffered`, the miss count, the buying-intent check) and
 * acts on the result.
 *
 * @param {object}  args
 * @param {object}  args.reply           the engine result for this turn
 * @param {boolean} args.sandbox         a dashboard test chat captures no one
 * @param {string}  args.botType         'sales' | 'support'
 * @param {number}  args.priorUserTurns  the visitor's turns before this one
 * @param {number}  args.priorGapMisses  on-topic gap misses already this session
 * @param {boolean} args.buyingIntent    this turn shows a buying signal (sales)
 * @param {boolean} args.alreadyOffered  the form was auto-offered earlier this session
 * @returns {{ offer: boolean, source?: string, reason: string }}
 */
function decideFormOffer({
  reply,
  sandbox = false,
  botType,
  priorUserTurns = 0,
  priorGapMisses = 0,
  buyingIntent = false,
  alreadyOffered = false
}) {
  // The team's own test chat never captures anyone.
  if (sandbox) return { offer: false, reason: 'sandbox' };

  const source = offerSource(reply);

  // 1. Hard triggers: the visitor asked, or the bot can't serve the turn.
  //    These open now, whatever the engagement — a visitor may ask on turn one.
  if (source === 'explicit' || source === 'service') {
    return { offer: true, source, reason: source };
  }

  // 2. Everything below is the bot proposing the form on its own. Not at the
  //    very start, and not a second time in the same conversation.
  if (alreadyOffered) return { offer: false, reason: 'already_offered' };
  if (priorUserTurns < MIN_ENGAGEMENT_TURNS) return { offer: false, reason: 'too_early' };

  // 3a. A repeated on-topic knowledge gap: converse first, then offer once the
  //     bot has missed often enough to make a human worthwhile.
  if (source === 'gap') {
    if (priorGapMisses >= MIN_PRIOR_MISSES) return { offer: true, source: 'gap', reason: 'repeated_gap' };
    return { offer: false, reason: 'gap_first_miss' };
  }

  // 3b. Sales only: a clear buying signal on a turn the bot could answer earns
  //     the offer, so a warm lead isn't lost. Support never does this — a
  //     support visitor isn't buying.
  if (buyingIntent && botType === 'sales') {
    return { offer: true, source: 'buying_intent', reason: 'buying_intent' };
  }

  return { offer: false, reason: 'no_signal' };
}

module.exports = { decideFormOffer, offerSource, MIN_ENGAGEMENT_TURNS, MIN_PRIOR_MISSES };
