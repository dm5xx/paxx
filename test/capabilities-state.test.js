'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { TYPES, BAND_METRES, POWER_LEVELS } = require('../src/core/model/commands');
const { supports } = require('../src/core/model/capabilities');
const { emptyState, copyState, MODE, LINK } = require('../src/core/model/state');
const { WARNING_IDS, ALARM_IDS } = require('../src/core/model/conditions');
const { SPE_2K_FA_CAPABILITIES } = require('./fake-driver');

test('supports() follows the capability descriptor of a 2K-FA', () => {
  const caps = SPE_2K_FA_CAPABILITIES;
  assert.equal(supports(caps, { type: TYPES.OPERATE_SET }), true);
  assert.equal(supports(caps, { type: TYPES.BAND_SET, metres: 6 }), true);
  assert.equal(supports(caps, { type: TYPES.BAND_SET, metres: 4 }), false); // 4 m is the 1.3K-FA range in the guide
  assert.equal(supports(caps, { type: TYPES.BAND_STEP }), true);
  assert.equal(supports(caps, { type: TYPES.ANTENNA_SET, antenna: 6 }), true);
  assert.equal(supports(caps, { type: TYPES.ANTENNA_SET, antenna: 7 }), false);
  assert.equal(supports(caps, { type: TYPES.ANTENNA_NEXT }), true);
  assert.equal(supports(caps, { type: TYPES.INPUT_SET, input: 2 }), true);
  assert.equal(supports(caps, { type: TYPES.INPUT_SET, input: 3 }), false);
  assert.equal(supports(caps, { type: TYPES.INPUT_NEXT }), true);
  assert.equal(supports(caps, { type: TYPES.POWERLEVEL_SET, level: 'MID' }), true);
  assert.equal(supports(caps, { type: TYPES.POWERLEVEL_SET, level: 'TURBO' }), false);
  assert.equal(supports(caps, { type: TYPES.POWERLEVEL_NEXT }), true);
  assert.equal(supports(caps, { type: TYPES.TUNE_START }), true);
  assert.equal(supports(caps, { type: TYPES.TUNER_STEP, part: 'l', direction: 'up' }), true);
  assert.equal(supports(caps, { type: TYPES.KEY_PRESS, key: 'display' }), true);
  assert.equal(supports(caps, { type: TYPES.KEY_PRESS, key: 'reset' }), false);
  assert.equal(supports(caps, { type: TYPES.POWER_OFF }), true);
  assert.equal(supports(caps, { type: TYPES.POWER_ON }), false); // no ON command in the SPE protocol
  assert.equal(supports(caps, { type: TYPES.BACKLIGHT_SET }), true);
  assert.equal(supports(caps, { type: 'other' }), false);
});

test('supports() tolerates missing or empty capabilities', () => {
  assert.equal(supports(null, { type: TYPES.OPERATE_SET }), false);
  assert.equal(supports({}, { type: TYPES.BAND_SET, metres: 20 }), false);
  assert.equal(supports({}, { type: TYPES.BAND_STEP }), false);
  assert.equal(supports({}, { type: TYPES.POWERLEVEL_SET, level: 'LOW' }), false);
  assert.equal(supports({ powerLevels: ['LOW'] }, { type: TYPES.POWERLEVEL_NEXT }), false);
  assert.equal(supports({ antennas: 1 }, { type: TYPES.ANTENNA_NEXT }), false);
  assert.equal(supports({ inputs: 1 }, { type: TYPES.INPUT_NEXT }), false);
  assert.equal(supports({ antennas: 1.5 }, { type: TYPES.ANTENNA_SET, antenna: 1 }), false);
  assert.equal(supports({}, { type: TYPES.TUNER_STEP, part: 'c', direction: 'down' }), false);
  assert.equal(supports({}, { type: TYPES.KEY_PRESS, key: 'cat' }), false);
});

test('emptyState is the all-unknown shape and copyState isolates nested values', () => {
  const s = emptyState();
  assert.equal(s.mode, MODE.UNKNOWN);
  assert.equal(s.model, null);
  assert.deepEqual(s.temperatures, { upperC: null, lowerC: null, combinerC: null });
  assert.deepEqual(s.warnings, []);
  assert.equal(LINK.CONNECTED, 'connected');
  const copy = copyState(s);
  copy.temperatures.upperC = 50;
  copy.warnings.push('overheating');
  assert.equal(s.temperatures.upperC, null);
  assert.deepEqual(s.warnings, []);
});

test('condition id lists are unique and the band/level lists hold the HF bands', () => {
  assert.equal(new Set(WARNING_IDS).size, WARNING_IDS.length);
  assert.equal(new Set(ALARM_IDS).size, ALARM_IDS.length);
  assert.ok(BAND_METRES.includes(20) && POWER_LEVELS.includes('HIGH'));
});
