'use strict';

/**
 * Key codes of the Expert protocol (Application Programmer's Guide Rev 1.1, p. 7;
 * ~/knowledge/proto/spe-expert.md). All keys are relative (up/down, next) or toggles.
 * There is no documented key for power ON; that goes through the remote-on control lines.
 * Undocumented codes used by other tools (0x80/0x81 LCD/RCU mode) are deliberately not here.
 */
const KEYS = Object.freeze({
  INPUT: 0x01,
  BAND_DOWN: 0x02,
  BAND_UP: 0x03,
  ANTENNA: 0x04,
  TUNE_L_DOWN: 0x05,
  TUNE_L_UP: 0x06,
  TUNE_C_DOWN: 0x07,
  TUNE_C_UP: 0x08,
  TUNE: 0x09,
  POWER_OFF: 0x0a,
  POWER_LEVEL: 0x0b,
  DISPLAY: 0x0c,
  OPERATE: 0x0d,
  CAT: 0x0e,
  LEFT: 0x0f,
  RIGHT: 0x10,
  SET: 0x11,
  BACKLIGHT_ON: 0x82,
  BACKLIGHT_OFF: 0x83,
  STATUS: 0x90,
});

/** Key code -> name, for logs and tests. */
const KEY_NAMES = Object.freeze(Object.fromEntries(Object.entries(KEYS).map(([name, code]) => [code, name])));

module.exports = { KEYS, KEY_NAMES };
