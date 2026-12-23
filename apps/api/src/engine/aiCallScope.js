const { AsyncLocalStorage } = require('async_hooks');

// Counts the AI calls made while one piece of work runs, without threading a
// counter through every function in between. A visitor's chat turn passes
// through retrieval, translation, the answer, bridge replies and more, and
// only some of those reach the AI provider; this lets services/tenantChat.js
// ask afterwards "did this turn cost anything?" (cache hits, greetings and
// small talk do not).
//
// engine/llmClient.js calls noteAiCall() once per answer a provider actually
// returned. Outside a scope it does nothing, so summaries, audits and other
// background work are unaffected.

const scope = new AsyncLocalStorage();

/**
 * Runs fn, counting the AI calls made inside it (including in anything it awaits).
 * @template T
 * @param {() => Promise<T>} fn
 * @returns {Promise<{ value: T, aiCalls: number }>} on success; on failure the
 *   error is rethrown with `aiCalls` attached
 */
async function countAiCalls(fn) {
  const counter = { calls: 0 };
  try {
    const value = await scope.run(counter, fn);
    return { value, aiCalls: counter.calls };
  } catch (err) {
    if (err && typeof err === 'object') err.aiCalls = counter.calls;
    throw err;
  }
}

/** Records one AI call in the current scope, if there is one. */
function noteAiCall() {
  const counter = scope.getStore();
  if (counter) counter.calls += 1;
}

module.exports = { countAiCalls, noteAiCall };
