'use strict';

// Signals that a sales visitor is leaning toward buying rather than just
// browsing. Used by engine/formGate.js to earn the connect form on the sales
// bot once the conversation has warmed up — even on a turn the bot could answer
// (a pricing question, say), so a warm lead isn't lost for want of an ask.
//
// Deliberately conservative: a single ambiguous word must not trigger it, and
// the gate only ever acts on this AFTER the minimum-engagement turns and once
// per session, so a false positive costs at most one polite, dismissible offer.
const BUYING = [
  /\bbuy(ing)?\b/i,
  /\bpurchas/i,
  /\bsubscri/i,
  /\bsign\s*up\b/i,
  /\bget\s+started\b/i,
  /\bpricing\b/i,
  /\bprice(s|d)?\b/i,
  /\bhow\s+much\b/i,
  /\bcost(s|ing)?\b/i,
  /\bquote\b/i,
  /\bupgrade\b/i,
  /\btrial\b/i,
  /\bpayment\b/i,
  /\bcheck\s*out\b/i,
  /\binterested\s+in\s+(buying|purchas|the|your|a\s)/i,
  /\bready\s+to\s+(buy|start|go|purchas|sign)/i,
  /\b(pro|premium|enterprise|paid|business)\s+plan\b/i
];

/**
 * True when the text shows a concrete buying signal.
 * @param {string} text the visitor's message
 * @returns {boolean}
 */
function hasBuyingIntent(text) {
  if (!text || typeof text !== 'string') return false;
  return BUYING.some((re) => re.test(text));
}

module.exports = { hasBuyingIntent };
