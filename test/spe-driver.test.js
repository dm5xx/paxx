'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { SpeExpertDriver, capabilitiesFor } = require('../src/drivers/spe-expert/SpeExpertDriver');
const { SpeSimulator } = require('../src/drivers/spe-expert/SpeSimulator');
const { KEYS } = require('../src/drivers/spe-expert/keys');
const { OUTCOME } = require('../src/core/model/outcomes');
const { LINK, MODE } = require('../src/core/model/state');
const { TYPES } = require('../src/core/model/commands');

const FAST = { pollIntervalMs: 5, echoTimeoutMs: 40, statusTimeoutMs: 40, powerOnTimeoutMs: 80 };

/** Polls a predicate until it holds (or fails the test after timeoutMs). */
async function waitFor(predicate, timeoutMs = 2000) {
  const start = Date.now();
  for (;;) {
    if (predicate()) return;
    if (Date.now() - start > timeoutMs) throw new Error('waitFor timeout');
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
}

/** Driver on a fresh simulator, started and connected. */
async function setup(simOptions = {}, driverOptions = {}) {
  const sim = new SpeSimulator(simOptions);
  const logs = [];
  const driver = new SpeExpertDriver({ transport: sim, ...FAST, log: (m) => logs.push(m), ...driverOptions });
  await driver.start();
  await waitFor(() => driver.link === LINK.CONNECTED);
  return { sim, driver, logs };
}

test('start() connects and mirrors the simulated amplifier state', async () => {
  const { driver, sim } = await setup({ bandIndex: 5 });
  try {
    const state = driver.state;
    assert.equal(state.model, '2K-FA');
    assert.equal(state.mode, MODE.STANDBY);
    assert.equal(state.bandMetres, 20);
    assert.equal(state.input, 1);
    assert.equal(state.powerLevel, 'LOW');
    assert.equal(state.antenna, 1);
    assert.equal(state.atu, 'on');
    assert.equal(driver.link, LINK.CONNECTED);
    assert.equal(driver.capabilities.powerOn, false);
    assert.equal(sim.amp.id, '20K');
  } finally {
    await driver.stop();
  }
});

test('configured capabilities: remoteOn enables power.on, the 1.3K-FA has 4 m and 4 antennas', () => {
  const remoteOn = true;
  assert.equal(capabilitiesFor('2K-FA', { remoteOn }).powerOn, true);
  assert.equal(capabilitiesFor('2K-FA', { remoteOn: false }).powerOn, false);
  const k13 = capabilitiesFor('1.3K-FA');
  assert.ok(k13.bands.includes(4));
  assert.equal(k13.antennas, 4);
  assert.equal(k13.powerOn, false);
  assert.equal(k13.manualTune, true);
  assert.deepEqual([...k13.panelKeys], ['display', 'cat', 'left', 'right', 'set']);
  assert.throws(() => capabilitiesFor('1K-FA'), /unknown SPE Expert model: 1K-FA/);
  assert.throws(() => new SpeExpertDriver({}), /transport is required/);
});

test('operate.set presses OPERATE once and confirms from the status', async () => {
  const { sim, driver } = await setup();
  try {
    assert.deepEqual(await driver.execute({ type: TYPES.OPERATE_SET, operate: true }), { phase: OUTCOME.CONFIRMED });
    assert.equal(sim.amp.mode, 'O');
    assert.equal(sim.keysReceived.filter((k) => k === KEYS.OPERATE).length, 1);
    assert.equal((await driver.execute({ type: TYPES.OPERATE_SET, operate: true })).phase, OUTCOME.CONFIRMED);
    assert.equal(sim.keysReceived.filter((k) => k === KEYS.OPERATE).length, 1);
    assert.equal((await driver.execute({ type: TYPES.OPERATE_SET, operate: false })).phase, OUTCOME.CONFIRMED);
    assert.equal(sim.amp.mode, 'S');
  } finally {
    await driver.stop();
  }
});

test('band.set walks the band list up and down, band.step moves one band', async () => {
  const { sim, driver } = await setup({ bandIndex: 0 });
  try {
    assert.equal((await driver.execute({ type: TYPES.BAND_SET, metres: 20 })).phase, OUTCOME.CONFIRMED);
    assert.equal(sim.amp.bandIndex, 5);
    assert.equal(sim.keysReceived.filter((k) => k === KEYS.BAND_UP).length, 5);
    assert.equal((await driver.execute({ type: TYPES.BAND_SET, metres: 20 })).phase, OUTCOME.CONFIRMED);
    assert.equal((await driver.execute({ type: TYPES.BAND_SET, metres: 160 })).phase, OUTCOME.CONFIRMED);
    assert.equal(sim.amp.bandIndex, 0);
    assert.equal(sim.keysReceived.filter((k) => k === KEYS.BAND_DOWN).length, 5);
    assert.equal((await driver.execute({ type: TYPES.BAND_SET, metres: 4 })).phase, OUTCOME.NOT_SUPPORTED);
    assert.equal((await driver.execute({ type: TYPES.BAND_STEP, direction: 'up' })).phase, OUTCOME.CONFIRMED);
    assert.equal(sim.amp.bandIndex, 1);
  } finally {
    await driver.stop();
  }
});

test('antenna, input and power level reach absolute targets over the cycle keys', async () => {
  const { sim, driver } = await setup();
  try {
    assert.equal((await driver.execute({ type: TYPES.ANTENNA_SET, antenna: 3 })).phase, OUTCOME.CONFIRMED);
    assert.equal(sim.amp.antenna, 3);
    assert.equal((await driver.execute({ type: TYPES.ANTENNA_NEXT })).phase, OUTCOME.CONFIRMED);
    assert.equal(sim.amp.antenna, 4);
    assert.equal((await driver.execute({ type: TYPES.INPUT_SET, input: 2 })).phase, OUTCOME.CONFIRMED);
    assert.equal(sim.amp.input, 2);
    assert.equal((await driver.execute({ type: TYPES.INPUT_NEXT })).phase, OUTCOME.CONFIRMED);
    assert.equal(sim.amp.input, 1);
    assert.equal((await driver.execute({ type: TYPES.POWERLEVEL_SET, level: 'HIGH' })).phase, OUTCOME.CONFIRMED);
    assert.equal(sim.amp.level, 'H');
    assert.equal((await driver.execute({ type: TYPES.POWERLEVEL_NEXT })).phase, OUTCOME.CONFIRMED);
    assert.equal(sim.amp.level, 'L');
    assert.equal((await driver.execute({ type: TYPES.ANTENNA_SET, antenna: 7 })).phase, OUTCOME.NOT_SUPPORTED);
  } finally {
    await driver.stop();
  }
});

test('stop() closes the transport and reports the link down', async () => {
  const { sim, driver } = await setup();
  await driver.stop();
  assert.equal(driver.link, LINK.DISCONNECTED);
  assert.equal(driver.started, false);
  await driver.start();
  await waitFor(() => driver.link === LINK.CONNECTED);
  await driver.stop();
  assert.equal(sim.listenerCount('data'), 0);
});
