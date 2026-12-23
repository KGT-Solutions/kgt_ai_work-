const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { countAiCalls, noteAiCall } = require('../../src/engine/aiCallScope');

// engine/aiCallScope.js: what the per-company chat cap uses to tell a turn that
// reached the AI from a free one. Each turn must count only its OWN calls, even
// with many turns in flight at once.

const tick = (ms) => new Promise((r) => setTimeout(r, ms));

describe('aiCallScope', () => {
  test('counts the calls made inside, through awaits and timers', async () => {
    const { value, aiCalls } = await countAiCalls(async () => {
      noteAiCall();
      await tick(5);
      await Promise.all([(async () => { await tick(1); noteAiCall(); })(), (async () => { noteAiCall(); })()]);
      return 'done';
    });
    assert.equal(value, 'done');
    assert.equal(aiCalls, 3);
  });

  test('a free turn counts zero; outside any scope noteAiCall does nothing', async () => {
    noteAiCall();
    const { aiCalls } = await countAiCalls(async () => { await tick(1); return 1; });
    assert.equal(aiCalls, 0);
  });

  test('turns running at the same time never count each other\'s calls', async () => {
    const turn = (calls) => countAiCalls(async () => {
      for (let i = 0; i < calls; i++) { await tick(Math.random() * 5); noteAiCall(); }
    });
    const results = await Promise.all([0, 1, 2, 3, 0, 5, 1].map(turn));
    assert.deepEqual(results.map((r) => r.aiCalls), [0, 1, 2, 3, 0, 5, 1]);
  });

  test('a turn that fails still reports the calls it made', async () => {
    await assert.rejects(
      countAiCalls(async () => { noteAiCall(); noteAiCall(); throw new Error('boom'); }),
      (err) => err.message === 'boom' && err.aiCalls === 2
    );
  });
});
