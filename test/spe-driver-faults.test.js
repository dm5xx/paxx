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

test('every remaining front-panel key is bound: tuner L/C and DISPLAY/CAT/LEFT/RIGHT/SET', async () => {
  const { sim, driver } = await setup();
  try {
    const plan = [
      [{ type: TYPES.TUNER_STEP, part: 'l', direction: 'down' }, KEYS.TUNE_L_DOWN],
      [{ type: TYPES.TUNER_STEP, part: 'l', direction: 'up' }, KEYS.TUNE_L_UP],
      [{ type: TYPES.TUNER_STEP, part: 'c', direction: 'down' }, KEYS.TUNE_C_DOWN],
      [{ type: TYPES.TUNER_STEP, part: 'c', direction: 'up' }, KEYS.TUNE_C_UP],
      [{ type: TYPES.KEY_PRESS, key: 'display' }, KEYS.DISPLAY],
      [{ type: TYPES.KEY_PRESS, key: 'cat' }, KEYS.CAT],
      [{ type: TYPES.KEY_PRESS, key: 'left' }, KEYS.LEFT],
      [{ type: TYPES.KEY_PRESS, key: 'right' }, KEYS.RIGHT],
      [{ type: TYPES.KEY_PRESS, key: 'set' }, KEYS.SET],
    ];
    for (const [command] of plan) {
      const res = await driver.execute(command);
      assert.equal(res.phase, OUTCOME.ACCEPTED, JSON.stringify(command));
      assert.ok(res.reason.length > 0);
    }
    assert.deepEqual(sim.keysReceived.filter((k) => k !== KEYS.STATUS), plan.map(([, key]) => key));
  } finally {
    await driver.stop();
  }
});

test('a tuner or menu key without echo answers UNKNOWN instead of guessing', async () => {
  const { driver } = await setup({ ignoreKeys: [KEYS.TUNE_C_UP, KEYS.DISPLAY] });
  try {
    const tuner = await driver.execute({ type: TYPES.TUNER_STEP, part: 'c', direction: 'up' });
    assert.equal(tuner.phase, OUTCOME.UNKNOWN);
    assert.match(tuner.reason, /no echo for TUNE_C_UP/);
    const display = await driver.execute({ type: TYPES.KEY_PRESS, key: 'display' });
    assert.equal(display.phase, OUTCOME.UNKNOWN);
    assert.match(display.reason, /no echo for DISPLAY/);
  } finally {
    await driver.stop();
  }
});
