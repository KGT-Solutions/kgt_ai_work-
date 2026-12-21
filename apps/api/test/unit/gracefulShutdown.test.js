const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const { createGracefulShutdown } = require('../../src/lib/gracefulShutdown');

// lib/gracefulShutdown.js against a real HTTP server: a request in flight when
// the signal arrives still gets its answer, new connections are refused, the
// clean-up steps run in order after the last request, and the exit code says
// whether anything had to be cut off.

const quiet = { info() {}, warn() {}, error() {} };

function listen(handler) {
  const server = http.createServer(handler);
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

function get(port, path = '/') {
  return new Promise((resolve, reject) => {
    const req = http.get({ host: '127.0.0.1', port, path, agent: false }, (res) => {
      let body = '';
      res.on('data', (d) => { body += d; });
      res.on('end', () => resolve({ status: res.statusCode, body }));
    });
    req.on('error', reject);
  });
}

describe('graceful shutdown', () => {
  test('a request in flight finishes; new connections are refused; clean-up runs after; exit 0', async () => {
    const order = [];
    const server = await listen((req, res) => {
      setTimeout(() => { order.push('response'); res.end('answered'); }, 300);
    });
    const { port } = server.address();
    let exitCode = null;
    const { shutdown, isDraining } = createGracefulShutdown({
      server,
      graceMs: 5000,
      logger: quiet,
      exit: (code) => { exitCode = code; },
      cleanups: [
        { name: 'first', run: () => { order.push('first'); } },
        { name: 'broken', run: () => { throw new Error('boom'); } },
        { name: 'last', run: async () => { order.push('last'); } }
      ]
    });

    const inFlight = get(port);
    await new Promise((r) => setTimeout(r, 50)); // the request has reached the handler
    assert.equal(isDraining(), false);
    const done = shutdown('SIGTERM');
    assert.equal(isDraining(), true);

    await assert.rejects(get(port), /ECONNREFUSED|ECONNRESET/, 'a new connection is refused while draining');
    assert.deepEqual(await inFlight, { status: 200, body: 'answered' });
    await done;
    assert.deepEqual(order, ['response', 'first', 'last'], 'clean-up runs after the last response; a failing step does not stop the rest');
    assert.equal(exitCode, 0);
  });

  test('a request that outlives the grace period is cut off, and the exit code is 1', async () => {
    const server = await listen(() => { /* never answers */ });
    const { port } = server.address();
    let exitCode = null;
    let cleaned = false;
    const { shutdown } = createGracefulShutdown({
      server, graceMs: 200, logger: quiet,
      exit: (code) => { exitCode = code; },
      cleanups: [{ name: 'db', run: () => { cleaned = true; } }]
    });
    const hung = get(port).then(() => 'answered', (err) => err.code);
    await new Promise((r) => setTimeout(r, 50));
    const started = Date.now();
    await shutdown('SIGTERM');
    assert.ok(Date.now() - started < 2000, 'does not wait past the grace period');
    assert.equal(await hung, 'ECONNRESET');
    assert.equal(cleaned, true, 'clean-up still runs');
    assert.equal(exitCode, 1);
  });

  test('idle keep-alive connections do not hold the shutdown open', async () => {
    const server = await listen((req, res) => res.end('ok'));
    const { port } = server.address();
    const agent = new http.Agent({ keepAlive: true });
    await new Promise((resolve, reject) => {
      http.get({ host: '127.0.0.1', port, agent }, (res) => { res.resume(); res.on('end', resolve); }).on('error', reject);
    });
    let exitCode = null;
    const { shutdown } = createGracefulShutdown({ server, graceMs: 5000, logger: quiet, exit: (code) => { exitCode = code; } });
    const started = Date.now();
    await shutdown('SIGTERM');
    agent.destroy();
    assert.ok(Date.now() - started < 1500, `drained in ${Date.now() - started}ms despite an idle keep-alive socket`);
    assert.equal(exitCode, 0);
  });

  test('a busy keep-alive client cannot hold the drain open by sending more requests', async () => {
    const server = await listen((req, res) => setTimeout(() => res.end('ok'), 30));
    const { port } = server.address();
    const agent = new http.Agent({ keepAlive: true, maxSockets: 1 });
    let running = true;
    let answered = 0;
    const loop = (async () => {
      while (running) {
        try {
          await new Promise((resolve, reject) => {
            http.get({ host: '127.0.0.1', port, agent }, (res) => { res.resume(); res.on('end', resolve); }).on('error', reject);
          });
          answered += 1;
        } catch { /* refused once draining: expected */ }
        await new Promise((r) => setTimeout(r, 10));
      }
    })();
    await new Promise((r) => setTimeout(r, 150));
    let exitCode = null;
    const { shutdown } = createGracefulShutdown({ server, graceMs: 5000, logger: quiet, exit: (code) => { exitCode = code; } });
    const started = Date.now();
    await shutdown('SIGTERM');
    const took = Date.now() - started;
    running = false;
    await loop;
    agent.destroy();
    assert.ok(answered > 0);
    assert.ok(took < 1000, `drained in ${took}ms while the client kept sending`);
    assert.equal(exitCode, 0);
  });

  test('a second signal while draining exits at once', async () => {
    const server = await listen(() => { /* never answers */ });
    const { port } = server.address();
    const codes = [];
    const { shutdown } = createGracefulShutdown({ server, graceMs: 300, logger: quiet, exit: (code) => codes.push(code) });
    const hung = get(port).catch(() => null);
    await new Promise((r) => setTimeout(r, 50));
    const first = shutdown('SIGINT');
    shutdown('SIGINT');
    assert.deepEqual(codes, [1], 'the second signal exits immediately');
    await first;
    await hung;
  });
});
