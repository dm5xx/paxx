'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { OUTCOME, result, isFinal } = require('../src/core/model/outcomes');
const { parseCommand, TYPES } = require('../src/core/model/commands');

test('result() accepts known phases, carries extra fields and rejects unknown phases', () => {
  assert.deepEqual(result(OUTCOME.CONFIRMED), { phase: 'confirmed' });
  assert.deepEqual(result(OUTCOME.FAILED, { reason: 'x' }), { phase: 'failed', reason: 'x' });
  assert.throws(() => result('done'), /unknown outcome phase: done/);
});

test('isFinal is false only for accepted', () => {
  assert.equal(isFinal(result(OUTCOME.ACCEPTED)), false);
  for (const phase of [OUTCOME.CONFIRMED, OUTCOME.UNKNOWN, OUTCOME.FAILED, OUTCOME.NOT_SUPPORTED]) {
    assert.equal(isFinal(result(phase)), true);
  }
});

test('parseCommand accepts every generic command with its fields and drops unknown ones', () => {
  assert.deepEqual(parseCommand({ type: TYPES.OPERATE_SET, operate: true, extra: 1 }), { ok: true, command: { type: 'operate.set', operate: true } });
  assert.deepEqual(parseCommand({ type: TYPES.BACKLIGHT_SET, on: false }), { ok: true, command: { type: 'backlight.set', on: false } });
  assert.deepEqual(parseCommand({ type: TYPES.BAND_SET, metres: 20 }), { ok: true, command: { type: 'band.set', metres: 20 } });
  assert.deepEqual(parseCommand({ type: TYPES.BAND_STEP, direction: 'up' }), { ok: true, command: { type: 'band.step', direction: 'up' } });
  assert.deepEqual(parseCommand({ type: TYPES.ANTENNA_SET, antenna: 2 }), { ok: true, command: { type: 'antenna.set', antenna: 2 } });
  assert.deepEqual(parseCommand({ type: TYPES.INPUT_SET, input: 1 }), { ok: true, command: { type: 'input.set', input: 1 } });
  assert.deepEqual(parseCommand({ type: TYPES.POWERLEVEL_SET, level: 'HIGH' }), { ok: true, command: { type: 'powerlevel.set', level: 'HIGH' } });
  assert.deepEqual(parseCommand({ type: TYPES.TUNER_STEP, part: 'l', direction: 'down' }), { ok: true, command: { type: 'tuner.step', part: 'l', direction: 'down' } });
  assert.deepEqual(parseCommand({ type: TYPES.KEY_PRESS, key: 'display' }), { ok: true, command: { type: 'key.press', key: 'display' } });
  assert.deepEqual(parseCommand({ type: TYPES.KEY_PRESS, key: 'set', junk: 1 }), { ok: true, command: { type: 'key.press', key: 'set' } });
  const bare = [TYPES.ANTENNA_NEXT, TYPES.INPUT_NEXT, TYPES.POWERLEVEL_NEXT, TYPES.TUNE_START, TYPES.POWER_OFF, TYPES.POWER_ON];
  for (const type of bare) {
    assert.deepEqual(parseCommand({ type, junk: true }), { ok: true, command: { type } });
  }
});

test('parseCommand rejects bad input with a readable reason', () => {
  assert.deepEqual(parseCommand(null), { ok: false, error: 'command must be an object' });
  assert.deepEqual(parseCommand([1]), { ok: false, error: 'command must be an object' });
  assert.deepEqual(parseCommand({ type: 'nope' }), { ok: false, error: 'unknown command type: nope' });
  assert.match(parseCommand({ type: TYPES.OPERATE_SET, operate: 'yes' }).error, /operate/);
  assert.match(parseCommand({ type: TYPES.BACKLIGHT_SET }).error, /on/);
  assert.match(parseCommand({ type: TYPES.BAND_SET, metres: 2 }).error, /unknown band: 2/);
  assert.match(parseCommand({ type: TYPES.BAND_STEP, direction: 'left' }).error, /direction/);
  assert.match(parseCommand({ type: TYPES.ANTENNA_SET, antenna: 0 }).error, /1\.\.6/);
  assert.match(parseCommand({ type: TYPES.ANTENNA_SET, antenna: 1.5 }).error, /1\.\.6/);
  assert.match(parseCommand({ type: TYPES.INPUT_SET, input: 3 }).error, /1\.\.2/);
  assert.match(parseCommand({ type: TYPES.POWERLEVEL_SET, level: 'MAX' }).error, /LOW, MID, HIGH/);
  assert.match(parseCommand({ type: TYPES.TUNER_STEP, part: 'x', direction: 'up' }).error, /tuner\.step: part/);
  assert.match(parseCommand({ type: TYPES.TUNER_STEP, part: 'l', direction: 'left' }).error, /direction/);
  assert.match(parseCommand({ type: TYPES.KEY_PRESS, key: 'reset' }).error, /key\.press: key must be display, cat, left, right, set/);
});
