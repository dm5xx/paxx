'use strict';

const { TYPES } = require('./commands');

/**
 * @typedef {object} Capabilities  what an amplifier family can do (declared by its driver)
 * @property {boolean} operate
 * @property {number[]} bands           metres the amplifier can select
 * @property {number} antennas          number of antenna ports (0 = none/unknown)
 * @property {number} inputs            number of input ports
 * @property {string[]} powerLevels     e.g. ['LOW', 'MID', 'HIGH']
 * @property {boolean} tune
 * @property {boolean} manualTune    manual L / C tuner keys (tuner.step)
 * @property {string[]} panelKeys    panel / menu keys the amplifier has (key.press, see PANEL_KEYS)
 * @property {boolean} powerOff
 * @property {boolean} powerOn
 * @property {boolean} backlight
 * @property {boolean} errorReset       clear the amplifier's error state (error.reset)
 */

/**
 * Checks whether an amplifier with these capabilities can take this (validated) command.
 * @param {Capabilities|null|undefined} capabilities
 * @param {{type: string}} command
 * @returns {boolean}
 */
function supports(capabilities, command) {
  if (!capabilities || !command) return false;
  const bands = Array.isArray(capabilities.bands) ? capabilities.bands : [];
  const levels = Array.isArray(capabilities.powerLevels) ? capabilities.powerLevels : [];
  switch (command.type) {
    case TYPES.OPERATE_SET:
      return Boolean(capabilities.operate);
    case TYPES.BAND_SET:
      return bands.includes(command.metres);
    case TYPES.BAND_STEP:
      return bands.length > 0;
    case TYPES.ANTENNA_SET:
      return Number.isInteger(capabilities.antennas) && command.antenna >= 1 && command.antenna <= capabilities.antennas;
    case TYPES.ANTENNA_NEXT:
      return capabilities.antennas > 1;
    case TYPES.INPUT_SET:
      return Number.isInteger(capabilities.inputs) && command.input >= 1 && command.input <= capabilities.inputs;
    case TYPES.INPUT_NEXT:
      return capabilities.inputs > 1;
    case TYPES.POWERLEVEL_SET:
      return levels.includes(command.level);
    case TYPES.POWERLEVEL_NEXT:
      return levels.length > 1;
    case TYPES.TUNE_START:
      return Boolean(capabilities.tune);
    case TYPES.TUNER_STEP:
      return Boolean(capabilities.manualTune);
    case TYPES.KEY_PRESS:
      return Array.isArray(capabilities.panelKeys) && capabilities.panelKeys.includes(command.key);
    case TYPES.POWER_OFF:
      return Boolean(capabilities.powerOff);
    case TYPES.POWER_ON:
      return Boolean(capabilities.powerOn);
    case TYPES.BACKLIGHT_SET:
      return Boolean(capabilities.backlight);
    case TYPES.ERROR_RESET:
      return Boolean(capabilities.errorReset);
    default:
      return false;
  }
}

module.exports = { supports };
