'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { SpeExpertDriver } = require('../src/drivers/spe-expert/SpeExpertDriver');
const { SpeSimulator } = require('../src/drivers/spe-expert/SpeSimulator');
const { OUTCOME } = require('../src/core/model/outcomes');
const { LINK } = require('../src/core/model/state');
const { TYPES } = require('../src/core/model/commands');
const { FAST, setup, waitFor } = require('./spe-helpers');

const REMOTE_ON = true; // the amplifier has a remote-on line: the standard SPE power-on sequence works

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

test('the standard SPE power-on sequence wakes the simulator and is confirmed by a status', async () => {
  const { sim, driver } = await setup({ remoteOn: true }, { remoteOn: REMOTE_ON });
  try {
    assert.equal(driver.capabilities.powerOn, true);
    await driver.execute({ type: TYPES.POWER_OFF });
    await waitFor(() => driver.link === LINK.DISCONNECTED);
    const res = await driver.execute({ type: TYPES.POWER_ON });
    assert.equal(res.phase, OUTCOME.CONFIRMED);
    assert.equal(sim.poweredOff, false);
    await waitFor(() => driver.link === LINK.CONNECTED);
    // the pulse sequence ends with DTR high and RTS low (RTS carries the 1 s power pulse)
    assert.deepEqual(sim.lines, { dtr: true, rts: false });
  } finally {
    await driver.stop();
  }
});

test('operate.set on a switched-off amplifier pulses the remote-on line first, then switches to operate', async () => {
  const { sim, driver } = await setup({ remoteOn: true, mode: 'S' }, { remoteOn: REMOTE_ON });
  try {
    await driver.execute({ type: TYPES.POWER_OFF });
    await waitFor(() => driver.link === LINK.DISCONNECTED);
    const res = await driver.execute({ type: TYPES.OPERATE_SET, operate: true });
    assert.equal(res.phase, OUTCOME.CONFIRMED);
    assert.equal(sim.poweredOff, false);
    assert.equal(sim.amp.mode, 'O');
    assert.equal(driver.state.mode, 'operate');
  } finally {
    await driver.stop();
  }
});

test('operate.set on a switched-off amplifier without a remote-on line says so', async () => {
  const { driver } = await setup(); // no remoteOn line
  try {
    await driver.execute({ type: TYPES.POWER_OFF });
    await waitFor(() => driver.link === LINK.DISCONNECTED);
    const res = await driver.execute({ type: TYPES.OPERATE_SET, operate: true });
    assert.equal(res.phase, OUTCOME.UNKNOWN);
    assert.equal(res.reason, 'no status from amplifier');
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
