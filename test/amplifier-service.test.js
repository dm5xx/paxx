'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { AmplifierService } = require('../src/core/amp/AmplifierService');
const { OUTCOME, result } = require('../src/core/model/outcomes');
const { LINK, MODE } = require('../src/core/model/state');
const { FakeDriver } = require('./fake-driver');

function makeService(options = {}) {
  const driver = new FakeDriver(options.driver);
  let tick = 0;
  const service = new AmplifierService({
    id: options.id || 'amp1',
    driver,
    clock: () => `2026-12-19T00:00:0${++tick}Z`,
    log: options.log || (() => {}),
  });
  return { driver, service };
}

test('execute passes the command to the driver and returns its result', async () => {
  const { driver, service } = makeService({ driver: { plan: [result(OUTCOME.CONFIRMED)] } });
  const res = await service.execute({ type: 'operate.set', operate: true });
  assert.deepEqual(res, { phase: OUTCOME.CONFIRMED });
  assert.deepEqual(driver.executed, [{ type: 'operate.set', operate: true }]);
  assert.equal(service.id, 'amp1');
  assert.equal(service.capabilities.antennas, 6);
});

test('unsupported commands answer NOT_SUPPORTED and never reach the driver', async () => {
  const { driver, service } = makeService();
  const res = await service.execute({ type: 'power.on' });
  assert.equal(res.phase, OUTCOME.NOT_SUPPORTED);
  assert.match(res.reason, /amp1 does not support power\.on/);
  assert.deepEqual(driver.executed, []);
});

test('commands are serialised: the second waits for the first', async () => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const { driver, service } = makeService({
    driver: {
      plan: [
        async () => { await gate; return result(OUTCOME.CONFIRMED); },
        result(OUTCOME.ACCEPTED),
      ],
    },
  });
  const first = service.execute({ type: 'band.set', metres: 20 });
  const second = service.execute({ type: 'band.set', metres: 15 });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(driver.executed, [{ type: 'band.set', metres: 20 }]);
  release();
  assert.equal((await first).phase, OUTCOME.CONFIRMED);
  assert.equal((await second).phase, OUTCOME.ACCEPTED);
  assert.deepEqual(driver.executed.map((c) => c.metres), [20, 15]);
});

test('a throwing driver becomes FAILED and the queue keeps going', async () => {
  const logs = [];
  const { service } = makeService({
    log: (m) => logs.push(m),
    driver: { plan: [new Error('echo timeout'), result(OUTCOME.CONFIRMED)] },
  });
  assert.deepEqual(await service.execute({ type: 'operate.set', operate: true }), { phase: OUTCOME.FAILED, reason: 'echo timeout' });
  assert.equal((await service.execute({ type: 'band.step', direction: 'up' })).phase, OUTCOME.CONFIRMED);
  assert.deepEqual(logs, ['amplifier amp1: operate.set failed: echo timeout']);
});

test('driver state is merged over the empty state, stamped and emitted as a copy', () => {
  const { driver, service } = makeService({ id: 'spe' });
  const before = service.snapshot();
  assert.equal(before.link, LINK.DISCONNECTED);
  assert.equal(before.updatedAt, null);
  assert.equal(before.state.mode, MODE.UNKNOWN);
  const events = [];
  service.on('state', (snap) => events.push(snap));
  driver.emitState({ model: '2K-FA', mode: MODE.OPERATE, bandMetres: 20, outputWatts: 500 });
  const snap = events[0];
  assert.equal(snap.amplifierId, 'spe');
  assert.equal(snap.updatedAt, '2026-12-19T00:00:01Z');
  assert.equal(snap.state.model, '2K-FA');
  assert.equal(snap.state.bandMetres, 20);
  assert.equal(snap.state.outputWatts, 500);
  assert.equal(snap.state.transmitting, false);
  assert.deepEqual(snap.state.temperatures, { upperC: null, lowerC: null, combinerC: null });
  assert.deepEqual(snap.state.alarms, []);
  snap.state.temperatures.upperC = 99;
  snap.state.warnings.push('overheating');
  assert.equal(service.snapshot().state.temperatures.upperC, null);
  assert.deepEqual(service.snapshot().state.warnings, []);
});

test('link events update the snapshot; unknown link values are ignored and logged', () => {
  const logs = [];
  const { driver, service } = makeService({ log: (m) => logs.push(m) });
  const links = [];
  const states = [];
  service.on('link', (l) => links.push(l));
  service.on('state', (snap) => states.push(snap));
  driver.emitLink(LINK.CONNECTED);
  assert.deepEqual(links, [LINK.CONNECTED]);
  assert.equal(states.length, 1);
  assert.equal(service.snapshot().link, LINK.CONNECTED);
  assert.equal(service.snapshot().updatedAt, '2026-12-19T00:00:01Z');
  driver.emitLink('maybe');
  assert.deepEqual(links, [LINK.CONNECTED]);
  assert.deepEqual(logs, ['amplifier amp1: ignored unknown link value maybe']);
});

test('an unchanged state is not emitted again, only the timestamp moves', () => {
  const { driver, service } = makeService();
  const events = [];
  service.on('state', (snap) => events.push(snap));
  driver.emitState({ mode: MODE.OPERATE, bandMetres: 20 });
  driver.emitState({ mode: MODE.OPERATE, bandMetres: 20 });
  assert.equal(events.length, 1);
  assert.equal(service.snapshot().updatedAt, '2026-12-19T00:00:02Z');
  driver.emitState({ mode: MODE.STANDBY, bandMetres: 20 });
  assert.equal(events.length, 2);
});

test('onAccepted runs when the command starts, before the driver finishes', async () => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const order = [];
  const { service } = makeService({
    driver: {
      plan: [
        async () => {
          await gate;
          order.push('driver done');
          return result(OUTCOME.CONFIRMED);
        },
      ],
    },
  });
  const pending = service.execute({ type: 'operate.set', operate: true }, { onAccepted: () => order.push('accepted') });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(order, ['accepted']); // the early reply is out while the amplifier still confirms
  release();
  assert.equal((await pending).phase, OUTCOME.CONFIRMED);
  assert.deepEqual(order, ['accepted', 'driver done']);
});

test('onAccepted stays silent for unsupported commands; a throwing callback is logged', async () => {
  const logs = [];
  const { service } = makeService({ log: (m) => logs.push(m), driver: { plan: [result(OUTCOME.CONFIRMED)] } });
  let calls = 0;
  const res = await service.execute({ type: 'power.on' }, { onAccepted: () => { calls += 1; } });
  assert.equal(res.phase, OUTCOME.NOT_SUPPORTED);
  assert.equal(calls, 0);
  const ok = await service.execute({ type: 'band.step', direction: 'up' }, {
    onAccepted: () => { throw new Error('cb kaputt'); },
  });
  assert.equal(ok.phase, OUTCOME.CONFIRMED);
  assert.deepEqual(logs, ['amplifier amp1: onAccepted failed: cb kaputt']);
});
