const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { featureAccess } = require('../../src/services/featureAccess');

// Effective access = subscription entitlement (Tenant.ent*) AND the tenant's own
// preference (TenantGuardrails.*Enabled). Entitlement fails closed (absent ⇒ off);
// preference fails open (absent ⇒ on).

const ALL_ENT = { entImageUpload: true, entVoiceInput: true, entSpeechToSpeech: true };
const NO_ENT = { entImageUpload: false, entVoiceInput: false, entSpeechToSpeech: false };

describe('featureAccess — entitlement AND preference', () => {
  test('entitled + preferred on ⇒ live', () => {
    const a = featureAccess(ALL_ENT, { imagesEnabled: true, voiceInputEnabled: true, speechToSpeechEnabled: true });
    assert.deepEqual(
      { i: a.imageUpload, v: a.voiceInput, s: a.speechToSpeech },
      { i: true, v: true, s: true }
    );
  });

  test('entitled but tenant switched off ⇒ not live (but entitlement still shown)', () => {
    const a = featureAccess(ALL_ENT, { imagesEnabled: false, voiceInputEnabled: false, speechToSpeechEnabled: false });
    assert.equal(a.imageUpload, false);
    assert.equal(a.voiceInput, false);
    assert.equal(a.speechToSpeech, false);
    assert.deepEqual(a.entitlements, { imageUpload: true, voiceInput: true, speechToSpeech: true });
    assert.deepEqual(a.preferences, { imageUpload: false, voiceInput: false, speechToSpeech: false });
  });

  test('NOT entitled ⇒ never live, even if the tenant preference is on', () => {
    const a = featureAccess(NO_ENT, { imagesEnabled: true, voiceInputEnabled: true, speechToSpeechEnabled: true });
    assert.equal(a.imageUpload, false);
    assert.equal(a.voiceInput, false);
    assert.equal(a.speechToSpeech, false);
    assert.deepEqual(a.entitlements, { imageUpload: false, voiceInput: false, speechToSpeech: false });
    // preferences still reflect what the tenant chose, so the UI can show "on but locked".
    assert.deepEqual(a.preferences, { imageUpload: true, voiceInput: true, speechToSpeech: true });
  });

  test('entitlement fails closed: missing tenant / columns ⇒ everything off', () => {
    for (const t of [null, undefined, {}]) {
      const a = featureAccess(t, { imagesEnabled: true, voiceInputEnabled: true, speechToSpeechEnabled: true });
      assert.equal(a.imageUpload, false);
      assert.equal(a.voiceInput, false);
      assert.equal(a.speechToSpeech, false);
    }
  });

  test('preference fails open: an entitled feature with a pre-columns guardrails row ⇒ live', () => {
    // A guardrails row saved before these columns existed has them undefined.
    const a = featureAccess(ALL_ENT, { imagesEnabled: undefined, voiceInputEnabled: undefined, speechToSpeechEnabled: undefined });
    assert.equal(a.imageUpload, true);
    assert.equal(a.voiceInput, true);
    assert.equal(a.speechToSpeech, true);
  });

  test('no guardrails at all + entitled ⇒ live (defaults to on)', () => {
    const a = featureAccess(ALL_ENT, null);
    assert.equal(a.imageUpload, true);
    assert.equal(a.voiceInput, true);
    assert.equal(a.speechToSpeech, true);
  });

  test('each feature is independent', () => {
    const a = featureAccess(
      { entImageUpload: true, entVoiceInput: false, entSpeechToSpeech: true },
      { imagesEnabled: true, voiceInputEnabled: true, speechToSpeechEnabled: false }
    );
    assert.equal(a.imageUpload, true);   // entitled + on
    assert.equal(a.voiceInput, false);   // not entitled
    assert.equal(a.speechToSpeech, false); // entitled but switched off
  });
});
