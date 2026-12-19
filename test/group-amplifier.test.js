'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { GroupAmplifierService, combineResults, aggregateStates } = require('../src/core/amp/GroupAmplifierService');
const { AmplifierService } = require('../src/core/amp/AmplifierService');
const { OUTCOME, result } = require('../src/core/model/outcomes');
const { MODE, LINK } = require('../src/core/model/state');
const { FakeDriver, SPE_2K_FA_CAPABILITIES } = require('./fake-driver');

/** Group of AmplifierServices with fake drivers. */
function makeGroup(driverOptions = [{}, {}]) {
  const members = driverOptions.map((options, i) => new AmplifierService({
    id: `amp${i + 1}`, driver: new FakeDriver(options), log: () => {},
  }));
  const group = new GroupAmplifierService({ members, log: () => {} });
  return { group, members };
}

test('a group command goes to every member; onAccepted fires once; outcomes are combined', async () => {
  const { group } = makeGroup([
    { plan: [result(OUTCOME.CONFIRMED)] },
    { plan: [result(OUTCOME.CONFIRMED)] },
  ]);
  const calls = [];
  const res = await group.execute({ type: 'operate.set', operate: true }, { onAccepted: () => calls.push('accepted') });
  assert.equal(res.phase, OUTCOME.CONFIRMED);
  assert.deepEqual(calls, ['accepted']);
  for (const member of group.members) {
    assert.deepEqual(member.driver.executed, [{ type: 'operate.set', operate: true }]);
  }
});

test('combineResults: accepted only, mixed success, failure with reasons', () => {
  assert.equal(combineResults([result(OUTCOME.ACCEPTED), result(OUTCOME.ACCEPTED)]).phase, OUTCOME.ACCEPTED);
  assert.equal(combineResults([result(OUTCOME.CONFIRMED), result(OUTCOME.ACCEPTED)]).phase, OUTCOME.CONFIRMED);
  const failed = combineResults([
    result(OUTCOME.FAILED, { reason: 'echo lost' }),
    result(OUTCOME.FAILED, { reason: 'stuck' }),
  ]);
  assert.equal(failed.phase, OUTCOME.FAILED);
  assert.equal(failed.reason, '1: echo lost; 2: stuck');
  assert.equal(combineResults([result(OUTCOME.UNKNOWN)]).phase, OUTCOME.UNKNOWN);
});

test('the group needs every member capability and refuses the command otherwise', async () => {
  const { group } = makeGroup([
    {},
    { capabilities: { ...SPE_2K_FA_CAPABILITIES, operate: false } },
  ]);
  assert.equal(group.capabilities.operate, false);
  assert.deepEqual([...group.capabilities.bands].length, 11);
  assert.equal(group.capabilities.antennas, 6);
  let accepted = 0;
  const res = await group.execute({ type: 'operate.set', operate: true }, { onAccepted: () => { accepted += 1; } });
  assert.equal(res.phase, OUTCOME.NOT_SUPPORTED);
  assert.equal(accepted, 0);
  assert.deepEqual(group.members[0].driver.executed, []);
  assert.throws(() => new GroupAmplifierService({ members: [] }), /at least one amplifier/);
  // manual tuner and the panel / menu keys are shared capabilities too
  const { group: full } = makeGroup();
  assert.equal(full.capabilities.manualTune, true);
  assert.deepEqual([...full.capabilities.panelKeys], ['display', 'cat', 'left', 'right', 'set']);
  const { group: partial } = makeGroup([
    {},
    { capabilities: { ...SPE_2K_FA_CAPABILITIES, manualTune: false, panelKeys: ['display', 'cat'] } },
  ]);
  assert.equal(partial.capabilities.manualTune, false);
  assert.deepEqual([...partial.capabilities.panelKeys], ['display', 'cat']);
});

test('the group snapshot aggregates power, temperatures, mode and link', () => {
  const { group, members } = makeGroup();
  const events = [];
  group.on('state', (snap) => events.push(snap));
  members[0].driver.emitLink(LINK.CONNECTED);
  members[1].driver.emitLink(LINK.CONNECTED);
  members[0].driver.emitState({
    mode: MODE.OPERATE, bandMetres: 20, outputWatts: 500, swrAntenna: 1.2, supplyVolts: 48, supplyAmps: 10,
    temperatures: { upperC: 40, lowerC: 38, combinerC: 35 }, warnings: ['overheating'],
  });
  members[1].driver.emitState({
    mode: MODE.OPERATE, outputWatts: 480, swrAntenna: 1.5, supplyVolts: 49, supplyAmps: 9,
    temperatures: { upperC: 45, lowerC: 39, combinerC: 36 }, alarms: ['swr-limit'],
  });
  const snap = group.snapshot();
  assert.equal(snap.amplifierId, 'combined');
  assert.equal(snap.link, LINK.CONNECTED);
  assert.equal(snap.state.mode, MODE.OPERATE);
  assert.equal(snap.state.bandMetres, 20);
  assert.equal(snap.state.outputWatts, 980);
  assert.equal(snap.state.swrAntenna, 1.5);
  assert.equal(snap.state.supplyVolts, 49);
  assert.equal(snap.state.supplyAmps, 19);
  assert.deepEqual(snap.state.temperatures, { upperC: 45, lowerC: 39, combinerC: 36 });
  assert.deepEqual(snap.state.warnings, ['overheating']);
  assert.deepEqual(snap.state.alarms, ['swr-limit']);
  assert.ok(events.length >= 1);
  // one member in standby -> group mode unknown; one link down -> group link down
  members[1].driver.emitState({ ...members[1].driver.state, mode: MODE.STANDBY });
  members[1].driver.emitLink(LINK.DISCONNECTED);
  assert.equal(group.snapshot().state.mode, MODE.UNKNOWN);
  assert.equal(group.snapshot().link, LINK.DISCONNECTED);
});

test('aggregateStates keeps unknowns null and joins the warnings', () => {
  const state = aggregateStates([
    { ...require('../src/core/model/state').emptyState(), transmitting: true },
    { ...require('../src/core/model/state').emptyState(), warnings: ['overheating'] },
  ]);
  assert.equal(state.transmitting, true);
  assert.equal(state.outputWatts, null);
  assert.equal(state.supplyAmps, null);
  assert.equal(state.bandMetres, null);
  assert.deepEqual(state.warnings, ['overheating']);
  assert.equal(state.mode, MODE.UNKNOWN);
});
