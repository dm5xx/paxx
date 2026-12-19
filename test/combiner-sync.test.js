'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { BridgeRouter } = require('../src/core/bridge/BridgeRouter');
const { AmplifierService } = require('../src/core/amp/AmplifierService');
const { CombinerSync, combineOutcomes } = require('../src/core/amp/CombinerSync');
const { LINK } = require('../src/core/model/state');
const { OUTCOME, result } = require('../src/core/model/outcomes');
const { FakeDriver, SPE_2K_FA_CAPABILITIES } = require('./fake-driver');

/** Router with fake amplifier services (connected) and a CombinerSync over them. */
function makeRig(ids = ['a1', 'a2'], capabilitiesFor = () => SPE_2K_FA_CAPABILITIES) {
  const router = new BridgeRouter({ log: () => {} });
  const drivers = {};
  for (const id of ids) {
    const driver = new FakeDriver({ capabilities: capabilitiesFor(id) });
    const service = new AmplifierService({ id, driver, log: () => {} });
    router.addAmplifier(service);
    driver.emitLink(LINK.CONNECTED);
    drivers[id] = driver;
  }
  const changes = [];
  const logs = [];
  const sync = new CombinerSync({
    router, amplifierIds: ids, log: (m) => logs.push(m), onChange: (status) => changes.push(status),
  });
  return { router, drivers, sync, changes, logs };
}

const types = (driver) => driver.executed.map((c) => c.type);

test('combiner mode off: commands go to the addressed amplifier (or the default) only', async () => {
  const { drivers, sync, changes } = makeRig();
  assert.deepEqual(sync.status, { enabled: false });
  assert.deepEqual(sync.setEnabled(false), { enabled: false }); // no change, no onChange
  assert.equal(changes.length, 0);
  let res = await sync.execute('a1', { type: 'operate.set', operate: true });
  assert.equal(res.phase, OUTCOME.CONFIRMED);
  assert.deepEqual(types(drivers.a1), ['operate.set']);
  assert.deepEqual(types(drivers.a2), []);
  res = await sync.execute(null, { type: 'operate.set', operate: false }); // default target = a1
  assert.equal(res.phase, OUTCOME.CONFIRMED);
  assert.equal(drivers.a1.executed.length, 2);
  assert.equal(drivers.a2.executed.length, 0);
});

test('combiner mode needs at least two amplifiers', () => {
  const { sync, changes } = makeRig(['solo']);
  assert.deepEqual(sync.setEnabled(true), { enabled: false });
  assert.equal(sync.enabled, false);
  assert.equal(changes.length, 0);
});

test('combiner mode on: operate.set reaches every amplifier; onAccepted fires once for the target', async () => {
  const { drivers, sync, changes } = makeRig();
  assert.deepEqual(sync.setEnabled(true), { enabled: true });
  assert.deepEqual(changes, [{ enabled: true }]);
  let accepted = 0;
  const res = await sync.execute('a2', { type: 'operate.set', operate: true }, { onAccepted: () => { accepted += 1; } });
  assert.equal(res.phase, OUTCOME.CONFIRMED);
  assert.equal(accepted, 1);
  assert.deepEqual(drivers.a1.executed, [{ type: 'operate.set', operate: true }]);
  assert.deepEqual(drivers.a2.executed, [{ type: 'operate.set', operate: true }]);
  assert.deepEqual(sync.setEnabled(false), { enabled: false });
  assert.deepEqual(changes, [{ enabled: true }, { enabled: false }]);
});

test('combiner mode on: powerlevel.set sets the clicked level on every amplifier that has it', async () => {
  const kitCaps = { ...SPE_2K_FA_CAPABILITIES, bands: [], powerLevels: [], tune: false, manualTune: false, panelKeys: [] };
  const { drivers, sync } = makeRig(['spe', 'kit'], (id) => (id === 'kit' ? kitCaps : SPE_2K_FA_CAPABILITIES));
  sync.setEnabled(true);
  // the addressed amplifier has no power levels: its own refusal, the other is not touched
  let res = await sync.execute('kit', { type: 'powerlevel.set', level: 'HIGH' });
  assert.equal(res.phase, OUTCOME.NOT_SUPPORTED);
  assert.deepEqual(types(drivers.spe), []);
  // addressed at the SPE: only the supporting amplifiers are included
  res = await sync.execute('spe', { type: 'powerlevel.set', level: 'HIGH' });
  assert.equal(res.phase, OUTCOME.CONFIRMED);
  assert.deepEqual(drivers.spe.executed, [{ type: 'powerlevel.set', level: 'HIGH' }]);
  assert.deepEqual(types(drivers.kit), []);
  // operate talks to both
  await sync.execute('kit', { type: 'operate.set', operate: true });
  assert.deepEqual(types(drivers.spe), ['powerlevel.set', 'operate.set']);
  assert.deepEqual(types(drivers.kit), ['operate.set']);
});

test('combiner mode on: power.off and power.on reach every amplifier that supports them', async () => {
  const withRemote = { ...SPE_2K_FA_CAPABILITIES, powerOn: true };
  const withoutRemote = { ...SPE_2K_FA_CAPABILITIES, powerOn: false }; // SPE without remote-on line
  const kitCaps = { ...SPE_2K_FA_CAPABILITIES, powerOn: false, powerOff: false }; // RF-KIT: no power switch
  const rig = makeRig(['a1', 'a2', 'kit', 'kit2'], (id) => {
    // kit: RF-KIT without any power switch; kit2: a hypothetical third family with both
    if (id === 'kit' || id === 'kit2') return { ...kitCaps, powerOff: id === 'kit2', powerOn: id === 'kit2' };
    return id === 'a2' ? withoutRemote : withRemote;
  });
  rig.sync.setEnabled(true);
  // OFF: every amplifier with a power switch (the RF-KIT has none); the SPE without remote-on line too
  let res = await rig.sync.execute('a1', { type: 'power.off' });
  assert.equal(res.phase, OUTCOME.CONFIRMED);
  assert.deepEqual(types(rig.drivers.a1), ['power.off']);
  assert.deepEqual(types(rig.drivers.a2), ['power.off']);
  assert.deepEqual(types(rig.drivers.kit), []);
  assert.deepEqual(types(rig.drivers.kit2), ['power.off']);
  // ON: only the amplifiers with a remote-on line (a1 and kit2 here); a2 and the RF-KIT kit are skipped
  res = await rig.sync.execute('a1', { type: 'power.on' });
  assert.equal(res.phase, OUTCOME.CONFIRMED);
  assert.deepEqual(types(rig.drivers.a1), ['power.off', 'power.on']);
  assert.deepEqual(types(rig.drivers.a2), ['power.off']);
  assert.deepEqual(types(rig.drivers.kit), []);
  assert.deepEqual(types(rig.drivers.kit2), ['power.off', 'power.on']);
  // addressed at an amplifier without power.on: its own honest refusal, nothing synced
  res = await rig.sync.execute('a2', { type: 'power.on' });
  assert.equal(res.phase, OUTCOME.NOT_SUPPORTED);
  assert.equal(rig.drivers.a1.executed.length, 2);
});

test('powerlevel.next steps the target; the other amplifiers are set to the level it ended up at', async () => {
  const { drivers, sync } = makeRig();
  sync.setEnabled(true);
  drivers.a1.emitState({ powerLevel: 'LOW' });
  drivers.a2.emitState({ powerLevel: 'MID' });
  // the amplifier reports its new level (HIGH) in the state: the others get exactly that level
  drivers.a1.plan.push(() => {
    drivers.a1.emitState({ powerLevel: 'HIGH' });
    return result(OUTCOME.CONFIRMED);
  });
  let res = await sync.execute('a1', { type: 'powerlevel.next' });
  assert.equal(res.phase, OUTCOME.CONFIRMED);
  assert.deepEqual(drivers.a1.executed, [{ type: 'powerlevel.next' }]);
  assert.deepEqual(drivers.a2.executed, [{ type: 'powerlevel.set', level: 'HIGH' }]);

  // no state change reported: the next level of the capability list is used; a2 is at LOW already
  drivers.a1.executed.length = 0;
  drivers.a2.executed.length = 0;
  drivers.a1.emitState({ powerLevel: 'HIGH' });
  drivers.a2.emitState({ powerLevel: 'LOW' });
  res = await sync.execute('a1', { type: 'powerlevel.next' });
  assert.equal(res.phase, OUTCOME.CONFIRMED);
  assert.deepEqual(drivers.a1.executed, [{ type: 'powerlevel.next' }]);
  assert.deepEqual(drivers.a2.executed, []); // LOW is the wrap-around level after HIGH

  // the other amplifier is already at the level the step lands on: nothing is sent to it
  drivers.a1.executed.length = 0;
  drivers.a2.executed.length = 0;
  drivers.a1.emitState({ powerLevel: 'LOW' });
  drivers.a2.emitState({ powerLevel: 'MID' });
  res = await sync.execute('a1', { type: 'powerlevel.next' });
  assert.equal(res.phase, OUTCOME.CONFIRMED);
  assert.deepEqual(drivers.a2.executed, []); // a1 did not report, next from LOW is MID: a2 is there
});

test('powerlevel.next with an unknown level is not guessed; a failed step changes nothing else', async () => {
  const { drivers, sync, logs } = makeRig();
  sync.setEnabled(true);
  // no state at all: the resulting level is unknown -> the other amplifier is left alone
  let res = await sync.execute('a1', { type: 'powerlevel.next' });
  assert.equal(res.phase, OUTCOME.CONFIRMED);
  assert.deepEqual(drivers.a2.executed, []);
  assert.ok(logs.some((m) => /power level of a1 is unknown/.test(m)));
  // the step itself fails: no sync
  drivers.a1.emitState({ powerLevel: 'LOW' });
  drivers.a1.plan.push(result(OUTCOME.UNKNOWN, { reason: 'no status' }));
  res = await sync.execute('a1', { type: 'powerlevel.next' });
  assert.equal(res.phase, OUTCOME.UNKNOWN);
  assert.deepEqual(drivers.a2.executed, []);
});

test('a failure of one amplifier comes back with its id; accepted-only stays accepted', async () => {
  const { drivers, sync } = makeRig();
  sync.setEnabled(true);
  drivers.a2.plan.push(result(OUTCOME.UNKNOWN, { reason: 'no answer' }));
  let res = await sync.execute('a1', { type: 'operate.set', operate: true });
  assert.equal(res.phase, OUTCOME.UNKNOWN);
  assert.equal(res.reason, 'a2: no answer');
  drivers.a1.plan.push(result(OUTCOME.ACCEPTED));
  drivers.a2.plan.push(result(OUTCOME.ACCEPTED));
  res = await sync.execute('a1', { type: 'operate.set', operate: false });
  assert.equal(res.phase, OUTCOME.ACCEPTED);
  assert.equal(combineOutcomes([result(OUTCOME.FAILED), result(OUTCOME.FAILED, { reason: 'x' })], ['a', 'b']).reason, 'b: x');
  const single = result(OUTCOME.CONFIRMED);
  assert.equal(combineOutcomes([single], ['a']), single);
});

test('commands that are not synced stay on the addressed amplifier in combiner mode', async () => {
  const { drivers, sync } = makeRig();
  sync.setEnabled(true);
  const res = await sync.execute('a1', { type: 'band.step', direction: 'up' });
  assert.equal(res.phase, OUTCOME.CONFIRMED);
  assert.deepEqual(drivers.a1.executed, [{ type: 'band.step', direction: 'up' }]);
  assert.deepEqual(drivers.a2.executed, []);
});

test('combiner sync answers like the router without amplifiers, unknown targets and invalid commands', async () => {
  const empty = makeRig([]);
  let res = await empty.sync.execute(null, { type: 'operate.set', operate: true });
  assert.equal(res.phase, OUTCOME.FAILED);
  assert.equal(res.reason, 'no amplifier configured');
  const { sync, logs } = makeRig();
  sync.setEnabled(true);
  res = await sync.execute('nope', { type: 'operate.set', operate: true });
  assert.equal(res.phase, OUTCOME.FAILED);
  assert.match(res.reason, /unknown amplifier: nope/);
  res = await sync.execute('a1', { type: 'no.such.command' });
  assert.equal(res.phase, OUTCOME.FAILED);
  assert.match(res.reason, /unknown command type/);
  // an id in the participant list that the router does not know is skipped, not a crash
  const rig = makeRig(['a1']);
  const withGhost = new CombinerSync({ router: rig.router, amplifierIds: ['a1', 'ghost'], log: () => {} });
  withGhost.setEnabled(true);
  assert.equal((await withGhost.execute('a1', { type: 'operate.set', operate: true })).phase, OUTCOME.CONFIRMED);
  // a failing onChange is logged, the switch still flips
  const broken = new CombinerSync({
    router: rig.router, amplifierIds: ['a1', 'ghost'], log: (m) => logs.push(m),
    onChange: () => { throw new Error('boom'); },
  });
  assert.deepEqual(broken.setEnabled(true), { enabled: true });
  assert.ok(logs.some((m) => /combiner: onChange failed: boom/.test(m)));
});
