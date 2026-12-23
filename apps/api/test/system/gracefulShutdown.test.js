const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('child_process');
const path = require('path');

// The real server (src/server.js) as its own process, stopped the way Docker
// stops it: SIGTERM while a request is in flight. The request must still get
// its answer and the process must exit 0 on its own, well before Docker's
// stop_grace_period would SIGKILL it. Needs no database: the database is
// unreachable, so a login takes ~2s to fail (connect_timeout=2), which is the
// "slow request" the signal lands in the middle of.

const API_DIR = path.join(__dirname, '..', '..');
const DEAD_DB = 'postgresql://kgt:pw@127.0.0.1:1/kgt_unreachable_test?connect_timeout=2';

function startServer(port, extraEnv = {}) {
  const child = spawn(process.execPath, ['src/server.js'], {
    cwd: API_DIR,
    env: {
      PATH: process.env.PATH, PORT: String(port), DATABASE_URL: DEAD_DB, JWT_SECRET: 'shutdown-test-secret-xyz',
      NODE_ENV: 'test', GROQ_API_KEY: '', OPENAI_API_KEY: '', ANTHROPIC_API_KEY: '', SMTP_HOST: '', RESEND_API_KEY: '',
      LLM_PRIMARY: 'openai', RETENTION_SWEEP_ENABLED: 'false', ...extraEnv
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let output = '';
  child.stdout.on('data', (d) => { output += d; });
  child.stderr.on('data', (d) => { output += d; });
  const exited = new Promise((resolve) => child.on('exit', (code, signal) => resolve({ code, signal })));
  return { child, exited, output: () => output };
}

async function waitUp(base, srv) {
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(`${base}/health`)).ok) return; } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`server did not start:\n${srv.output()}`);
}

describe('system: graceful shutdown', () => {
  test('SIGTERM mid-request: the request is answered, then the process exits 0', async () => {
    const port = 40000 + Math.floor(Math.random() * 20000);
    const base = `http://127.0.0.1:${port}`;
    const srv = startServer(port);
    try {
      await waitUp(base, srv);
      const started = Date.now();
      const inFlight = fetch(`${base}/api/v1/client/login`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'a@b.test', password: 'whatever-123' })
      }).then(async (r) => ({ status: r.status, body: await r.json() }), (err) => ({ error: err.cause?.code || err.message }));
      await new Promise((r) => setTimeout(r, 300));
      srv.child.kill('SIGTERM');

      const answer = await inFlight;
      assert.equal(answer.status, 500, `the in-flight request got its (database-down) answer, not a cut socket: ${JSON.stringify(answer)}`);
      assert.equal(answer.body.error, 'Internal server error');

      const { code, signal } = await srv.exited;
      assert.equal(signal, null, 'exited on its own, not killed by the signal');
      assert.equal(code, 0, `clean exit\n${srv.output()}`);
      assert.ok(Date.now() - started < 15000);
      assert.match(srv.output(), /\[shutdown\] SIGTERM/);
      assert.match(srv.output(), /\[shutdown\] done/);
    } finally {
      srv.child.kill('SIGKILL');
    }
  });

  test('an idle server stops at once on SIGTERM', async () => {
    const port = 40000 + Math.floor(Math.random() * 20000);
    const base = `http://127.0.0.1:${port}`;
    const srv = startServer(port);
    try {
      await waitUp(base, srv);
      const started = Date.now();
      srv.child.kill('SIGTERM');
      const { code } = await srv.exited;
      assert.equal(code, 0);
      assert.ok(Date.now() - started < 5000, `stopped in ${Date.now() - started}ms`);
    } finally {
      srv.child.kill('SIGKILL');
    }
  });
});
