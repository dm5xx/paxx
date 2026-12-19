'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { BridgeRouter } = require('../src/core/bridge/BridgeRouter');
const { AmplifierService } = require('../src/core/amp/AmplifierService');
const { OUTCOME } = require('../src/core/model/outcomes');
const { FakeDriver } = require('./fake-driver');

function makeAmp(id, options = {}) {
  const driver = new FakeDriver(options.driver);
  const service = new AmplifierService({ id, driver, log: () => {} });
  return { driver, service };
}

test('the first amplifier becomes the default target and send() reaches it', async () => {
  const router = new BridgeRouter({ log: () => {} });
  const a = makeAmp('spe');
  router.addAmplifier(a.service);
  assert.equal(router.targetFor('http'), 'spe');
  const res = await router.send('http', { type: 'operate.set', operate: true });
  assert.equal(res.phase, OUTCOME.CONFIRMED);
  assert.deepEqual(a.driver.executed, [{ type: 'operate.set', operate: true }]);
});

test('isDefault moves the default; a second amplifier is reachable through a binding', async () => {
  const router = new BridgeRouter({ log: () => {} });
  const a = makeAmp('spe');
  const b = makeAmp('om');
  router.addAmplifier(a.service);
  router.addAmplifier(b.service, { isDefault: true });
  assert.equal(router.targetFor('ui'), 'om');
  router.bind('pgxl', 'spe');
  assert.equal(router.targetFor('pgxl'), 'spe');
  assert.equal(router.targetFor('ui'), 'om');
  await router.send('pgxl', { type: 'band.step', direction: 'down' });
  assert.equal(a.driver.executed.length, 1);
  assert.equal(b.driver.executed.length, 0);
});

test('duplicate amplifier ids and bindings to unknown amplifiers throw', () => {
  const router = new BridgeRouter();
  router.addAmplifier(makeAmp('spe').service);
  assert.throws(() => router.addAmplifier(makeAmp('spe').service), /already added: spe/);
  assert.throws(() => router.bind('http', 'nope'), /unknown amplifier: nope/);
});

test('invalid commands and a missing amplifier answer FAILED with a reason', async () => {
  const empty = new BridgeRouter();
  assert.deepEqual(await empty.send('http', { type: 'operate.set', operate: true }), { phase: OUTCOME.FAILED, reason: 'no amplifier configured' });
  const router = new BridgeRouter();
  router.addAmplifier(makeAmp('spe').service);
  const res = await router.send('http', { type: 'band.set' });
  assert.equal(res.phase, OUTCOME.FAILED);
  assert.match(res.reason, /unknown band/);
});

test('state events pass through and snapshot()/snapshots() expose the targets', () => {
  const router = new BridgeRouter({ log: () => {} });
  const a = makeAmp('spe');
  router.addAmplifier(a.service);
  const seen = [];
  router.on('state', (snap) => seen.push(snap));
  a.driver.emitState({ mode: 'operate', bandMetres: 40 });
  assert.equal(seen.length, 1);
  assert.equal(seen[0].amplifierId, 'spe');
  assert.equal(seen[0].state.bandMetres, 40);
  assert.equal(router.snapshot('http').state.mode, 'operate');
  assert.equal(router.snapshot().amplifierId, 'spe');
  assert.deepEqual(Object.keys(router.snapshots()), ['spe']);
  assert.equal(new BridgeRouter().snapshot(), null);
  assert.equal(new BridgeRouter().snapshot('http'), null);
});

test('send passes onAccepted through to the amplifier for an early reply', async () => {
  const router = new BridgeRouter();
  const a = makeAmp('spe');
  router.addAmplifier(a.service);
  const seen = [];
  const res = await router.send('pgxl', { type: 'operate.set', operate: true }, { onAccepted: () => seen.push('accepted') });
  assert.equal(res.phase, OUTCOME.CONFIRMED);
  assert.deepEqual(seen, ['accepted']);
  const invalid = await router.send('pgxl', { type: 'band.set' }, { onAccepted: () => seen.push('never') });
  assert.equal(invalid.phase, OUTCOME.FAILED);
  assert.deepEqual(seen, ['accepted']);
});

test('sendTo addresses one amplifier by id (per-amplifier commands); unknown ids fail honestly', async () => {
  const router = new BridgeRouter({ log: () => {} });
  const a = makeAmp('spe1');
  const b = makeAmp('spe2');
  router.addAmplifier(a.service);
  router.addAmplifier(b.service);
  const res = await router.sendTo('spe2', { type: 'powerlevel.set', level: 'MID' });
  assert.equal(res.phase, OUTCOME.CONFIRMED);
  assert.deepEqual(b.driver.executed, [{ type: 'powerlevel.set', level: 'MID' }]);
  assert.deepEqual(a.driver.executed, []);
  const unknown = await router.sendTo('nope', { type: 'operate.set', operate: true });
  assert.equal(unknown.phase, OUTCOME.FAILED);
  assert.match(unknown.reason, /unknown amplifier: nope/);
  const invalid = await router.sendTo('spe2', { type: 'band.step', direction: 'left' });
  assert.equal(invalid.phase, OUTCOME.FAILED);
  assert.match(invalid.reason, /direction/);
});
