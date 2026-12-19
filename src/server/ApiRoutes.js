'use strict';

const pkg = require('../../package.json');

/** Version of the HTTP API path (`/api/v1/...`). */
const API_VERSION = 1;
/** The HTTP API is the `http` command source of the bridge (direct operation next to the PGXL bridge). */
const SOURCE = 'http';
/** Comment line interval of the event stream (keeps proxies from closing it). */
const SSE_HEARTBEAT_MS = 15000;

/**
 * Health answer: the server is up. Used by the start scripts and the tests.
 * @returns {{status: string, name: string, version: string}}
 */
function health() {
  return { status: 'ok', name: 'paxx', version: pkg.version };
}

/** Snapshot for API clients and the UI: router snapshot of the target plus its capabilities. */
function statePayload(router) {
  const snap = router.snapshot(SOURCE);
  if (!snap) return { amplifierId: null, link: 'disconnected', updatedAt: null, capabilities: null, state: null };
  const service = router.amplifiers.get(snap.amplifierId);
  return { ...snap, capabilities: service ? service.capabilities : null };
}

/** POST body (JSON text) -> validated generic command -> route through the bridge -> outcome. */
function commandHandler(router, body, json) {
  let command;
  try {
    command = JSON.parse(body);
  } catch {
    return json(400, { error: 'invalid_json' });
  }
  return router.send(SOURCE, command).then((outcome) => json(200, outcome));
}

/**
 * Server-sent events: one initial `state` event, then every state change of the router and a comment
 * line as heartbeat. The connection ends when the client closes it (or the server closes the socket).
 */
function eventsHandler(router, { req, res }, heartbeatMs) {
  res.writeHead(200, {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-cache',
    connection: 'keep-alive',
  });
  const write = (text) => {
    if (!res.writableEnded) res.write(text);
  };
  const sendState = () => write(`event: state\ndata: ${JSON.stringify(statePayload(router))}\n\n`);
  const heartbeat = setInterval(() => write(': ping\n\n'), heartbeatMs);
  if (typeof heartbeat.unref === 'function') heartbeat.unref();
  const onState = () => sendState();
  router.on('state', onState);
  req.on('close', () => {
    clearInterval(heartbeat);
    router.off('state', onState);
  });
  sendState();
}

/**
 * Routes of the HTTP API. Without a router only the health route exists (unit tests, early start).
 * @param {{router?: object|null, sseHeartbeatMs?: number}} [options]
 * @returns {{method: string, path: string, handler: Function}[]}
 */
function buildApiRoutes({ router = null, sseHeartbeatMs = SSE_HEARTBEAT_MS } = {}) {
  const routes = [
    { method: 'GET', path: '/api/v1/health', handler: ({ json }) => json(200, health()) },
  ];
  if (!router) return routes;
  routes.push(
    { method: 'GET', path: '/api/v1/state', handler: ({ json }) => json(200, statePayload(router)) },
    { method: 'POST', path: '/api/v1/commands', handler: ({ body, json }) => commandHandler(router, body, json) },
    { method: 'GET', path: '/api/v1/events', handler: (ctx) => eventsHandler(router, ctx, sseHeartbeatMs) },
  );
  return routes;
}

module.exports = { API_VERSION, SOURCE, SSE_HEARTBEAT_MS, buildApiRoutes, health, statePayload };
