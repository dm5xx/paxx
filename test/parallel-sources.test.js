'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { BridgeRouter } = require('../src/core/bridge/BridgeRouter');
const { AmplifierService } = require('../src/core/amp/AmplifierService');
const { SpeExpertDriver } = require('../src/drivers/spe-expert/SpeExpertDriver');
const { SpeSimulator } = require('../src/drivers/spe-expert/SpeSimulator');
const { KEYS } = require('../src/drivers/spe-expert/keys');
const { OUTCOME } = require('../src/core/model/outcomes');
const { MODE, LINK } = require('../src/core/model/state');
const { TYPES } = require('../src/core/model/commands');
const { FAST, waitFor } = require('./spe-helpers');

// User decision 2026-12-19: direct operation (UI + HTTP API) and the PGXL bridge always run at the same
// time; the bridge is just another endpoint, there is no mode switch.
test('direct (ui/http) and bridge (pgxl) sources drive the same SPE at the same time', async () => {
  const sim = new SpeSimulator({ bandIndex: 5 });
  const logs = [];
  const driver = new SpeExpertDriver({ transport: sim, ...FAST, log: (m) => logs.push(m) });
  const service = new AmplifierService({ id: 'spe', driver, log: (m) => logs.push(m) });
  const router = new BridgeRouter({ log: (m) => logs.push(m) });
  router.addAmplifier(service);
  await driver.start();
  await waitFor(() => service.snapshot().link === LINK.CONNECTED);
  try {
    // direct path: UI / HTTP API
    assert.equal((await router.send('http', { type: TYPES.OPERATE_SET, operate: true })).phase, OUTCOME.CONFIRMED);
    assert.equal(sim.amp.mode, 'O');
    // bridge path: PGXL endpoint source, with the early reply hook
    const order = [];
    const res = await router.send('pgxl', { type: TYPES.BAND_SET, metres: 15 }, { onAccepted: () => order.push('early-ok') });
    assert.equal(res.phase, OUTCOME.CONFIRMED);
    assert.deepEqual(order, ['early-ok']);
    assert.equal(sim.amp.bandIndex, 7); // 15 m (index 5 = 20 m, 6 = 17 m, 7 = 15 m)
    // both sources see the same state
    const snap = router.snapshot('pgxl');
    assert.equal(snap.state.mode, MODE.OPERATE);
    assert.equal(snap.state.bandMetres, 15);
    assert.deepEqual(router.snapshot('http').state, snap.state);
    // changes from either source land on the amplifier and in both snapshots
    assert.equal((await router.send('pgxl', { type: TYPES.POWERLEVEL_SET, level: 'HIGH' })).phase, OUTCOME.CONFIRMED);
    assert.equal(router.snapshot('http').state.powerLevel, 'HIGH');
    assert.equal((await router.send('http', { type: TYPES.POWERLEVEL_SET, level: 'LOW' })).phase, OUTCOME.CONFIRMED);
    assert.equal(router.snapshot('pgxl').state.powerLevel, 'LOW');
    assert.equal(sim.amp.level, 'L');
    // a key pressed on the amplifier's own front panel reaches both sources through the status poll
    sim.onKey(KEYS.OPERATE);
    await waitFor(() => router.snapshot('http').state.mode === MODE.STANDBY);
    assert.equal(router.snapshot('pgxl').state.mode, MODE.STANDBY);
    // the bridge keeps working right after the direct source used the amplifier
    assert.equal((await router.send('pgxl', { type: TYPES.OPERATE_SET, operate: true })).phase, OUTCOME.CONFIRMED);
    assert.equal(router.snapshot('http').state.mode, MODE.OPERATE);
  } finally {
    await driver.stop();
  }
});
