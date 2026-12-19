'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { SpeExpertDriver } = require('../src/drivers/spe-expert/SpeExpertDriver');
const { SpeSimulator } = require('../src/drivers/spe-expert/SpeSimulator');
const { OUTCOME } = require('../src/core/model/outcomes');
const { LINK } = require('../src/core/model/state');
const { TYPES } = require('../src/core/model/commands');
const { FAST, setup, waitFor } = require('./spe-helpers');

const REMOTE_ON = { line: 'dtr', activeLevel: true, pulseMs: 5 };

test('power.off echoes the SWITCH OFF key and the amplifier goes silent', async () => {
  const { sim, driver } = await setup();
  try {
    const res = await driver.execute({ type: TYPES.POWER_OFF });
    assert.equal(res.phase, OUTCOME.ACCEPTED);
    assert.equal(sim.poweredOff, true);
    await waitFor(() => driver.link === LINK.DISCONNECTED);
  } finally {
    await driver.stop();
  }
});

test('power.on needs a configured remote-on line', async () => {
  const plain = await setup();
  try {
    const res = await plain.driver.execute({ type: TYPES.POWER_ON });
    assert.equal(res.phase, OUTCOME.NOT_SUPPORTED);
    assert.match(res.reason, /no remote-on line configured/);
  } finally {
    await plain.driver.stop();
  }
});

test('power.on needs a transport that can drive a control line', async () => {
  const sim = new SpeSimulator();
  sim.setLine = undefined;
  const driver = new SpeExpertDriver({ transport: sim, ...FAST, remoteOn: REMOTE_ON });
  await driver.start();
  await waitFor(() => driver.link === LINK.CONNECTED);
  try {
    const res = await driver.execute({ type: TYPES.POWER_ON });
    assert.equal(res.phase, OUTCOME.FAILED);
    assert.match(res.reason, /cannot drive a control line/);
  } finally {
    await driver.stop();
  }
});

test('the remote-on pulse wakes the simulator and is confirmed by a status', async () => {
  const { sim, driver } = await setup({ remoteOn: { line: 'dtr', activeLevel: true } }, { remoteOn: REMOTE_ON });
  try {
    assert.equal(driver.capabilities.powerOn, true);
    await driver.execute({ type: TYPES.POWER_OFF });
    await waitFor(() => driver.link === LINK.DISCONNECTED);
    const res = await driver.execute({ type: TYPES.POWER_ON });
    assert.equal(res.phase, OUTCOME.CONFIRMED);
    assert.equal(sim.poweredOff, false);
    await waitFor(() => driver.link === LINK.CONNECTED);
  } finally {
    await driver.stop();
  }
});

test('power.on answers UNKNOWN when the amplifier does not come back', async () => {
  const { driver } = await setup({}, { remoteOn: REMOTE_ON }); // simulator without remoteOn stays off
  try {
    await driver.execute({ type: TYPES.POWER_OFF });
    const res = await driver.execute({ type: TYPES.POWER_ON });
    assert.equal(res.phase, OUTCOME.UNKNOWN);
    assert.match(res.reason, /no answer after the remote-on pulse/);
  } finally {
    await driver.stop();
  }
});
