'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { KEYS } = require('../src/drivers/spe-expert/keys');
const { OUTCOME } = require('../src/core/model/outcomes');
const { TYPES } = require('../src/core/model/commands');
const { LINK } = require('../src/core/model/state');
const { SpeExpertDriver } = require('../src/drivers/spe-expert/SpeExpertDriver');
const { SpeSimulator } = require('../src/drivers/spe-expert/SpeSimulator');
const { setup, waitFor, framedStatus, FAST } = require('./spe-helpers');

test('broken frames are logged and ignored; unknown commands answer NOT_SUPPORTED', async () => {
  const { driver, sim, logs } = await setup();
  try {
    sim.emit('data', framedStatus(Buffer.alloc(67, 0x41))); // 67 bytes without commas
    await waitFor(() => logs.some((m) => m.startsWith('invalid status frame')));
    const display = Buffer.alloc(371, 0);
    display[0] = 0xaa;
    display[1] = 0xaa;
    display[2] = 0xaa;
    display[3] = 0x6a;
    sim.emit('data', display);
    sim.emit('data', Buffer.from([0xaa, 0xaa, 0xaa, 0x01, 0x04, 0x04]));
    await waitFor(() => logs.some((m) => m === 'unexpected echo ANTENNA'));
    const res = await driver.execute({ type: 'other.command' });
    assert.equal(res.phase, OUTCOME.NOT_SUPPORTED);
    assert.match(res.reason, /SPE driver does not know other\.command/);
    assert.equal(driver.state.model, '2K-FA');
  } finally {
    await driver.stop();
  }
});

test('unanswered status requests end in link down; answer comes back and the link returns', async () => {
  const { driver, sim, logs } = await setup();
  try {
    sim.ignoreKeys.add(KEYS.STATUS);
    await waitFor(() => driver.link === LINK.DISCONNECTED);
    assert.equal(logs.filter((m) => m.startsWith('status not answered')).length, 1);
    sim.ignoreKeys.delete(KEYS.STATUS);
    await waitFor(() => driver.link === LINK.CONNECTED);
  } finally {
    await driver.stop();
  }
});

test('transport error and close events are logged; close takes the link down', async () => {
  const { driver, sim, logs } = await setup();
  try {
    sim.emit('error', new Error('boom'));
    sim.emit('error', 'plain');
    await sim.close();
    assert.equal(driver.link, LINK.DISCONNECTED);
    assert.deepEqual(logs.filter((m) => m.startsWith('transport')), [
      'transport error: boom', 'transport error: plain', 'transport closed',
    ]);
  } finally {
    await driver.stop();
  }
});

test('a rejected write is logged, not thrown', async () => {
  const { driver, sim, logs } = await setup();
  try {
    sim.write = () => Promise.reject(new Error('write down'));
    await waitFor(() => logs.includes('write failed: write down'));
  } finally {
    await driver.stop();
  }
});

test('one lost status answer does not turn a command into UNKNOWN (status retry)', async () => {
  const sim = new SpeSimulator();
  const driver = new SpeExpertDriver({ transport: sim, ...FAST, pollIntervalMs: 5000, log: () => {} });
  try {
    await driver.start();
    await waitFor(() => driver.link === LINK.CONNECTED);
    sim.ignoreKeys.add(KEYS.STATUS);
    const pending = driver.execute({ type: TYPES.OPERATE_SET, operate: true });
    await waitFor(() => sim.keysReceived.filter((k) => k === KEYS.STATUS).length >= 2);
    sim.ignoreKeys.delete(KEYS.STATUS); // the first request is already lost; the retry will be answered
    const res = await pending;
    assert.equal(res.phase, OUTCOME.CONFIRMED);
    assert.equal(sim.amp.mode, 'O');
  } finally {
    await driver.stop();
  }
});

test('after a transport close the driver reopens the transport and the link returns', async () => {
  const { driver, sim, logs } = await setup({}, { reconnectMs: 5 });
  try {
    let failures = 1;
    const realOpen = sim.open.bind(sim);
    sim.open = () => {
      if (failures > 0) {
        failures -= 1;
        return Promise.reject(new Error('port busy'));
      }
      return realOpen();
    };
    await sim.close();
    await waitFor(() => driver.link === LINK.CONNECTED);
    assert.ok(logs.includes('transport reopen failed: port busy'));
    assert.ok(logs.includes('transport reopened'));
  } finally {
    await driver.stop();
  }
});
