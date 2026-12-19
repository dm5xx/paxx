'use strict';

/**
 * Neutral warning and alarm identifiers of the generic model. Each driver maps its own protocol codes to
 * these (SPE Expert: single letters in the status CSV, see ~/knowledge/proto/spe-expert.md).
 */
const WARNINGS = Object.freeze({
  AMPLIFIER_ALARM: 'amplifier-alarm',
  NO_ANTENNA: 'no-antenna',
  SWR_ANTENNA: 'swr-antenna',
  NO_VALID_BAND: 'no-valid-band',
  POWER_LIMIT: 'power-limit',
  OVERHEATING: 'overheating',
  ATU_NOT_AVAILABLE: 'atu-not-available',
  TUNING_NO_POWER: 'tuning-no-power',
  ATU_BYPASSED: 'atu-bypassed',
  POWER_HELD_BY_REMOTE: 'power-held-by-remote',
  COMBINER_OVERHEATING: 'combiner-overheating',
  COMBINER_FAULT: 'combiner-fault',
});
const WARNING_IDS = Object.freeze(Object.values(WARNINGS));

const ALARMS = Object.freeze({
  SWR_LIMIT: 'swr-limit',
  AMPLIFIER_PROTECTION: 'amplifier-protection',
  INPUT_OVERDRIVE: 'input-overdrive',
  OVERHEATING: 'overheating',
  COMBINER_FAULT: 'combiner-fault',
});
const ALARM_IDS = Object.freeze(Object.values(ALARMS));

module.exports = { WARNINGS, WARNING_IDS, ALARMS, ALARM_IDS };
