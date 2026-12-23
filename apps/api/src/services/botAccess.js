const { botsFor } = require('./shared/botScope');
const { logger } = require('../lib/logger');

// Which bots answer a company's visitors. A company picks Support, Sales or
// both at signup (Tenant.botPreference, changeable on the dashboard Overview);
// a bot it didn't pick is not deployed and must not answer, take a form or
// spend the company's tokens — whatever an old embed snippet still asks for.
// The dashboard hides the bot too, but this is the rule that holds: chat,
// speech-to-speech and the connect form all check it on the live widget routes.
// The dashboard's own test chat (sandbox) is exempt: it writes nothing and is
// already limited to the deployed bots in the dashboard.

const UNAVAILABLE_MESSAGE = 'This assistant isn’t available right now.';

/** Whether this company deploys the bot ('support' | 'sales'). */
const isBotDeployed = (tenant, botType) => botsFor(tenant?.botPreference).includes(botType);

/** The bot a request that names none goes to: the only deployed one, else support. */
const defaultBotFor = (tenant) => botsFor(tenant?.botPreference)[0];

// One warning per company + bot + route an hour: a website still carrying an
// old snippet for a bot the company dropped would otherwise log every message.
const LOG_EVERY_MS = 60 * 60 * 1000;
const MAX_TRACKED = 5000;
const lastLogged = new Map();

/** Log (throttled) that a live request asked for a bot the company doesn't deploy. */
function noteUndeployedBot(tenant, botType, route, now = Date.now()) {
  const key = `${tenant?.id}:${botType}:${route}`;
  const last = lastLogged.get(key);
  if (last && now - last < LOG_EVERY_MS) return false;
  if (lastLogged.size >= MAX_TRACKED) lastLogged.clear();
  lastLogged.set(key, now);
  logger.warn(`[botAccess] ${route}: ${botType} bot requested but tenant ${tenant?.slug || tenant?.id} ` +
    `deploys only ${botsFor(tenant?.botPreference).join(' + ')} — an outdated embed snippet is still live on a website`);
  return true;
}

module.exports = { UNAVAILABLE_MESSAGE, isBotDeployed, defaultBotFor, noteUndeployedBot, _lastLogged: lastLogged };
