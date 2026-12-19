'use strict';

const { EventEmitter } = require('node:events');
const { OUTCOME, result } = require('../../core/model/outcomes');
const { MODE, LINK, emptyState, copyState } = require('../../core/model/state');
const { TYPES } = require('../../core/model/commands');
const { encodeKey, AmpFrameDecoder } = require('./frames');
const { KEYS, KEY_NAMES } = require('./keys');
const { parseStatus, toGenericState } = require('./status');
const { DEFAULT_TIMERS } = require('../../core/timers');

const POWER_ORDER = Object.freeze(['LOW', 'MID', 'HIGH']);
const POLL_INTERVAL_MS = 500; // about twice per second (third-party observation)
const ECHO_TIMEOUT_MS = 1000;
const STATUS_TIMEOUT_MS = 1000;
const POWER_ON_TIMEOUT_MS = 15000;
/** Standard SPE power-on sequence on the control lines: DTR lead-in, then the 1 s RTS pulse (AetherSDR §4). */
const POWER_ON_DTR_LEAD_MS = 100;
const POWER_ON_RTS_PULSE_MS = 1000;
const FAIL_LIMIT = 3; // unanswered status requests in a row before the link counts as disconnected
const RECONNECT_MS = 2000; // delay before a reopened transport after the link dropped (USB hiccup)
const STATUS_TRIES = 2; // status requests tried before a command gives up
const MISS_RETRY_MS = 150; // quick second poll after an unanswered status request

/** Panel / menu keys of the protocol (keys.js) by the neutral names of core/model/commands.js. */
const PANEL_KEY_CODES = Object.freeze({
  display: KEYS.DISPLAY, cat: KEYS.CAT, left: KEYS.LEFT, right: KEYS.RIGHT, set: KEYS.SET,
});
/** Manual tuner keys (L = coil, C = capacitor) by part and direction. */
const TUNER_KEY_CODES = Object.freeze({
  l: Object.freeze({ up: KEYS.TUNE_L_UP, down: KEYS.TUNE_L_DOWN }),
  c: Object.freeze({ up: KEYS.TUNE_C_UP, down: KEYS.TUNE_C_DOWN }),
});

/** What the two models can do, from the Application Programmer's Guide p. 7-9. */
const BASE_CAPABILITIES = Object.freeze({
  '2K-FA': Object.freeze({
    operate: true, bands: Object.freeze([160, 80, 60, 40, 30, 20, 17, 15, 12, 10, 6]), antennas: 6, inputs: 2,
    powerLevels: POWER_ORDER, tune: true, powerOff: true, backlight: true,
    manualTune: true, panelKeys: Object.freeze(['display', 'cat', 'left', 'right', 'set']),
  }),
  '1.3K-FA': Object.freeze({
    operate: true, bands: Object.freeze([160, 80, 60, 40, 30, 20, 17, 15, 12, 10, 6, 4]), antennas: 4, inputs: 2,
    powerLevels: POWER_ORDER, tune: true, powerOff: true, backlight: true,
    manualTune: true, panelKeys: Object.freeze(['display', 'cat', 'left', 'right', 'set']),
  }),
});

/**
 * @param {string} model  '2K-FA' | '1.3K-FA'
 * @param {{remoteOn?: boolean}} [options]  powerOn is only offered when the amplifier has a remote-on line
 * @returns {object} capabilities for core/model/capabilities
 */
function capabilitiesFor(model, { remoteOn = false } = {}) {
  const base = BASE_CAPABILITIES[model];
  if (!base) throw new Error(`unknown SPE Expert model: ${model}`);
  return Object.freeze({ ...base, powerOn: Boolean(remoteOn) });
}

/**
 * Driver for the SPE Expert 1.3K-FA / 2K-FA behind a byte transport.
 *
 * Transport port (injected; SpeSimulator is the reference implementation for tests):
 *   { open?() -> Promise|void, close?() -> Promise|void, write(buffer) -> Promise|void,
 *     on('data', chunk), on('close'), on('error'),
 *     setLine?(line: 'dtr'|'rts', level: boolean) -> Promise|void }   // power.on: the standard remote-on pulse
 *
 * All keys of the protocol are relative or toggles and the ACK only echoes the key; the proof is the
 * 67-byte status (key 0x90). Every absolute command therefore becomes a short key sequence with a status
 * read-back (~/knowledge/proto/spe-expert.md). A lost echo or a missing status answers OUTCOME.UNKNOWN -
 * never a silent retry. Operations and the poll run through one queue, so frames never interleave.
 *
 * Events: 'state' (generic state object), 'link' (LINK.CONNECTED | LINK.DISCONNECTED).
 */
class SpeExpertDriver extends EventEmitter {
  /**
   * @param {{transport: object, model?: string, remoteOn?: boolean,
   *          pollIntervalMs?: number, echoTimeoutMs?: number, statusTimeoutMs?: number, powerOnTimeoutMs?: number,
   *          powerOnLeadMs?: number, powerOnPulseMs?: number,
   *          reconnectMs?: number, timers?: object, log?: Function}} options
   *   remoteOn: the amplifier has a remote-on line (DTR/RTS): the ON key and the wake-up of OPERATE work
   */
  constructor({
    transport, model = '2K-FA', remoteOn = false, pollIntervalMs = POLL_INTERVAL_MS,
    echoTimeoutMs = ECHO_TIMEOUT_MS, statusTimeoutMs = STATUS_TIMEOUT_MS, powerOnTimeoutMs = POWER_ON_TIMEOUT_MS,
    powerOnLeadMs = POWER_ON_DTR_LEAD_MS, powerOnPulseMs = POWER_ON_RTS_PULSE_MS,
    reconnectMs = RECONNECT_MS, missRetryMs = MISS_RETRY_MS, timers = DEFAULT_TIMERS, log = () => {},
  } = {}) {
    super();
    if (!transport) throw new Error('transport is required');
    this.transport = transport;
    this.model = model;
    this.remoteOn = Boolean(remoteOn);
    this.capabilities = capabilitiesFor(model, { remoteOn: this.remoteOn });
    this.pollIntervalMs = pollIntervalMs;
    this.powerOnLeadMs = powerOnLeadMs;
    this.powerOnPulseMs = powerOnPulseMs;
    this.echoTimeoutMs = echoTimeoutMs;
    this.statusTimeoutMs = statusTimeoutMs;
    this.powerOnTimeoutMs = powerOnTimeoutMs;
    this.reconnectMs = reconnectMs;
    this.missRetryMs = missRetryMs;
    this.timers = timers;
    this.log = log;
    this.decoder = new AmpFrameDecoder();
    this.state = emptyState();
    this.link = LINK.DISCONNECTED;
    this.lastStatus = null;
    this.chain = Promise.resolve();
    this.ackWaiter = null;
    this.statusWaiter = null;
    this.statusFailures = 0;
    this.pollTimer = null;
    this.pollPending = false;
    this.missTimer = null;
    this.reconnectTimer = null;
    this.stopping = false;
    this.started = false;
    this.onData = (chunk) => this.handleData(chunk);
    this.onClose = () => this.handleClose();
    this.onError = (e) => this.log(`transport error: ${e && e.message ? e.message : e}`);
  }
  /** Opens the transport and starts the status poll (about twice per second). A failed open keeps the
   * driver startable (start() can be called again for a retry). */
  async start() {
    if (this.started) return;
    if (typeof this.transport.open === 'function') await this.transport.open();
    this.started = true;
    this.stopping = false;
    this.transport.on('data', this.onData);
    this.transport.on('close', this.onClose);
    this.transport.on('error', this.onError);
    this.startPolling();
    this.poll();
  }

  /** Starts the status poll timer (about twice per second). */
  startPolling() {
    if (this.pollTimer) this.timers.clearInterval(this.pollTimer);
    this.pollTimer = this.timers.setInterval(() => this.poll(), this.pollIntervalMs);
    if (this.pollTimer && typeof this.pollTimer.unref === 'function') this.pollTimer.unref();
  }

  /** Stops the poll, detaches from the transport and closes it. */
  async stop() {
    this.started = false;
    this.stopping = true;
    if (this.pollTimer) this.timers.clearInterval(this.pollTimer);
    this.pollTimer = null;
    if (this.missTimer) this.timers.clearTimeout(this.missTimer);
    this.missTimer = null;
    if (this.reconnectTimer) this.timers.clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    this.pollPending = false;
    if (typeof this.transport.off === 'function') {
      this.transport.off('data', this.onData);
      this.transport.off('close', this.onClose);
      this.transport.off('error', this.onError);
    }
    if (typeof this.transport.close === 'function') await this.transport.close();
    this.setLink(LINK.DISCONNECTED);
  }

  // --- transport / protocol internals -------------------------------------------------------------

  enqueue(task) {
    const run = this.chain.then(task);
    this.chain = run.catch(() => {});
    return run;
  }

  poll() {
    if (!this.started || this.pollPending) return;
    this.pollPending = true;
    this.enqueue(() => this.syncState()).then((ok) => {
      this.pollPending = false;
      // a single lost status answer is normal on a real link: try again at once instead of waiting
      // for the next poll tick, so the panel does not stutter
      if (!ok && this.started && !this.stopping && !this.missTimer && this.statusFailures < FAIL_LIMIT) {
        this.missTimer = this.timers.setTimeout(() => {
          this.missTimer = null;
          this.poll();
        }, this.missRetryMs);
        if (this.missTimer && typeof this.missTimer.unref === 'function') this.missTimer.unref();
      }
    });
  }

  /**
   * One status round-trip; updates the state and the link. Never throws: false means no answer
   * within statusTimeoutMs. FAIL_LIMIT misses in a row mark the link as disconnected.
   */
  async syncState() {
    try {
      await this.readStatus();
      this.statusFailures = 0;
      this.setLink(LINK.CONNECTED);
      return true;
    } catch (e) {
      this.statusFailures += 1;
      // single lost answers are retried silently; only the FAIL_LIMIT miss (link down) is logged
      if (this.statusFailures === FAIL_LIMIT) this.log(`status not answered: ${e.message}`);
      if (this.statusFailures >= FAIL_LIMIT) this.setLink(LINK.DISCONNECTED);
      return false;
    }
  }

  /**
   * Status request with retries: the link can drop a single answer (seen on a real 2K-FA: about one in
   * ten status requests stays unanswered, or loses its first bytes on the way). Commands use this
   * before and after a key, so one lost answer does not turn a press into UNKNOWN.
   */
  async ensureStatus(attempts = STATUS_TRIES) {
    for (let i = 0; i < attempts; i += 1) {
      if (await this.syncState()) return true;
    }
    return false;
  }

  setLink(link) {
    if (this.link === link) return;
    this.link = link;
    this.emit('link', link);
  }

  /** Transport closed (USB unplugged, helper died): drop the poll and try to reopen it. */
  handleClose() {
    this.log('transport closed');
    this.setLink(LINK.DISCONNECTED);
    if (this.started && !this.stopping) this.scheduleReconnect();
  }

  /** Tries to open the transport again (reconnectMs apart) after a lost link. */
  scheduleReconnect() {
    if (this.reconnectTimer) return;
    if (this.pollTimer) this.timers.clearInterval(this.pollTimer);
    this.pollTimer = null;
    if (this.missTimer) this.timers.clearTimeout(this.missTimer);
    this.missTimer = null;
    this.reconnectTimer = this.timers.setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.started) return;
      Promise.resolve()
        .then(() => (typeof this.transport.open === 'function' ? this.transport.open() : null))
        .then(() => {
          if (!this.started) return;
          this.log('transport reopened');
          this.startPolling();
          this.poll();
        })
        .catch((e) => {
          this.log(`transport reopen failed: ${e.message}`);
          this.scheduleReconnect();
        });
    }, this.reconnectMs);
    if (this.reconnectTimer && typeof this.reconnectTimer.unref === 'function') this.reconnectTimer.unref();
  }

  handleData(chunk) {
    for (const frame of this.decoder.push(chunk)) this.handleFrame(frame);
  }

  handleFrame(frame) {
    if (frame.type === 'ack') this.onAck(frame.key);
    else if (frame.type === 'status') this.onStatusPayload(frame.payload);
    // 'display' frames (undocumented LCD/RCU) are skipped in this phase
  }

  onAck(key) {
    const waiter = this.ackWaiter;
    if (waiter && waiter.key === key) waiter.resolve(key);
    else this.log(`unexpected echo ${KEY_NAMES[key] || key}`);
  }

  onStatusPayload(payload) {
    let status;
    try {
      status = parseStatus(payload);
    } catch (e) {
      this.log(`invalid status frame: ${e.message}`);
      return;
    }
    this.lastStatus = status;
    this.state = copyState({ ...emptyState(), ...toGenericState(status) });
    this.emit('state', this.state);
    const waiter = this.statusWaiter;
    if (waiter) waiter.resolve(status);
  }

  /** Sends the STATUS key and resolves with the next status frame. */
  readStatus() {
    return new Promise((resolve, reject) => {
      const timer = this.timers.setTimeout(() => {
        this.statusWaiter = null;
        reject(new Error('status timeout'));
      }, this.statusTimeoutMs);
      this.statusWaiter = {
        resolve: (status) => {
          this.timers.clearTimeout(timer);
          this.statusWaiter = null;
          resolve(status);
        },
      };
      this.write(encodeKey(KEYS.STATUS));
    });
  }

  /** Sends one key and resolves when its echo (ACK) arrives. */
  press(key) {
    return new Promise((resolve, reject) => {
      const timer = this.timers.setTimeout(() => {
        this.ackWaiter = null;
        reject(new Error(`no echo for ${KEY_NAMES[key] || key}`));
      }, this.echoTimeoutMs);
      this.ackWaiter = {
        key,
        resolve: (echoed) => {
          this.timers.clearTimeout(timer);
          this.ackWaiter = null;
          resolve(echoed);
        },
      };
      this.write(encodeKey(key));
    });
  }

  write(buffer) {
    const out = this.transport.write(buffer);
    if (out && typeof out.catch === 'function') out.catch((e) => this.log(`write failed: ${e.message}`));
  }

  sleep(ms) {
    return new Promise((resolve) => {
      this.timers.setTimeout(resolve, ms);
    });
  }
  // --- generic commands ---------------------------------------------------------------------------

  /**
   * Runs one validated generic command (see core/model/commands.js) as a key sequence with read-back.
   * @param {{type: string}} command
   * @returns {Promise<{phase: string, reason?: string}>}
   */
  execute(command) {
    return this.enqueue(() => this.run(command));
  }

  async run(command) {
    switch (command.type) {
      case TYPES.OPERATE_SET:
        return this.setOperate(command.operate);
      case TYPES.BAND_SET:
        return this.setBand(command.metres);
      case TYPES.BAND_STEP:
        return this.stepBand(command.direction);
      case TYPES.ANTENNA_SET:
        return this.cycleTo('antenna', KEYS.ANTENNA, command.antenna, this.antennaOrder());
      case TYPES.ANTENNA_NEXT:
        return this.cycleNext('antenna', KEYS.ANTENNA, this.antennaOrder());
      case TYPES.INPUT_SET:
        return this.cycleTo('input', KEYS.INPUT, command.input, this.inputOrder());
      case TYPES.INPUT_NEXT:
        return this.cycleNext('input', KEYS.INPUT, this.inputOrder());
      case TYPES.POWERLEVEL_SET:
        return this.cycleTo('powerLevel', KEYS.POWER_LEVEL, command.level, POWER_ORDER);
      case TYPES.POWERLEVEL_NEXT:
        return this.cycleNext('powerLevel', KEYS.POWER_LEVEL, POWER_ORDER);
      case TYPES.TUNE_START:
        return this.startTune();
      case TYPES.TUNER_STEP:
        return this.pressEcho(
          TUNER_KEY_CODES[command.part][command.direction],
          `manual tuner ${command.part.toUpperCase()} ${command.direction} key echoed; the tuning values are on the amplifier display`,
        );
      case TYPES.KEY_PRESS:
        return this.pressEcho(PANEL_KEY_CODES[command.key], `${command.key.toUpperCase()} key echoed; its effect is on the amplifier display`);
      case TYPES.BACKLIGHT_SET:
        return this.setBacklight(command.on);
      case TYPES.POWER_OFF:
        return this.powerOff();
      case TYPES.POWER_ON:
        return this.powerOn();
      default:
        return result(OUTCOME.NOT_SUPPORTED, { reason: `SPE driver does not know ${command.type}` });
    }
  }

  antennaOrder() {
    return Array.from({ length: this.capabilities.antennas }, (_, i) => i + 1);
  }

  inputOrder() {
    return Array.from({ length: this.capabilities.inputs }, (_, i) => i + 1);
  }

  /**
   * Presses a key (waits for the echo) and requests a fresh status. When `verify(state)` does not hold
   * after that read, one more status is requested: a frame that was already on its way can still show
   * the state before the key.
   */
  async pressAndRead(key, { verify = null } = {}) {
    try {
      await this.press(key);
    } catch (e) {
      return { ok: false, reason: e.message };
    }
    if (!(await this.ensureStatus())) return { ok: false, reason: 'no status after key' };
    if (verify && !verify(this.state)) {
      if (!(await this.syncState())) return { ok: false, reason: 'no status after key' };
    }
    return { ok: true };
  }

  async setOperate(operate) {
    const want = operate ? MODE.OPERATE : MODE.STANDBY;
    if (!(await this.ensureStatus())) {
      // the amplifier is silent (switched off or not ready): the remote-on pulse wakes it first, then
      // the OPERATE key does the rest - pressing OPERATE on an off amplifier switches it on and operating
      if (!this.remoteOn) return result(OUTCOME.UNKNOWN, { reason: 'no status from amplifier' });
      const woke = await this.powerOn();
      if (woke.phase !== OUTCOME.CONFIRMED) {
        return result(OUTCOME.UNKNOWN, {
          reason: `amplifier off, wake-up failed: ${woke.reason || woke.phase}`,
        });
      }
    }
    if (this.state.mode === want) return result(OUTCOME.CONFIRMED);
    const step = await this.pressAndRead(KEYS.OPERATE, { verify: (s) => s.mode === want });
    if (!step.ok) return result(OUTCOME.UNKNOWN, { reason: step.reason });
    if (this.state.mode === want) return result(OUTCOME.CONFIRMED);
    return result(OUTCOME.UNKNOWN, { reason: `mode is ${this.state.mode}, not ${want}` });
  }

  async stepBand(direction) {
    if (!(await this.ensureStatus())) return result(OUTCOME.UNKNOWN, { reason: 'no status from amplifier' });
    const before = this.state.bandMetres;
    const step = await this.pressAndRead(direction === 'up' ? KEYS.BAND_UP : KEYS.BAND_DOWN, {
      verify: (s) => s.bandMetres !== before,
    });
    if (!step.ok) return result(OUTCOME.UNKNOWN, { reason: step.reason });
    if (this.state.bandMetres !== before) return result(OUTCOME.CONFIRMED);
    return result(OUTCOME.UNKNOWN, { reason: 'band did not change' });
  }

  /** Absolute band: step key by key toward the target; the status after each press says where it is. */
  async setBand(metres) {
    const order = this.capabilities.bands;
    const target = order.indexOf(metres);
    if (target < 0) return result(OUTCOME.NOT_SUPPORTED, { reason: `band ${metres} m is not in the band list` });
    if (!(await this.ensureStatus())) return result(OUTCOME.UNKNOWN, { reason: 'no status from amplifier' });
    while (this.state.bandMetres !== metres) {
      const from = order.indexOf(this.state.bandMetres);
      if (from < 0) return result(OUTCOME.UNKNOWN, { reason: `band unknown: ${this.state.bandMetres} m` });
      const step = await this.stepBand(target > from ? 'up' : 'down');
      if (step.phase !== OUTCOME.CONFIRMED) return step;
    }
    return result(OUTCOME.CONFIRMED);
  }

  /** Absolute value on a cyclic key (antenna, input, power level): press and read back until it matches. */
  async cycleTo(field, key, target, order) {
    if (!order.includes(target)) return result(OUTCOME.NOT_SUPPORTED, { reason: `${field} ${target} is not available` });
    if (!(await this.ensureStatus())) return result(OUTCOME.UNKNOWN, { reason: 'no status from amplifier' });
    for (let presses = 0; this.state[field] !== target; presses += 1) {
      if (presses >= order.length) return result(OUTCOME.UNKNOWN, { reason: `${field} not reached: ${this.state[field]}` });
      if (!order.includes(this.state[field])) return result(OUTCOME.UNKNOWN, { reason: `${field} unknown: ${this.state[field]}` });
      const before = this.state[field];
      const step = await this.pressAndRead(key, { verify: (s) => s[field] !== before });
      if (!step.ok) return result(OUTCOME.UNKNOWN, { reason: step.reason });
    }
    return result(OUTCOME.CONFIRMED);
  }

  /** "Next" on a cyclic key: one press, the status read-back must show the next value. */
  async cycleNext(field, key, order) {
    if (!(await this.ensureStatus())) return result(OUTCOME.UNKNOWN, { reason: 'no status from amplifier' });
    const index = order.indexOf(this.state[field]);
    if (index < 0) return result(OUTCOME.UNKNOWN, { reason: `${field} unknown: ${this.state[field]}` });
    const target = order[(index + 1) % order.length];
    const step = await this.pressAndRead(key, { verify: (s) => s[field] === target });
    if (!step.ok) return result(OUTCOME.UNKNOWN, { reason: step.reason });
    if (this.state[field] === target) return result(OUTCOME.CONFIRMED);
    return result(OUTCOME.UNKNOWN, { reason: `${field} is ${this.state[field]}, not ${target}` });
  }

  /** TUNE needs STANDBY (third-party observation). The echo is all the status string can prove. */
  async startTune() {
    if (!(await this.ensureStatus())) return result(OUTCOME.UNKNOWN, { reason: 'no status from amplifier' });
    if (this.state.mode !== MODE.STANDBY) return result(OUTCOME.FAILED, { reason: 'TUNE needs the amplifier in STANDBY' });
    try {
      await this.press(KEYS.TUNE);
    } catch (e) {
      return result(OUTCOME.UNKNOWN, { reason: e.message });
    }
    return result(OUTCOME.ACCEPTED, { reason: 'TUNE key echoed; the tuning state is on the amplifier display' });
  }

  /**
   * Key whose result is not in the status string (backlight, switch off, manual tuner, menu keys): the
   * echo (ACK) is all the protocol can prove, so the answer is ACCEPTED - never CONFIRMED.
   */
  async pressEcho(key, reason) {
    try {
      await this.press(key);
    } catch (e) {
      return result(OUTCOME.UNKNOWN, { reason: e.message });
    }
    return result(OUTCOME.ACCEPTED, { reason });
  }

  async setBacklight(on) {
    return this.pressEcho(on ? KEYS.BACKLIGHT_ON : KEYS.BACKLIGHT_OFF, 'backlight key echoed; the status string has no field for it');
  }

  async powerOff() {
    return this.pressEcho(KEYS.POWER_OFF, 'SWITCH OFF key echoed; the amplifier stops answering');
  }

  /**
   * Switches a powered-off amplifier on: the protocol has no power-ON command, the Expert powers on
   * through a pulse on the serial control lines. The sequence is the field-proven SPE one (AetherSDR
   * spe-expert-amplifier-design.md §4, carried verbatim from a reference application and bench-checked
   * on a real 1.5K-FA: RTS carries the 1 s power pulse, DTR high is the harmless idle state):
   *   DTR on, 100 ms -> DTR off + RTS on, 1000 ms -> DTR on + RTS off
   * Confirmed when the amplifier answers a status request again.
   */
  async powerOn() {
    if (!this.remoteOn) return result(OUTCOME.NOT_SUPPORTED, { reason: 'no remote-on line configured' });
    if (typeof this.transport.setLine !== 'function') {
      return result(OUTCOME.FAILED, { reason: 'the transport cannot drive a control line' });
    }
    await this.transport.setLine('dtr', true);
    await this.sleep(this.powerOnLeadMs);
    await this.transport.setLine('dtr', false);
    await this.transport.setLine('rts', true);
    await this.sleep(this.powerOnPulseMs);
    await this.transport.setLine('dtr', true);
    await this.transport.setLine('rts', false);
    const attempts = Math.max(1, Math.ceil(this.powerOnTimeoutMs / (this.pollIntervalMs + this.statusTimeoutMs)));
    for (let i = 0; i < attempts; i += 1) {
      await this.sleep(this.pollIntervalMs);
      if (await this.syncState()) return result(OUTCOME.CONFIRMED);
    }
    return result(OUTCOME.UNKNOWN, { reason: 'no answer after the remote-on pulse' });
  }
}

module.exports = { SpeExpertDriver, capabilitiesFor, BASE_CAPABILITIES, POWER_ORDER };
