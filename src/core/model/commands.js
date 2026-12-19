'use strict';

/** Bands the generic model knows, in metres (HF, 6 m and 4 m). */
const BAND_METRES = Object.freeze([160, 80, 60, 40, 30, 20, 17, 15, 12, 10, 6, 4]);
/** Power levels of the generic model (SPE: L / M / H). */
const POWER_LEVELS = Object.freeze(['LOW', 'MID', 'HIGH']);
/** Direction of the relative step commands. */
const DIRECTIONS = Object.freeze(['up', 'down']);
/** Highest antenna port number the generic model allows (SPE 2K-FA: 6). */
const MAX_ANTENNAS = 6;
/** Highest input port number the generic model allows (SPE: 2). */
const MAX_INPUTS = 2;

/** Command types of the generic vocabulary. */
const TYPES = Object.freeze({
  OPERATE_SET: 'operate.set',
  BAND_SET: 'band.set',
  BAND_STEP: 'band.step',
  ANTENNA_SET: 'antenna.set',
  ANTENNA_NEXT: 'antenna.next',
  INPUT_SET: 'input.set',
  INPUT_NEXT: 'input.next',
  POWERLEVEL_SET: 'powerlevel.set',
  POWERLEVEL_NEXT: 'powerlevel.next',
  TUNE_START: 'tune.start',
  POWER_OFF: 'power.off',
  POWER_ON: 'power.on',
  BACKLIGHT_SET: 'backlight.set',
});
const COMMAND_TYPES = Object.freeze(Object.values(TYPES));

function fail(error) {
  return { ok: false, error };
}

/**
 * Validates a raw command object and returns the normalised command (unknown fields dropped).
 * @param {object} raw
 * @returns {{ok: true, command: object} | {ok: false, error: string}}
 */
function parseCommand(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return fail('command must be an object');
  const type = raw.type;
  if (!COMMAND_TYPES.includes(type)) return fail(`unknown command type: ${type}`);
  switch (type) {
    case TYPES.OPERATE_SET:
      if (typeof raw.operate !== 'boolean') return fail('operate.set: operate must be true or false');
      return { ok: true, command: { type, operate: raw.operate } };
    case TYPES.BACKLIGHT_SET:
      if (typeof raw.on !== 'boolean') return fail('backlight.set: on must be true or false');
      return { ok: true, command: { type, on: raw.on } };
    case TYPES.BAND_SET:
      if (!BAND_METRES.includes(raw.metres)) return fail(`band.set: unknown band: ${raw.metres}`);
      return { ok: true, command: { type, metres: raw.metres } };
    case TYPES.BAND_STEP:
      if (!DIRECTIONS.includes(raw.direction)) return fail('band.step: direction must be up or down');
      return { ok: true, command: { type, direction: raw.direction } };
    case TYPES.ANTENNA_SET:
      if (!Number.isInteger(raw.antenna) || raw.antenna < 1 || raw.antenna > MAX_ANTENNAS) {
        return fail(`antenna.set: antenna must be 1..${MAX_ANTENNAS}`);
      }
      return { ok: true, command: { type, antenna: raw.antenna } };
    case TYPES.INPUT_SET:
      if (!Number.isInteger(raw.input) || raw.input < 1 || raw.input > MAX_INPUTS) {
        return fail(`input.set: input must be 1..${MAX_INPUTS}`);
      }
      return { ok: true, command: { type, input: raw.input } };
    case TYPES.POWERLEVEL_SET:
      if (!POWER_LEVELS.includes(raw.level)) return fail(`powerlevel.set: level must be ${POWER_LEVELS.join(', ')}`);
      return { ok: true, command: { type, level: raw.level } };
    default:
      // antenna.next, input.next, powerlevel.next, tune.start, power.off, power.on carry no field
      return { ok: true, command: { type } };
  }
}

module.exports = {
  BAND_METRES, POWER_LEVELS, DIRECTIONS, MAX_ANTENNAS, MAX_INPUTS, TYPES, COMMAND_TYPES, parseCommand,
};
