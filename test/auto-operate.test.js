'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { BridgeRouter } = require('../src/core/bridge/BridgeRouter');
const { AmplifierService } = require('../src/core/amp/AmplifierService');
const { AutoOperate } = require('../src/core/automation/AutoOperate');
const { MODE, LINK } = require('../src/core/model/state');
const { TYPES } = require('../src/core/model/commands');
const { FakeDriver } = require('./fake-driver');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Router with one amplifier (fake driver), connected. */
function makeRig() {
  const router = new BridgeRouter({ log: () => {} });
  const driver = new FakeDriver();
  const service = new AmplifierService({ id: 'amp1', driver, log: () => {} });
  router.addAmplifier(service);
  driver.emitLink(LINK.CONNECTED);
  const logs = [];
  const auto = new AutoOperate({ router, holdMs: 25, log: (m) => logs.push(m) });
  return { router, driver, auto, logs };
}

const state = (extra) => ({ mode: MODE.STANDBY, outputWatts: 0, ...extra });

test('auto operate needs enabling; RF in standby arms it, the end of the power switches to operate', async () => {
  const { driver, auto, logs } = makeRig();
  try {
    driver.emitState(state({ outputWatts: 60 }));
    await sleep(60);
    assert.equal(driver.executed.length, 0); // disabled: nothing happens
    auto.setEnabled(true);
    driver.emitState(state({ outputWatts: 60 }));
    assert.deepEqual(auto.status, { enabled: true, armed: true });
    assert.ok(logs.some((m) => m.startsWith('auto operate: 60 W seen in standby')));
    assert.equal(driver.executed.length, 0); // never while RF is present
    driver.emitState(state({ outputWatts: 0 }));
    await sleep(60);
    assert.deepEqual(driver.executed, [{ type: TYPES.OPERATE_SET, operate: true }]);
    assert.deepEqual(auto.status, { enabled: true, armed: false });
    assert.ok(logs.includes('auto operate: power is gone - switching to operate'));
  } finally {
    auto.stop();
  }
});

test('a short SSB pause does not trigger: the power has to stay away for holdMs', async () => {
  const { driver, auto } = makeRig();
  try {
    auto.setEnabled(true);
    driver.emitState(state({ outputWatts: 80 }));
    driver.emitState(state({ outputWatts: 0 }));
    await sleep(10); // shorter than holdMs (25)
    driver.emitState(state({ outputWatts: 70 }));
    await sleep(60);
    assert.equal(driver.executed.length, 0);
    assert.equal(auto.status.armed, true);
    driver.emitState(state({ outputWatts: 0 }));
    await sleep(60);
    assert.equal(driver.executed.length, 1);
  } finally {
    auto.stop();
  }
});

test('an amplifier that already operates is left alone; switching off forgets the trigger', async () => {
  const { driver, auto } = makeRig();
  try {
    auto.setEnabled(true);
    driver.emitState(state({ mode: MODE.OPERATE, outputWatts: 120 }));
    await sleep(60);
    assert.equal(driver.executed.length, 0);
    assert.equal(auto.status.armed, false);
    driver.emitState(state({ outputWatts: 50 }));
    assert.equal(auto.status.armed, true);
    auto.setEnabled(false);
    assert.deepEqual(auto.status, { enabled: false, armed: false });
    driver.emitState(state({ outputWatts: 0 }));
    await sleep(60);
    assert.equal(driver.executed.length, 0);
  } finally {
    auto.stop();
  }
});

test('auto operate without a state or without a router is handled', async () => {
  assert.throws(() => new AutoOperate({}), /router is required/);
  const router = new BridgeRouter({ log: () => {} });
  const auto = new AutoOperate({ router, holdMs: 5, log: () => {} });
  auto.setEnabled(true); // no amplifier yet: nothing to do
  assert.deepEqual(auto.status, { enabled: true, armed: false });
  auto.stop();
});
