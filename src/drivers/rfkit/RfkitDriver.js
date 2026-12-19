'use strict';

const { EventEmitter } = require('node:events');
const { LINK, MODE, emptyState } = require('../../core/model/state');
const { OUTCOME, result } = require('../../core/model/outcomes');
const { TYPES } = require('../../core/model/commands');
const { DEFAULT_TIMERS } = require('../../core/timers');
const P = require('./RfkitProtocol');

const POLL_INTERVAL_MS = 250;
const REQUEST_TIMEOUT_MS = 4000;
const FAIL_LIMIT = 3; // transport failures in a row before the link counts as down (AetherSDR does the same)
const RECONNECT_MS = 2000;
const MODEL = 'RF2K-S';
const NO_POWER_WATTS = 1; // below this forward power the SWR reading is meter noise
const ROTATING_PATHS = Object.freeze(['/operate-mode', '/antennas', '/tuner', '/operational-interface']);
const PARSERS = Object.freeze({
  '/power': P.parsePower,
  '/data': P.parseData,
  '/operate-mode': P.parseOperateMode,
  '/antennas': P.parseAntennas,
  '/tuner': P.parseTuner,
  '/operational-interface': P.parseInterface,
});
const PARTS = Object.freeze({
  '/power': 'power',
  '/data': 'data',
  '/operate-mode': 'operate',
  '/antennas': 'antennas',
  '/tuner': 'tuner',
  '/operational-interface': 'iface',
});

/** Capabilities of the RF2K-S (RFKIT API 0.9.0). */
function capabilitiesFor({ allowTune = false } = {}) {
  return Object.freeze({
    operate: true,
    bands: [], // the amplifier follows the transceiver; the API has no band command
    antennas: P.MAX_INTERNAL_ANTENNA,
    inputs: 1, // one input, no input command
    powerLevels: [], // no LOW / MID / HIGH in the API
    tune: Boolean(allowTune), // PUT /tuner {"tuner_mode":"START"} exists only on a modified REST server
    manualTune: false,
    panelKeys: [],
    powerOff: false, // the API has no power command
    powerOn: false,
    backlight: false,
    errorReset: true, // POST /error/reset
  });
}

/**
 * Driver for the RF-KIT RF2K-S behind its REST API (vendor document RFKIT API 0.9.0, plain HTTP/1.1
 * JSON on port 8080, no login; see ~/knowledge/proto/rfkit.md and AetherSDR's RfkitProtocol/RfkitConnection
 * design note for the same reading of the API).
 *
 * Request port (injected; HttpRestClient in normal operation, RfkitSimulator in tests):
 *   request({method, path, body, timeoutMs}) -> Promise<{status, body}>
 *   Transport failures reject; an HTTP error status resolves with that status (the device answered).
 *
 * Connection model: HTTP has no connection to be up, so GET /info is the handshake (an RF-KIT-shaped
 * document is required) and three transport failures in a row mark the link down; the driver then
 * retries every `reconnectMs`. Requests run strictly one after another: commands queue at once, a poll
 * round is queued only when nothing else waits, so a slow amplifier lowers the poll rate instead of
 * building a backlog. Poll: /power and /data every tick plus one rotating control endpoint.
 *
 * Every control is read back - nothing is latched optimistically. PUT /tuner (tune start) exists only
 * on an amplifier whose restServer.py was modified by the community: `allowTune` (the amp setting
 * `modifiedServer`) is the operator's statement that theirs is one; nothing is probed.
 *
 * Events: 'state' (generic state object), 'link' (LINK.CONNECTED | LINK.DISCONNECTED).
 */
class RfkitDriver extends EventEmitter {
  /**
   * @param {{request: Function, host?: string, port?: number, allowTune?: boolean, pollIntervalMs?: number,
   *          requestTimeoutMs?: number, failLimit?: number, reconnectMs?: number, timers?: object,
   *          log?: Function}} options
   */
  constructor({
    request, host = 'localhost', port = P.DEFAULT_HTTP_PORT, allowTune = false,
    pollIntervalMs = POLL_INTERVAL_MS, requestTimeoutMs = REQUEST_TIMEOUT_MS, failLimit = FAIL_LIMIT,
    reconnectMs = RECONNECT_MS, timers = DEFAULT_TIMERS, log = () => {},
  } = {}) {
    super();
    if (typeof request !== 'function') throw new Error('request is required');
    this.request = request;
    this.host = host;
    this.port = port;
    this.allowTune = Boolean(allowTune);
    this.capabilities = capabilitiesFor({ allowTune: this.allowTune });
    this.pollIntervalMs = pollIntervalMs;
    this.requestTimeoutMs = requestTimeoutMs;
    this.failLimit = failLimit;
    this.reconnectMs = reconnectMs;
    this.timers = timers;
    this.log = log;
    this.parts = { info: null, power: null, data: null, operate: null, antennas: null, tuner: null, iface: null };
    this.link = LINK.DISCONNECTED;
    this.failures = 0;
    this.rotateIndex = 0;
    this.chain = Promise.resolve();
    this.pending = 0;
    this.started = false;
    this.pollTimer = null;
    this.reconnectTimer = null;
  }

  /** Starts the poll timer and the first connection attempt. A failed connect is retried internally. */
  async start() {
    if (this.started) return;
    this.started = true;
    this.startPolling();
    await this.enqueue(() => this.connect());
  }

  /** Stops polling and reconnecting. */
  async stop() {
    this.started = false;
    this.stopPolling();
    if (this.reconnectTimer) {
      this.timers.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    await this.chain.catch(() => {});
    if (this.link !== LINK.DISCONNECTED) {
      this.link = LINK.DISCONNECTED;
      this.emit('link', LINK.DISCONNECTED);
    }
    this.clearParts();
    this.emitState();
  }

  // --- queue / polling ----------------------------------------------------------------------------

  /** Runs tasks strictly one after another; `pending` tells whether anything is waiting. */
  enqueue(task) {
    this.pending += 1;
    const run = this.chain.then(task);
    this.chain = run.catch(() => {}).then(() => {
      this.pending -= 1;
    });
    return run;
  }

  startPolling() {
    if (this.pollTimer) this.timers.clearInterval(this.pollTimer);
    this.pollTimer = this.timers.setInterval(() => this.tick(), this.pollIntervalMs);
    if (this.pollTimer && typeof this.pollTimer.unref === 'function') this.pollTimer.unref();
  }

  stopPolling() {
    if (this.pollTimer) this.timers.clearInterval(this.pollTimer);
    this.pollTimer = null;
  }

  /** Poll timer callback: a poll round is only queued when nothing else waits (no growing backlog). */
  tick() {
    if (!this.started || this.link !== LINK.CONNECTED || this.pending > 0) return;
    this.enqueue(() => this.pollRound()).catch((e) => this.log(`rfkit: poll failed: ${e.message}`));
  }

  async pollRound() {
    if (!this.started || this.link !== LINK.CONNECTED) return;
    await this.pollOne('/power');
    if (this.link !== LINK.CONNECTED) return;
    await this.pollOne('/data');
    if (this.link !== LINK.CONNECTED) return;
    const path = ROTATING_PATHS[this.rotateIndex % ROTATING_PATHS.length];
    this.rotateIndex += 1;
    await this.pollOne(path);
    this.emitState();
  }

  /** Reads one endpoint into its part. Transport failures count towards the link, HTTP errors do not. */
  async pollOne(path) {
    const res = await this.readPath(path, PARSERS[path]);
    if (res.transportError) {
      this.noteTransportFailure();
      return false;
    }
    this.failures = 0;
    if (!res.ok) return false; // the device answered with an error status: keep the last reading
    this.parts[PARTS[path]] = res.value;
    return true;
  }

  /** GET + parse: { ok: true, value } | { ok: false, transportError } | { ok: false, httpStatus }. */
  async readPath(path, parser) {
    let res;
    try {
      res = await this.request({ method: 'GET', path, timeoutMs: this.requestTimeoutMs });
    } catch (e) {
      return { ok: false, transportError: e };
    }
    if (!(res && res.status >= 200 && res.status < 300)) return { ok: false, httpStatus: res ? res.status : null };
    const value = parser(res.body);
    if (value === null || value === undefined) return { ok: false, httpStatus: res.status };
    return { ok: true, value };
  }

  // --- connection ---------------------------------------------------------------------------------

  /** Handshake: GET /info must answer an RF-KIT document; then a full refresh. */
  async connect() {
    if (!this.started || this.link === LINK.CONNECTED) return;
    const res = await this.readPath('/info', P.parseInfo);
    if (!this.started) return;
    if (!res.ok) {
      if (res.transportError) this.log(`rfkit: connect failed: ${res.transportError.message}`);
      this.scheduleReconnect();
      return;
    }
    this.parts.info = res.value;
    this.failures = 0;
    this.link = LINK.CONNECTED;
    this.emit('link', LINK.CONNECTED);
    for (const path of ['/power', '/data', '/operate-mode', '/antennas', '/tuner', '/operational-interface']) {
      await this.pollOne(path);
      if (this.link !== LINK.CONNECTED) return;
    }
    this.emitState();
  }

  scheduleReconnect() {
    if (this.reconnectTimer || !this.started) return;
    this.reconnectTimer = this.timers.setTimeout(() => {
      this.reconnectTimer = null;
      this.enqueue(() => this.connect()).catch(() => {});
    }, this.reconnectMs);
    if (this.reconnectTimer && typeof this.reconnectTimer.unref === 'function') this.reconnectTimer.unref();
  }

  /** Counts a transport failure; at `failLimit` the link goes down and a reconnect is scheduled. */
  noteTransportFailure() {
    this.failures += 1;
    if (this.failures < this.failLimit) return;
    this.failures = 0;
    if (this.link === LINK.CONNECTED) {
      this.log(`rfkit: ${this.failLimit} failed requests in a row - link down`);
      this.link = LINK.DISCONNECTED;
      this.emit('link', LINK.DISCONNECTED);
      this.clearParts();
      this.emitState();
    }
    this.scheduleReconnect();
  }

  /** Drops every remembered reading: an unset field shows as unknown, never as an old value. */
  clearParts() {
    this.parts = { info: this.parts.info, power: null, data: null, operate: null, antennas: null, tuner: null, iface: null };
  }

  // --- state --------------------------------------------------------------------------------------

  /** Generic state from the last readings (see core/model/state.js). */
  buildState() {
    const state = emptyState();
    state.model = MODEL;
    const op = this.parts.operate;
    if (op) state.mode = op === 'OPERATE' ? MODE.OPERATE : MODE.STANDBY;
    const power = this.parts.power;
    if (power) {
      const forward = power.forward.value;
      state.outputWatts = Math.round(forward);
      state.transmitting = forward >= 1;
      state.swrAntenna = forward >= NO_POWER_WATTS ? Math.round(power.swr.value * 100) / 100 : null;
      state.temperatures.upperC = P.toCelsius(power.temperature);
      state.supplyVolts = power.voltage.value;
      state.supplyAmps = power.current.value;
    }
    const data = this.parts.data;
    if (data) {
      state.bandMetres = P.bandMetres(data.band);
      state.frequencyHz = P.toHz(data.frequency);
    }
    if (this.parts.tuner) state.atu = P.atuState(this.parts.tuner);
    const active = P.activeAntenna(this.parts.antennas);
    if (active) state.antenna = active.number;
    const faults = [];
    if (data && data.status) faults.push(data.status);
    if (this.parts.iface && this.parts.iface.error) faults.push(this.parts.iface.error);
    if (faults.length) {
      state.faultText = faults.join(' - ');
      state.alarms = ['amplifier-protection'];
    }
    return state;
  }

  emitState() {
    this.emit('state', this.buildState());
  }

  // --- commands -----------------------------------------------------------------------------------

  /**
   * One validated generic command. Only the four commands the API has: operate.set, antenna.set,
   * tune.start (modified server only) and error.reset. Every write is read back before it counts.
   * @param {object} command  output of parseCommand()
   * @returns {Promise<{phase: string, reason?: string}>}
   */
  execute(command) {
    switch (command.type) {
      case TYPES.OPERATE_SET:
        return this.enqueue(() => this.setOperate(command.operate));
      case TYPES.ANTENNA_SET:
        return this.enqueue(() => this.selectAntenna(command.antenna));
      case TYPES.TUNE_START:
        return this.enqueue(() => this.startTune());
      case TYPES.ERROR_RESET:
        return this.enqueue(() => this.resetError());
      default:
        return Promise.resolve(result(OUTCOME.NOT_SUPPORTED, { reason: `${MODEL} does not support ${command.type}` }));
    }
  }

  /** PUT / POST with a JSON body; a transport failure rejects (the caller counts it). */
  write(method, path, body = null) {
    return this.request({ method, path, body, timeoutMs: this.requestTimeoutMs });
  }

  /** Outcome of an HTTP error status: the amplifier's own {status, reason} words when there are any. */
  httpFailure(res, what) {
    const err = P.parseError(res.body);
    const raw = err && (err.reason || err.status) ? err.reason || err.status : `HTTP ${res.status}`;
    return result(OUTCOME.FAILED, { reason: `${what} refused: ${String(raw).replace(/[\r\n]+/g, ' ').trim()}` });
  }

  /** PUT /operate-mode, then read the mode back (never latched optimistically). */
  async setOperate(operate) {
    const expected = operate ? 'OPERATE' : 'STANDBY';
    let res;
    try {
      res = await this.write('PUT', '/operate-mode', P.buildOperateBody(operate));
    } catch (e) {
      this.noteTransportFailure();
      return result(OUTCOME.FAILED, { reason: e.message });
    }
    if (!(res.status >= 200 && res.status < 300)) return this.httpFailure(res, 'operate mode');
    this.failures = 0;
    const read = await this.readPath('/operate-mode', P.parseOperateMode);
    if (read.transportError) {
      this.noteTransportFailure();
      return result(OUTCOME.UNKNOWN, { reason: `operate mode read-back failed: ${read.transportError.message}` });
    }
    if (!read.ok) return result(OUTCOME.UNKNOWN, { reason: `operate mode read-back failed (HTTP ${read.httpStatus})` });
    this.parts.operate = read.value;
    this.emitState();
    if (read.value !== expected) return result(OUTCOME.UNKNOWN, { reason: `amplifier still reports ${read.value}` });
    return result(OUTCOME.CONFIRMED);
  }

  /** PUT /antennas/active, then read the antenna list back; 409 = the amplifier refuses right now. */
  async selectAntenna(number) {
    const body = P.buildAntennaBody(number);
    if (!body) return result(OUTCOME.FAILED, { reason: `antenna ${number} cannot exist (1..${P.MAX_INTERNAL_ANTENNA} internally)` });
    let res;
    try {
      res = await this.write('PUT', '/antennas/active', body);
    } catch (e) {
      this.noteTransportFailure();
      return result(OUTCOME.FAILED, { reason: e.message });
    }
    if (!(res.status >= 200 && res.status < 300)) return this.httpFailure(res, `antenna ${number}`);
    this.failures = 0;
    const read = await this.readPath('/antennas', P.parseAntennas);
    if (read.transportError) {
      this.noteTransportFailure();
      return result(OUTCOME.UNKNOWN, { reason: `antenna read-back failed: ${read.transportError.message}` });
    }
    if (!read.ok) return result(OUTCOME.UNKNOWN, { reason: `antenna read-back failed (HTTP ${read.httpStatus})` });
    this.parts.antennas = read.value;
    this.emitState();
    const active = P.activeAntenna(read.value);
    if (!active || active.number !== number) return result(OUTCOME.UNKNOWN, { reason: 'the active antenna did not change' });
    return result(OUTCOME.CONFIRMED);
  }

  /** PUT /tuner {"tuner_mode":"START"} - only with `allowTune` (modified REST server). */
  async startTune() {
    if (!this.allowTune) {
      return result(OUTCOME.NOT_SUPPORTED, { reason: 'tune needs an amplifier with the modified REST server (setting modifiedServer)' });
    }
    let res;
    try {
      res = await this.write('PUT', '/tuner', P.buildTunerStartBody());
    } catch (e) {
      this.noteTransportFailure();
      return result(OUTCOME.FAILED, { reason: e.message });
    }
    if (res.status === 404 || res.status === 405) {
      return result(OUTCOME.FAILED, { reason: 'tune refused: the amplifier REST server has no tune route (modified server required)' });
    }
    if (!(res.status >= 200 && res.status < 300)) return this.httpFailure(res, 'tune');
    this.failures = 0;
    // the amplifier's own /tuner read-back shows whether it tunes; the reply to START is not state
    return result(OUTCOME.ACCEPTED);
  }

  /** POST /error/reset, then read /data back: the fault text must be gone to count. */
  async resetError() {
    let res;
    try {
      res = await this.write('POST', '/error/reset', null);
    } catch (e) {
      this.noteTransportFailure();
      return result(OUTCOME.FAILED, { reason: e.message });
    }
    if (!(res.status >= 200 && res.status < 300)) return this.httpFailure(res, 'error reset');
    this.failures = 0;
    const read = await this.readPath('/data', P.parseData);
    if (read.transportError) {
      this.noteTransportFailure();
      return result(OUTCOME.UNKNOWN, { reason: `status read-back failed: ${read.transportError.message}` });
    }
    if (!read.ok) return result(OUTCOME.UNKNOWN, { reason: `status read-back failed (HTTP ${read.httpStatus})` });
    this.parts.data = read.value;
    await this.pollOne('/operational-interface'); // its error line is refreshed too (a stale one would stay on screen)
    this.emitState();
    if (read.value.status) return result(OUTCOME.UNKNOWN, { reason: `amplifier still reports: ${read.value.status}` });
    return result(OUTCOME.CONFIRMED);
  }
}

module.exports = {
  RfkitDriver, capabilitiesFor, POLL_INTERVAL_MS, REQUEST_TIMEOUT_MS, FAIL_LIMIT, RECONNECT_MS, MODEL, NO_POWER_WATTS,
};
