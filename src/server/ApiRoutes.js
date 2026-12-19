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

/** Per-amplifier detail of a combiner group (so the UI can show both amplifiers), null for a single one. */
function memberDetails(runtime, service) {
  if (!service || !Array.isArray(service.members)) return null;
  return service.members.map((member) => {
    const snap = member.snapshot();
    const state = snap.state || {};
    return {
      id: member.id,
      name: runtime.names.get(member.id) || member.id,
      link: snap.link,
      mode: state.mode || null,
      bandMetres: state.bandMetres == null ? null : state.bandMetres,
      powerLevel: state.powerLevel || null,
      outputWatts: state.outputWatts == null ? null : state.outputWatts,
      tempC: state.temperatures && state.temperatures.upperC != null ? state.temperatures.upperC : null,
    };
  });
}

/** Snapshot for API clients and the UI: target snapshot, capabilities, the list of amplifiers and the
 *  members of a combiner group. */
function statePayload(runtime) {
  const router = runtime.router;
  const snap = router ? router.snapshot(SOURCE) : null;
  const autoOperate = runtime.autoOperate ? runtime.autoOperate.status : null;
  if (!snap) {
    return {
      amplifierId: null, link: 'disconnected', updatedAt: null, capabilities: null, state: null, amplifiers: [],
      members: null, autoOperate,
    };
  }
  const service = router.amplifiers.get(snap.amplifierId);
  const amplifiers = [...router.amplifiers.values()].map((s) => ({
    id: s.id, name: runtime.names.get(s.id) || s.id, link: s.snapshot().link,
  }));
  return {
    ...snap, capabilities: service ? service.capabilities : null, amplifiers, members: memberDetails(runtime, service),
    autoOperate,
  };
}

/**
 * POST body (JSON text) -> validated generic command -> route through the bridge -> outcome.
 *
 * Early reply (user decision 2026-12-19, the same idea as the PGXL endpoint's EarlyReplyGate): the SPE
 * needs a key sequence and a status read-back (a few hundred ms), so the caller must not wait for it.
 * If the outcome is not there within `runtime.earlyReplyMs` (150 ms default), the answer is
 * `{ phase: 'accepted', id }` and the real outcome follows as an SSE `command` event
 * `{ id, phase, reason }` on /api/v1/events. A fast outcome (simulator, already-in-that-state) is answered
 * directly with its final phase (and the event is still sent).
 *
 * `?amplifier=<id>` sends the command to one amplifier instead of the default target (e.g. the power
 * level of one amplifier of a combiner group: `?amplifier=spe1`).
 */
function commandHandler(runtime, body, json, query) {
  let command;
  try {
    command = JSON.parse(body);
  } catch {
    return json(400, { error: 'invalid_json' });
  }
  const router = runtime.router;
  if (!router) return json(200, { phase: 'failed', reason: 'no amplifier configured' });
  const target = query && typeof query.get === 'function' ? query.get('amplifier') : null;
  const seq = (runtime.commandSeq = (runtime.commandSeq || 0) + 1);
  const id = `c${seq}`;
  const earlyMs = Number.isFinite(runtime.earlyReplyMs) ? runtime.earlyReplyMs : 150;
  let replied = false;
  const deadline = setTimeout(() => {
    if (replied) return;
    replied = true;
    json(200, { phase: 'accepted', id });
  }, earlyMs);
  if (typeof deadline.unref === 'function') deadline.unref();
  const finish = (outcome) => {
    clearTimeout(deadline);
    if (!replied) {
      replied = true;
      json(200, { ...outcome, id });
    }
    runtime.hub.emit('command', { id, phase: outcome.phase, reason: outcome.reason });
  };
  const pending = target ? router.sendTo(target, command) : router.send(SOURCE, command);
  return pending.then(finish, (e) => {
    finish({ phase: 'failed', reason: e.message });
  });
}

/**
 * Server-sent events: one initial `state` event, then every state change of the bridge and a comment
 * line as heartbeat. The runtime hub survives a reconfiguration (config change, amplifier switch).
 */
function eventsHandler(runtime, { req, res }, heartbeatMs) {
  res.writeHead(200, {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-cache',
    connection: 'keep-alive',
  });
  const write = (text) => {
    if (!res.writableEnded) res.write(text);
  };
  const sendState = () => write(`event: state\ndata: ${JSON.stringify(statePayload(runtime))}\n\n`);
  const sendCommand = (data) => write(`event: command\ndata: ${JSON.stringify(data)}\n\n`);
  const heartbeat = setInterval(() => write(': ping\n\n'), heartbeatMs);
  if (typeof heartbeat.unref === 'function') heartbeat.unref();
  runtime.hub.on('state', sendState);
  runtime.hub.on('command', sendCommand);
  req.on('close', () => {
    clearInterval(heartbeat);
    runtime.hub.off('state', sendState);
    runtime.hub.off('command', sendCommand);
  });
  sendState();
}

/** Settings page: stored config, the serial ports of this computer and the PGXL endpoint state. */
async function configHandler(runtime, json) {
  return json(200, {
    editable: Boolean(runtime.editable),
    config: runtime.config,
    ports: await runtime.listPorts(),
    pgxl: runtime.pgxlInfo,
    pgxlError: runtime.pgxlError,
  });
}

/** Settings page: validate, save and apply a new config (amplifiers, combiner, PGXL endpoint). */
async function saveConfigHandler(runtime, body, json) {
  if (!runtime.editable) return json(409, { error: 'config_disabled' });
  let raw;
  try {
    raw = JSON.parse(body);
  } catch {
    return json(400, { error: 'invalid_json' });
  }
  try {
    const config = await runtime.applyConfig(raw);
    return json(200, { config, state: statePayload(runtime) });
  } catch (e) {
    if (e.issues) return json(400, { error: 'invalid_config', issues: e.issues });
    return json(500, { error: 'apply_failed', message: e.message });
  }
}

/** Global switch: the auto operate helper on or off (`{ enabled: true | false }`). */
function autoOperateHandler(runtime, body, json) {
  let raw;
  try {
    raw = JSON.parse(body);
  } catch {
    return json(400, { error: 'invalid_json' });
  }
  if (!raw || typeof raw.enabled !== 'boolean') return json(400, { error: 'enabled must be true or false' });
  const autoOperate = runtime.setAutoOperate ? runtime.setAutoOperate(raw.enabled) : null;
  if (!autoOperate) return json(409, { error: 'auto_operate_unavailable' });
  return json(200, { autoOperate });
}

/**
 * Routes of the HTTP API.
 * @param {{runtime: object, sseHeartbeatMs?: number}} options
 * @returns {{method: string, path: string, handler: Function}[]}
 */
function buildApiRoutes({ runtime, sseHeartbeatMs = SSE_HEARTBEAT_MS } = {}) {
  if (!runtime) throw new Error('runtime is required');
  return [
    { method: 'GET', path: '/api/v1/health', handler: ({ json }) => json(200, health()) },
    { method: 'GET', path: '/api/v1/state', handler: ({ json }) => json(200, statePayload(runtime)) },
    {
      method: 'POST',
      path: '/api/v1/commands',
      handler: ({ body, json, query }) => commandHandler(runtime, body, json, query),
    },
    { method: 'GET', path: '/api/v1/events', handler: (ctx) => eventsHandler(runtime, ctx, sseHeartbeatMs) },
    { method: 'GET', path: '/api/v1/config', handler: ({ json }) => configHandler(runtime, json) },
    { method: 'PUT', path: '/api/v1/config', handler: ({ body, json }) => saveConfigHandler(runtime, body, json) },
    { method: 'POST', path: '/api/v1/scan', handler: async ({ json }) => json(200, { found: await runtime.scan() }) },
    {
      method: 'PUT',
      path: '/api/v1/auto-operate',
      handler: ({ body, json }) => autoOperateHandler(runtime, body, json),
    },
  ];
}

module.exports = { API_VERSION, SOURCE, SSE_HEARTBEAT_MS, buildApiRoutes, health, statePayload };
