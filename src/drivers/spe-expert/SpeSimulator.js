'use strict';

const { EventEmitter } = require('node:events');
const { SYNC_AMP, TYPE_ACK, TYPE_STATUS, STATUS_PAYLOAD_BYTES, sumBytes, HostFrameDecoder } = require('./frames');
const { KEYS } = require('./keys');

const POWER_CYCLE = Object.freeze(['L', 'M', 'H']);

/**
 * 67-byte status payload from a simulated amplifier state (the counterpart of parseStatus).
 * Layout `,<19 fields>,` (comma-prefixed and suffixed, 67 bytes with the fixed widths of the guide).
 * @param {object} amp
 * @returns {Buffer}
 */
function formatStatusPayload(amp) {
  const fields = [
    amp.id,
    amp.mode,
    amp.tx,
    amp.bank,
    String(amp.input),
    String(amp.bandIndex).padStart(2, '0'),
    `${amp.antenna}${amp.atuChar}`,
    amp.rxAntenna,
    amp.level,
    String(Math.round(amp.watts)).padStart(4, '0'),
    amp.swrAtu.toFixed(2).padStart(5, ' '),
    amp.swrAntenna.toFixed(2).padStart(5, ' '),
    amp.volts.toFixed(1).padStart(4, ' '),
    amp.amps.toFixed(1).padStart(4, ' '),
    String(Math.round(amp.tempUpper)).padStart(3, '0'),
    String(Math.round(amp.tempLower)).padStart(3, '0'),
    String(Math.round(amp.tempCombiner)).padStart(3, '0'),
    amp.warning,
    amp.alarm,
  ];
  const payload = Buffer.from(`,${fields.join(',')},`, 'latin1');
  if (payload.length !== STATUS_PAYLOAD_BYTES) {
    throw new Error(`simulator status payload is ${payload.length} bytes, expected ${STATUS_PAYLOAD_BYTES}`);
  }
  return payload;
}

/**
 * In-memory stand-in for an SPE Expert amplifier (2K-FA by default) and a byte transport at once:
 * `open()`, `close()`, `write(buffer)` and 'data' events. It decodes host frames, echoes keys like the real
 * amplifier (AA AA AA 01 KEY KEY) and answers STATUS (0x90) with a 67-byte CSV frame.
 *
 * Test hooks: `ignoreKeys` (no echo, no effect), `stuckKeys` (echo, no effect), `remoteOn` (the standard
 * SPE power-on sequence on the control lines switches a powered-off simulator back on: it ends with RTS
 * falling while DTR is high). `POWER_OFF` (0x0A) echoes and then goes silent, like the amplifier after
 * switching off.
 */
class SpeSimulator extends EventEmitter {
  /**
   * @param {{id?: string, maxBandIndex?: number, antennas?: number, inputs?: number, mode?: string,
   *          bandIndex?: number, ignoreKeys?: number[], stuckKeys?: number[], latencyMs?: number,
   *          remoteOn?: boolean}} [options]
   *   latencyMs: artificial answer delay (0 = next event loop turn)
   */
  constructor(options = {}) {
    super();
    this.latencyMs = options.latencyMs ?? 0;
    this.id = options.id || '20K';
    this.maxBandIndex = options.maxBandIndex ?? (this.id === '13K' ? 11 : 10);
    this.antennas = options.antennas ?? (this.id === '13K' ? 4 : 6);
    this.inputs = options.inputs ?? 2;
    this.remoteOn = Boolean(options.remoteOn);
    this.amp = {
      id: this.id,
      mode: options.mode || 'S',
      tx: 'R',
      bank: this.id === '13K' ? 'A' : 'x',
      input: 1,
      bandIndex: options.bandIndex ?? 0,
      antenna: 1,
      atuChar: 'a',
      rxAntenna: '0r',
      level: 'L',
      watts: 0,
      swrAtu: 0,
      swrAntenna: 0,
      volts: 0,
      amps: 0,
      tempUpper: 33,
      tempLower: 0,
      tempCombiner: 0,
      warning: 'N',
      alarm: 'N',
    };
    this.poweredOff = false;
    this.ignoreKeys = new Set(options.ignoreKeys || []);
    this.stuckKeys = new Set(options.stuckKeys || []);
    this.keysReceived = [];
    this.lines = {};
    this.hostDecoder = new HostFrameDecoder();
  }

  async open() {}

  async close() {
    this.emit('close');
  }

  /** Transport side: the driver writes host frames here. */
  write(buffer) {
    for (const frame of this.hostDecoder.push(buffer)) this.onKey(frame.key);
    return Promise.resolve();
  }

  /**
   * Transport side for the control lines: the standard SPE power-on sequence ends with RTS falling while
   * DTR is high (DTR on 100 ms, DTR off + RTS on 1000 ms, DTR on + RTS off) - that wakes a powered-off
   * simulator when it has a remote-on line.
   */
  setLine(line, level) {
    const previous = this.lines[line];
    this.lines[line] = level;
    const sequenceEnd = line === 'rts' && previous === true && level === false && this.lines.dtr === true;
    if (this.remoteOn && this.poweredOff && sequenceEnd) this.poweredOff = false;
    return Promise.resolve();
  }

  onKey(key) {
    if (this.poweredOff) return;
    this.keysReceived.push(key);
    if (this.ignoreKeys.has(key)) return;
    if (key === KEYS.STATUS) {
      this.send(this.statusFrame());
      return;
    }
    this.send(this.ackFrame(key));
    if (this.stuckKeys.has(key)) return;
    this.apply(key);
  }

  apply(key) {
    const amp = this.amp;
    switch (key) {
      case KEYS.INPUT:
        amp.input = (amp.input % this.inputs) + 1;
        break;
      case KEYS.BAND_DOWN:
        amp.bandIndex = Math.max(0, amp.bandIndex - 1);
        break;
      case KEYS.BAND_UP:
        amp.bandIndex = Math.min(this.maxBandIndex, amp.bandIndex + 1);
        break;
      case KEYS.ANTENNA:
        amp.antenna = (amp.antenna % this.antennas) + 1;
        break;
      case KEYS.POWER_LEVEL:
        amp.level = POWER_CYCLE[(POWER_CYCLE.indexOf(amp.level) + 1) % POWER_CYCLE.length];
        break;
      case KEYS.OPERATE:
        amp.mode = amp.mode === 'O' ? 'S' : 'O';
        break;
      case KEYS.POWER_OFF:
        this.poweredOff = true;
        break;
      default:
        // DISPLAY, CAT, LEFT, RIGHT, SET, TUNE, BACKLIGHT, tune L/C: no status field changes
        break;
    }
  }

  ackFrame(key) {
    return Buffer.from([SYNC_AMP, SYNC_AMP, SYNC_AMP, TYPE_ACK, key, key]);
  }

  statusFrame() {
    const payload = formatStatusPayload(this.amp);
    const sum = sumBytes(payload);
    return Buffer.concat([
      Buffer.from([SYNC_AMP, SYNC_AMP, SYNC_AMP, TYPE_STATUS]),
      payload,
      Buffer.from([sum & 0xff, (sum >> 8) & 0xff, 0x0d, 0x0a]),
    ]);
  }

  /** Answers asynchronously, like a real serial port (latencyMs adds an artificial answer delay). */
  send(buffer) {
    if (this.latencyMs > 0) {
      setTimeout(() => this.emit('data', buffer), this.latencyMs);
      return;
    }
    setImmediate(() => this.emit('data', buffer));
  }
}

module.exports = { SpeSimulator, formatStatusPayload, POWER_CYCLE };
