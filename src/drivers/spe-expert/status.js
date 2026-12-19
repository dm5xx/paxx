'use strict';

const { MODE } = require('../../core/model/state');
const { WARNINGS, ALARMS } = require('../../core/model/conditions');

/**
 * Status string of the Expert protocol (Application Programmer's Guide p. 8-10; ~/knowledge/proto/spe-expert.md):
 * 67 bytes, 19 comma-separated fields with fixed widths, either `C,<fields>` (guide) or `,<fields>,` (seen live).
 */
const STATUS_LENGTH = 67;
const FIELD_COUNT = 19;

/** Band code (status field 6) -> metres. 2K-FA uses 00..10, the 1.3K-FA goes up to 11 (4 m). */
const SPE_BAND_METRES = Object.freeze({
  '00': 160, '01': 80, '02': 60, '03': 40, '04': 30, '05': 20,
  '06': 17, '07': 15, '08': 12, '09': 10, '10': 6, '11': 4,
});
const BAND_CODES = Object.freeze(Object.fromEntries(Object.entries(SPE_BAND_METRES).map(([code, m]) => [m, code])));

const MODEL_BY_ID = Object.freeze({ '20K': '2K-FA', '13K': '1.3K-FA' });
const POWER_LEVELS = Object.freeze({ L: 'LOW', M: 'MID', H: 'HIGH' });
const ATU_BY_CHAR = Object.freeze({ a: 'on', b: 'bypass', t: 'tunable' });

/** SPE warning letters (guide p. 10) -> generic warning ids. */
const WARNING_BY_LETTER = Object.freeze({
  M: WARNINGS.AMPLIFIER_ALARM,
  A: WARNINGS.NO_ANTENNA,
  S: WARNINGS.SWR_ANTENNA,
  B: WARNINGS.NO_VALID_BAND,
  P: WARNINGS.POWER_LIMIT,
  O: WARNINGS.OVERHEATING,
  Y: WARNINGS.ATU_NOT_AVAILABLE,
  W: WARNINGS.TUNING_NO_POWER,
  K: WARNINGS.ATU_BYPASSED,
  R: WARNINGS.POWER_HELD_BY_REMOTE,
  T: WARNINGS.COMBINER_OVERHEATING,
  C: WARNINGS.COMBINER_FAULT,
});
/** SPE alarm letters (guide p. 10) -> generic alarm ids. */
const ALARM_BY_LETTER = Object.freeze({
  S: ALARMS.SWR_LIMIT,
  A: ALARMS.AMPLIFIER_PROTECTION,
  D: ALARMS.INPUT_OVERDRIVE,
  H: ALARMS.OVERHEATING,
  C: ALARMS.COMBINER_FAULT,
});

/** @returns {number|null} metres for a 2-character band code, null when unknown. */
function speBandMetres(code) {
  return SPE_BAND_METRES[code] === undefined ? null : SPE_BAND_METRES[code];
}

/** @returns {string|null} band code for metres (e.g. 20 -> '05'), null when the protocol has no such band. */
function speBandCode(metres) {
  return BAND_CODES[metres] === undefined ? null : BAND_CODES[metres];
}

/**
 * Splits the 67-byte payload into its 19 trimmed fields.
 * @param {Buffer} payload
 * @returns {string[]}
 */
function splitStatusFields(payload) {
  if (!Buffer.isBuffer(payload) || payload.length !== STATUS_LENGTH) {
    throw new Error(`status payload must be ${STATUS_LENGTH} bytes, got ${payload ? payload.length : payload}`);
  }
  let text = payload.toString('latin1');
  if (text.startsWith('C,')) text = text.slice(2);
  else if (text.startsWith(',')) text = text.slice(1);
  if (text.endsWith(',')) text = text.slice(0, -1);
  const fields = text.split(',').map((field) => field.trim());
  if (fields.length !== FIELD_COUNT) throw new Error(`status payload must hold ${FIELD_COUNT} fields, got ${fields.length}`);
  return fields;
}

function num(value, label) {
  const n = Number(value);
  if (value === '' || Number.isNaN(n)) throw new Error(`invalid status field ${label}: ${JSON.stringify(value)}`);
  return n;
}

/**
 * Parses a status payload into the protocol's own fields (SPE terms).
 * @param {Buffer} payload  67 bytes
 */
function parseStatus(payload) {
  const f = splitStatusFields(payload);
  const txAntenna = f[6];
  return {
    id: f[0],
    modeLetter: f[1], // S | O
    txLetter: f[2], // R | T
    bank: f[3],
    input: num(f[4], 'input'),
    bandCode: f[5],
    antennaPort: num(txAntenna.slice(0, 1), 'tx antenna'),
    atuChar: txAntenna.slice(1, 2),
    rxAntenna: f[7],
    powerLevelLetter: f[8],
    outputWatts: num(f[9], 'output power'),
    swrAtu: num(f[10], 'swr atu'),
    swrAntenna: num(f[11], 'swr ant'),
    supplyVolts: num(f[12], 'v pa'),
    supplyAmps: num(f[13], 'i pa'),
    tempUpper: num(f[14], 'temperature upper'),
    tempLower: num(f[15], 'temperature lower'),
    tempCombiner: num(f[16], 'temperature combiner'),
    warningLetter: f[17],
    alarmLetter: f[18],
  };
}

/**
 * Protocol status -> generic state object (the shape of core/model/state.js).
 * @param {ReturnType<typeof parseStatus>} status
 */
function toGenericState(status) {
  const mode = status.modeLetter === 'O' ? MODE.OPERATE : status.modeLetter === 'S' ? MODE.STANDBY : MODE.UNKNOWN;
  const warnings = status.warningLetter === 'N' ? [] : [WARNING_BY_LETTER[status.warningLetter]].filter(Boolean);
  const alarms = status.alarmLetter === 'N' ? [] : [ALARM_BY_LETTER[status.alarmLetter]].filter(Boolean);
  return {
    model: MODEL_BY_ID[status.id] || status.id || null,
    mode,
    transmitting: status.txLetter === 'T',
    bandMetres: speBandMetres(status.bandCode),
    antenna: status.antennaPort >= 1 ? status.antennaPort : null,
    atu: ATU_BY_CHAR[status.atuChar] || null,
    rxAntenna: status.rxAntenna && status.rxAntenna !== '0r' ? status.rxAntenna : null,
    input: status.input,
    powerLevel: POWER_LEVELS[status.powerLevelLetter] || null,
    outputWatts: status.outputWatts,
    swrAtu: status.swrAtu,
    swrAntenna: status.swrAntenna,
    supplyVolts: status.supplyVolts,
    supplyAmps: status.supplyAmps,
    temperatures: { upperC: status.tempUpper, lowerC: status.tempLower, combinerC: status.tempCombiner },
    warnings,
    alarms,
  };
}

module.exports = {
  STATUS_LENGTH, FIELD_COUNT, SPE_BAND_METRES, MODEL_BY_ID, POWER_LEVELS, ATU_BY_CHAR,
  WARNING_BY_LETTER, ALARM_BY_LETTER, speBandMetres, speBandCode, splitStatusFields, parseStatus, toGenericState,
};
