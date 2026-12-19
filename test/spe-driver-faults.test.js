'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { KEYS } = require('../src/drivers/spe-expert/keys');
const { OUTCOME } = require('../src/core/model/outcomes');
const { TYPES } = require('../src/core/model/commands');
const { setup } = require('./spe-helpers');

test('tune needs STANDBY; in standby the echoed TUNE key answers ACCEPTED', async () => {
  const { sim, driver } = await setup({ mode: 'O' });
  try {
    const refused = await driver.execute({ type: TYPES.TUNE_START });
    assert.equal(refused.phase, OUTCOME.FAILED);
    assert.match(refused.reason, /STANDBY/);
    assert.equal(sim.keysReceived.filter((k) => k === KEYS.TUNE).length, 0);
    await driver.execute({ type: TYPES.OPERATE_SET, operate: false });
    const res = await driver.execute({ type: TYPES.TUNE_START });
    assert.equal(res.phase, OUTCOME.ACCEPTED);
    assert.equal(sim.keysReceived.filter((k) => k === KEYS.TUNE).length, 1);
  } finally {
    await driver.stop();
  }
});

test('backlight.set presses 0x82/0x83 and answers ACCEPTED', async () => {
  const { sim, driver } = await setup();
  try {
    assert.equal((await driver.execute({ type: TYPES.BACKLIGHT_SET, on: true })).phase, OUTCOME.ACCEPTED);
    assert.equal((await driver.execute({ type: TYPES.BACKLIGHT_SET, on: false })).phase, OUTCOME.ACCEPTED);
    const keys = sim.keysReceived.filter((k) => k === KEYS.BACKLIGHT_ON || k === KEYS.BACKLIGHT_OFF);
    assert.deepEqual(keys, [KEYS.BACKLIGHT_ON, KEYS.BACKLIGHT_OFF]);
  } finally {
    await driver.stop();
  }
});

test('a key without echo answers UNKNOWN instead of guessing', async () => {
  const { driver } = await setup({ ignoreKeys: [KEYS.OPERATE, KEYS.TUNE] });
  try {
    const res = await driver.execute({ type: TYPES.OPERATE_SET, operate: true });
    assert.equal(res.phase, OUTCOME.UNKNOWN);
    assert.match(res.reason, /no echo for OPERATE/);
    const tune = await driver.execute({ type: TYPES.TUNE_START });
    assert.equal(tune.phase, OUTCOME.UNKNOWN);
    assert.match(tune.reason, /no echo for TUNE/);
  } finally {
    await driver.stop();
  }
});

test('a key that echoes but changes nothing answers UNKNOWN with the real state', async () => {
  const stuck = await setup({ stuckKeys: [KEYS.OPERATE] });
  try {
    const res = await stuck.driver.execute({ type: TYPES.OPERATE_SET, operate: true });
    assert.equal(res.phase, OUTCOME.UNKNOWN);
    assert.match(res.reason, /mode is standby, not operate/);
    const band = await stuck.driver.execute({ type: TYPES.BAND_STEP, direction: 'up' });
    assert.equal(band.phase, OUTCOME.CONFIRMED);
  } finally {
    await stuck.driver.stop();
  }
  const stuckBand = await setup({ stuckKeys: [KEYS.BAND_UP], bandIndex: 5 });
  try {
    const res = await stuckBand.driver.execute({ type: TYPES.BAND_STEP, direction: 'up' });
    assert.equal(res.phase, OUTCOME.UNKNOWN);
    assert.match(res.reason, /band did not change/);
    const set = await stuckBand.driver.execute({ type: TYPES.BAND_SET, metres: 15 });
    assert.equal(set.phase, OUTCOME.UNKNOWN);
    assert.match(set.reason, /band did not change/);
  } finally {
    await stuckBand.driver.stop();
  }
});

test('a stuck cycle key ends after one round of presses with UNKNOWN', async () => {
  const { driver, sim } = await setup({ stuckKeys: [KEYS.ANTENNA] });
  try {
    const res = await driver.execute({ type: TYPES.ANTENNA_SET, antenna: 2 });
    assert.equal(res.phase, OUTCOME.UNKNOWN);
    assert.match(res.reason, /antenna not reached: 1/);
    assert.equal(sim.keysReceived.filter((k) => k === KEYS.ANTENNA).length, 6);
    const next = await driver.execute({ type: TYPES.ANTENNA_NEXT });
    assert.equal(next.phase, OUTCOME.UNKNOWN);
    assert.match(next.reason, /antenna is 1, not 2/);
  } finally {
    await driver.stop();
  }
});
