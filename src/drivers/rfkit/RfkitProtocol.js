'use strict';

/**
 * Wire codec of the RF-KIT RF2K-S REST API (vendor document "RFKIT API and SDK Documentation", OpenAPI
 * 0.9.0; plain HTTP/1.1 + JSON on port 8080, no login). Reference implementation of the endpoints:
 * AetherSDR `src/core/RfkitProtocol.cpp` + `docs/architecture/rfkit-amplifier-design.md`.
 *
 *   GET  /info                   { device, custom_device_name, software_version: { GUI, controller } }
 *   GET  /power                  temperature / voltage / current / forward / reflected / swr
 *   GET  /data                   band, frequency, status (free text; empty when idle, else a fault)
 *   GET  /tuner                  mode (AUTO|MANUAL|BYPASS|OFF|AUTO_TUNING_*), setup (CL|LC|NOT TUNED|BYPASS), L, C
 *   GET  /antennas               [{ type: INTERNAL|EXTERNAL, number, state: ACTIVE|AVAILABLE|DISABLED }]
 *                                (a real RF2K-S answers { antennas: [...] })
 *   GET  /operate-mode           { operate_mode: "OPERATE" | "STANDBY" }
 *   PUT  /operate-mode           { operate_mode: "OPERATE" | "STANDBY" }
 *   PUT  /antennas/active        { type: "INTERNAL", number: 1..4 }   (external: { type: "EXTERNAL" })
 *   PUT  /tuner                  { tuner_mode: "START" }  only on an amplifier whose REST server was modified
 *                                (community modification, not in the vendor document)
 *   GET  /operational-interface  { operational_interface: UNIV|CAT|UDP|TCI, error }
 *   POST /error/reset            clear the amplifier's error state
 *
 * Every measurement is wrapped { value, unit [, max_value] }. The parsers are total: a body that is
 * not JSON, not the expected shape or carries a value this codec cannot interpret returns null rather
 * than a half-filled object. The request bodies are compact JSON strings.
 */
const MIN_INTERNAL_ANTENNA = 1;
const MAX_INTERNAL_ANTENNA = 4;
const MIN_EXTERNAL_PORT = 1;
const MAX_EXTERNAL_PORT = 16;
const DEFAULT_HTTP_PORT = 8080;

/** JSON.parse that only accepts a plain object. */
function parseObject(body) {
  if (typeof body !== 'string' || body.length === 0) return null;
  let value;
  try {
    value = JSON.parse(body);
  } catch {
    return null;
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  return value;
}

const isNumber = (v) => typeof v === 'number' && Number.isFinite(v);
const str = (v) => (typeof v === 'string' ? v : '');

/** { value, unit [, maxValue] } with a numeric value, else null. */
function valueOf(raw) {
  if (!raw || typeof raw !== 'object') return null;
  if (!isNumber(raw.value)) return null;
  const withMax = isNumber(raw.max_value) && raw.max_value > 0 ? { maxValue: raw.max_value } : {};
  return { value: raw.value, unit: str(raw.unit), ...withMax };
}

/** GET /info */
function parseInfo(body) {
  const o = parseObject(body);
  if (!o || typeof o.device !== 'string') return null;
  const sw = o.software_version && typeof o.software_version === 'object' ? o.software_version : {};
  return {
    device: o.device,
    customName: str(o.custom_device_name),
    guiVersion: isNumber(sw.GUI) ? sw.GUI : null,
    controllerVersion: isNumber(sw.controller) ? sw.controller : null,
  };
}

/** GET /power (all six readings are required; a partial document is refused). */
function parsePower(body) {
  const o = parseObject(body);
  if (!o) return null;
  const temperature = valueOf(o.temperature);
  const voltage = valueOf(o.voltage);
  const current = valueOf(o.current);
  const forward = valueOf(o.forward);
  const reflected = valueOf(o.reflected);
  const swr = valueOf(o.swr);
  if (!temperature || !voltage || !current || !forward || !reflected || !swr) return null;
  return { temperature, voltage, current, forward, reflected, swr };
}

/** GET /data */
function parseData(body) {
  const o = parseObject(body);
  if (!o) return null;
  const band = valueOf(o.band);
  const frequency = valueOf(o.frequency);
  if (!band || !frequency) return null;
  return { band, frequency, status: str(o.status) };
}

const TUNER_MODES = Object.freeze(['AUTO', 'MANUAL', 'BYPASS', 'OFF']);
const TUNER_SETUPS = Object.freeze(['CL', 'LC', 'NOT TUNED', 'BYPASS']);

/** GET /tuner: mode is a control value (unknown names are refused); setup / L / C are descriptive. */
function parseTuner(body) {
  const o = parseObject(body);
  if (!o || !('mode' in o)) return null;
  let mode;
  if (typeof o.mode === 'boolean') mode = o.mode ? null : 'OFF'; // the document lists `false` beside the names
  else if (typeof o.mode === 'string' && o.mode.startsWith('AUTO_TUNING')) mode = 'TUNING';
  else if (TUNER_MODES.includes(o.mode)) mode = o.mode;
  else return null;
  if (!mode) return null;
  return {
    mode,
    setup: TUNER_SETUPS.includes(o.setup) ? o.setup : null,
    l: valueOf(o.L),
    c: valueOf(o.C),
    tunedFrequency: valueOf(o.tuned_frequency),
  };
}

/** GET /operate-mode -> 'OPERATE' | 'STANDBY' | null */
function parseOperateMode(body) {
  const o = parseObject(body);
  if (!o) return null;
  return o.operate_mode === 'OPERATE' || o.operate_mode === 'STANDBY' ? o.operate_mode : null;
}

/** GET /operational-interface */
function parseInterface(body) {
  const o = parseObject(body);
  if (!o) return null;
  if (!['UNIV', 'CAT', 'UDP', 'TCI'].includes(o.operational_interface)) return null;
  return { active: o.operational_interface, error: str(o.error) };
}

const ANTENNA_STATES = Object.freeze(['ACTIVE', 'AVAILABLE', 'DISABLED']);

/** One antenna entry: { type, number, state, externalPort }. */
function parseAntennaEntry(raw) {
  if (!raw || typeof raw !== 'object') return null;
  if (raw.type === 'EXTERNAL') {
    const port = isNumber(raw.number) && raw.number >= MIN_EXTERNAL_PORT && raw.number <= MAX_EXTERNAL_PORT
      ? raw.number
      : null;
    return { type: 'EXTERNAL', number: 0, externalPort: port, state: raw.state };
  }
  if (raw.type !== 'INTERNAL') return null;
  if (!Number.isInteger(raw.number) || raw.number < MIN_INTERNAL_ANTENNA || raw.number > MAX_INTERNAL_ANTENNA) return null;
  return { type: 'INTERNAL', number: raw.number, externalPort: null, state: raw.state };
}

/** GET /antennas: a bare array (vendor document) or { antennas: [...] } (a real RF2K-S). */
function parseAntennas(body) {
  if (typeof body !== 'string' || body.length === 0) return null;
  let doc;
  try {
    doc = JSON.parse(body);
  } catch {
    return null;
  }
  const list = Array.isArray(doc) ? doc : doc && typeof doc === 'object' && Array.isArray(doc.antennas) ? doc.antennas : null;
  if (!list) return null;
  const out = [];
  for (const raw of list) {
    const entry = parseAntennaEntry(raw);
    if (!entry || !ANTENNA_STATES.includes(entry.state)) continue;
    out.push(entry);
  }
  return out;
}

/** Error body the amplifier sends with 400 / 409: { status, reason }. */
function parseError(body) {
  const o = parseObject(body);
  if (!o) return null;
  return { status: str(o.status), reason: str(o.reason) };
}

/** PUT /operate-mode body. */
function buildOperateBody(operate) {
  return JSON.stringify({ operate_mode: operate ? 'OPERATE' : 'STANDBY' });
}

/** PUT /antennas/active body for an internal antenna; null when the number cannot exist. */
function buildAntennaBody(number) {
  if (!Number.isInteger(number) || number < MIN_INTERNAL_ANTENNA || number > MAX_INTERNAL_ANTENNA) return null;
  return JSON.stringify({ type: 'INTERNAL', number });
}

/** PUT /tuner body of the community-modified REST server (tune start). */
function buildTunerStartBody() {
  return JSON.stringify({ tuner_mode: 'START' });
}

// --- presentation helpers ----------------------------------------------------------------------------

/** Temperature in degrees Celsius from a { value, unit } reading (a device may report degrees F). */
function toCelsius(reading) {
  if (!reading || !isNumber(reading.value)) return null;
  const unit = str(reading.unit).trim().toUpperCase().replace(/^°/, '');
  if (unit === 'F' || unit === 'DEG F') return Math.round(((reading.value - 32) * 5 / 9) * 10) / 10;
  return reading.value;
}

/** Frequency in Hz from a { value, unit } reading (the unit says Hz, kHz or MHz). */
function toHz(reading) {
  if (!reading || !isNumber(reading.value)) return null;
  const unit = str(reading.unit).trim().toLowerCase();
  if (unit === 'hz' || unit === '') return reading.value;
  if (unit === 'khz') return reading.value * 1e3;
  if (unit === 'mhz') return reading.value * 1e6;
  return null;
}

/** Band in metres from a { value, unit } reading (unit 'm'); null when the unit is not metres. */
function bandMetres(reading) {
  if (!reading || !isNumber(reading.value)) return null;
  const unit = str(reading.unit).trim().toLowerCase();
  return unit === 'm' || unit === '' ? reading.value : null;
}

/**
 * Generic state.atu value from a parsed /tuner reading: 'on' (tuner in the signal path: AUTO or MANUAL
 * with a network), 'bypass' (BYPASS, or MANUAL with the network bypassed); null when the tuner is off or
 * unknown (the generic model has no value for "switched off").
 */
function atuState(tuner) {
  if (!tuner) return null;
  if (tuner.mode === 'AUTO' || tuner.mode === 'TUNING') return 'on';
  if (tuner.mode === 'MANUAL') return tuner.setup === 'BYPASS' ? 'bypass' : 'on';
  if (tuner.mode === 'BYPASS') return 'bypass';
  return null;
}

/** The active antenna of a /antennas list: { number } for an internal one, null otherwise. */
function activeAntenna(antennas) {
  if (!Array.isArray(antennas)) return null;
  const active = antennas.find((a) => a.state === 'ACTIVE');
  if (!active || active.type !== 'INTERNAL') return null;
  return { number: active.number };
}

module.exports = {
  MIN_INTERNAL_ANTENNA, MAX_INTERNAL_ANTENNA, MIN_EXTERNAL_PORT, MAX_EXTERNAL_PORT, DEFAULT_HTTP_PORT,
  parseInfo, parsePower, parseData, parseTuner, parseOperateMode, parseInterface, parseAntennas, parseError,
  buildOperateBody, buildAntennaBody, buildTunerStartBody,
  toCelsius, toHz, bandMetres, atuState, activeAntenna,
};
