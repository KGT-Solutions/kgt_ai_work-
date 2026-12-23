const { logger: defaultLogger } = require('./logger');

// What the API does when it is asked to stop (SIGTERM from `docker stop`, a
// deploy, a scale-down; SIGINT from Ctrl-C).
//
// Node's default for both signals is to exit on the spot. That drops every
// request still in flight: a visitor's chat turn waiting on the LLM, a lead
// being written, a file mid-upload. Their sockets are cut and nginx answers
// 502, because it never retries a POST on another replica (doing so could
// create the same lead twice). With two replicas and a rolling deploy, every
// deploy was cutting some customers' chats off mid-answer.
//
// So, in order:
//   1. stop accepting new connections (nginx sends new requests to the other
//      replica; a new connection to this one is refused, which nginx DOES retry
//      elsewhere, since nothing was sent);
//   2. let requests already in flight finish, up to SHUTDOWN_GRACE_MS;
//   3. stop the background workers and close the browser, Redis and Postgres;
//   4. exit 0, or 1 if the grace period ran out and connections had to be cut.
//
// compose's stop_grace_period must be longer than SHUTDOWN_GRACE_MS, or Docker
// sends SIGKILL before step 4 and the clean-up never runs.
//
// A second signal while draining exits at once (Ctrl-C twice in development).

const DEFAULT_GRACE_MS = 30000;

function graceMs() {
  const n = Number(process.env.SHUTDOWN_GRACE_MS);
  return Number.isFinite(n) && n >= 0 ? n : DEFAULT_GRACE_MS;
}

/**
 * @param {object} opts
 * @param {import('http').Server} opts.server
 * @param {Array<{ name: string, run: () => any }>} [opts.cleanups] run in order after the server has closed
 * @param {number} [opts.graceMs]
 * @param {(code: number) => void} [opts.exit]
 * @param {object} [opts.logger]
 */
function createGracefulShutdown({ server, cleanups = [], graceMs: grace = graceMs(), exit = (code) => process.exit(code), logger = defaultLogger }) {
  let draining = null;

  // Keep-alive connections. server.close() stops NEW connections, but a client
  // holding a keep-alive connection could keep sending requests on it and hold
  // the drain open as long as it liked. So once draining, every response that
  // has not started yet (the ones in flight, and any that arrive on a kept
  // connection) is sent with `Connection: close` and its socket closes when it
  // is done. The server never closes a connection under a client that may be
  // sending on it at that moment, except the ones idle at the signal: that
  // one close is unavoidable, and nginx (no upstream keep-alive) never holds one.
  const inFlight = new Set();
  server.prependListener('request', (req, res) => {
    if (draining) { res.shouldKeepAlive = false; return; }
    inFlight.add(res);
    res.on('close', () => inFlight.delete(res));
  });

  function shutdown(signal = 'shutdown') {
    if (draining) {
      logger.warn(`[shutdown] ${signal} again while draining: exiting now`);
      exit(1);
      return draining;
    }
    logger.info(`[shutdown] ${signal}: refusing new connections, waiting up to ${Math.round(grace / 1000)}s for requests in flight`);

    draining = (async () => {
      for (const res of inFlight) if (!res.headersSent) res.shouldKeepAlive = false;
      const closed = new Promise((resolve) => server.close(() => resolve('drained')));
      server.closeIdleConnections?.();
      let timer;
      const timedOut = new Promise((resolve) => { timer = setTimeout(() => resolve('timeout'), grace); });
      const outcome = await Promise.race([closed, timedOut]);
      clearTimeout(timer);

      if (outcome === 'timeout') {
        logger.warn(`[shutdown] requests still running after ${Math.round(grace / 1000)}s: closing their connections`);
        server.closeAllConnections?.();
      } else {
        logger.info('[shutdown] all requests finished');
      }

      for (const step of cleanups) {
        try {
          await step.run();
        } catch (err) {
          logger.warn(`[shutdown] ${step.name}: ${err?.message || err}`);
        }
      }
      logger.info('[shutdown] done');
      exit(outcome === 'drained' ? 0 : 1);
    })();
    return draining;
  }

  return { shutdown, isDraining: () => Boolean(draining) };
}

module.exports = { createGracefulShutdown, graceMs, DEFAULT_GRACE_MS };
