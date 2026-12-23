const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const net = require('net');
const { createRedisDriver } = require('../../src/lib/sharedStore/redisDriver');

// The Redis driver through an outage and back, against a real Redis behind a
// TCP proxy this test can cut: while Redis is unreachable every call must
// return its degraded fallback FAST (a chat turn makes several of them; each
// one waiting for a reconnect used to add seconds to every reply), and once
// Redis is reachable again the driver must recover on its own.
//
// Needs a Redis: REDIS_URL (the Docker test stack sets it). Skipped otherwise.

const REDIS_URL = process.env.REDIS_URL || '';

function proxyTo(target) {
  const sockets = new Set();
  let cut = false;
  const server = net.createServer((client) => {
    if (cut) { client.destroy(); return; }
    const upstream = net.connect(target.port, target.host);
    for (const s of [client, upstream]) { sockets.add(s); s.on('close', () => sockets.delete(s)); s.on('error', () => {}); }
    client.pipe(upstream).pipe(client);
  });
  return {
    listen: () => new Promise((r) => server.listen(0, '127.0.0.1', () => r(server.address().port))),
    cut() { cut = true; for (const s of sockets) s.destroy(); },
    restore() { cut = false; },
    close: () => new Promise((r) => { for (const s of sockets) s.destroy(); server.close(r); })
  };
}

describe('redis driver: outage and recovery', { skip: REDIS_URL ? false : 'REDIS_URL is not set' }, () => {
  let proxy, driver;
  const saved = process.env.REDIS_URL;

  before(async () => {
    const u = new URL(REDIS_URL);
    proxy = proxyTo({ host: u.hostname, port: Number(u.port || 6379) });
    const port = await proxy.listen();
    process.env.REDIS_URL = `redis://127.0.0.1:${port}`;
    driver = createRedisDriver();
  });

  after(async () => {
    await driver?.close();
    await proxy?.close();
    process.env.REDIS_URL = saved;
  });

  const timed = async (fn) => { const t = Date.now(); const value = await fn(); return { value, ms: Date.now() - t }; };
  const key = `outage-test:${process.pid}:${Date.now()}`;

  test('connected: values round-trip', async () => {
    await driver.set(`${key}:v`, { ok: 1 }, 60000);
    assert.deepEqual(await driver.get(`${key}:v`), { ok: 1 });
    assert.equal(await driver.incrWindow(`${key}:w`, 60000), 1);
  });

  test('cut: every call returns its fallback quickly, not after a reconnect wait', async () => {
    proxy.cut();
    await new Promise((r) => setTimeout(r, 200)); // the client notices the dropped socket
    const results = [];
    for (let i = 0; i < 8; i++) {
      results.push(await timed(() => driver.incrWindow(`${key}:w`, 60000)));
      results.push(await timed(() => driver.number(`${key}:n`)));
      results.push(await timed(() => driver.claimOnce(`${key}:c${i}`, 60000)));
      results.push(await timed(() => driver.get(`${key}:v`)));
    }
    const total = results.reduce((s, r) => s + r.ms, 0);
    const slowest = Math.max(...results.map((r) => r.ms));
    assert.ok(slowest <= 1300, `no single call waits past the deadline (slowest ${slowest}ms)`);
    assert.ok(total < 3000, `32 calls during the outage took ${total}ms in all`);
    // The documented fallbacks: limits fail open, generations are NaN (caches distrusted),
    // job locks fail closed, values are absent.
    assert.equal(results[0].value, 0);
    assert.ok(Number.isNaN(results[1].value));
    assert.equal(results[2].value, false);
    assert.equal(results[3].value, null);
  });

  test('restored: the driver reconnects on its own and works again', async () => {
    proxy.restore();
    let back = false;
    for (let i = 0; i < 60 && !back; i++) {
      await new Promise((r) => setTimeout(r, 100));
      back = (await driver.get(`${key}:v`))?.ok === 1;
    }
    assert.ok(back, 'reads work again after Redis returns');
    assert.equal(await driver.claimOnce(`${key}:after`, 60000), true, 'job locks can be taken again');
    await driver.del(`${key}:v`);
  });
});
