'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { RfkitDriver, capabilitiesFor, MODEL } = require('../src/drivers/rfkit/RfkitDriver');
const { RfkitSimulator } = require('../src/drivers/rfkit/RfkitSimulator');
const { LINK, MODE } = require('../src/core/model/state');
const { OUTCOME } = require('../src/core/model/outcomes');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Polls until the predicate holds (or fails after the timeout). */
async function until(predicate, timeoutMs = 2000, label = 'condition') {
  const start = Date.now();
  for (;;) {
    if (predicate()) return;
    if (Date.now() - start > timeoutMs) throw new Error(`timeout waiting for ${label}`);
    await sleep(5);
  }
}

/** Driver over a simulated RF-KIT device (short poll and reconnect times for the tests). */
function makeDriver({ sim = null, request = null, ...options } = {}) {
  const device = sim || new RfkitSimulator();
  const logs = [];
  const driver = new RfkitDriver({
    request: request || device.request, pollIntervalMs: 10, reconnectMs: 20, requestTimeoutMs: 200,
    log: (m) => logs.push(m), ...options,
  });
  const states = [];
  const links = [];
  driver.on('state', (s) => states.push(s));
  driver.on('link', (l) => links.push(l));
  return { sim: device, driver, states, links, logs, last: () => states[states.length - 1] };
}

async function connected(options = {}) {
  const rig = makeDriver(options);
  await rig.driver.start();
  await until(() => rig.driver.link === LINK.CONNECTED, 2000, 'link up');
  await until(() => rig.states.length > 0, 2000, 'first state');
  return rig;
}

/** Request function with a scripted override; an override returning undefined falls through to the simulator. */
function withOverride(sim, override) {
  return async (options) => {
    const scripted = await override(options);
    if (scripted !== undefined) return scripted;
    return sim.handle(options);
  };
}

const json = (status, value) => ({ status, body: JSON.stringify(value) });

test('capabilities of the RF2K-S: operate, antennas, error reset; tune only with the modified server', () => {
  const stock = capabilitiesFor();
  assert.equal(stock.operate, true);
  assert.deepEqual(stock.bands, []);
  assert.equal(stock.antennas, 4);
  assert.equal(stock.inputs, 1);
  assert.deepEqual(stock.powerLevels, []);
  assert.equal(stock.tune, false);
  assert.equal(stock.manualTune, false);
  assert.equal(stock.powerOff, false);
  assert.equal(stock.powerOn, false);
  assert.equal(stock.errorReset, true);
  assert.equal(capabilitiesFor({ allowTune: true }).tune, true);
  assert.equal(MODEL, 'RF2K-S');
});

test('start connects through GET /info and fills the generic state from the readings', async () => {
  const rig = await connected();
  try {
    assert.deepEqual(rig.links, [LINK.CONNECTED]);
    const state = rig.last();
    assert.equal(state.model, 'RF2K-S');
    assert.equal(state.mode, MODE.STANDBY);
    assert.equal(state.transmitting, false);
    assert.equal(state.bandMetres, 20);
    assert.equal(state.frequencyHz, 14200000);
    assert.equal(state.antenna, 1);
    assert.equal(state.atu, 'on');
    assert.equal(state.outputWatts, 0);
    assert.equal(state.swrAntenna, null); // no RF: the SWR reading is meter noise
    assert.equal(state.supplyVolts, 48.2);
    assert.equal(state.supplyAmps, 21.4);
    assert.equal(state.temperatures.upperC, 31.5);
    assert.deepEqual(state.warnings, []);
    assert.deepEqual(state.alarms, []);
    assert.equal(state.faultText, null);
    const paths = rig.sim.requests.map((r) => `${r.method} ${r.path}`);
    assert.ok(paths.includes('GET /info'));
    assert.ok(paths.includes('GET /power'));
    assert.ok(paths.includes('GET /data'));
    assert.ok(paths.includes('GET /operate-mode'));
    assert.ok(paths.includes('GET /antennas'));
    assert.ok(paths.includes('GET /tuner'));
    assert.ok(paths.includes('GET /operational-interface'));
  } finally {
    await rig.driver.stop();
  }
});

test('the poll follows the readings: RF means transmitting, SWR is reported, changes arrive as states', async () => {
  const rig = await connected();
  try {
    rig.sim.state.forward = 600;
    rig.sim.state.swr = 1.4;
    await until(() => rig.last().outputWatts === 600, 2000, 'forward power');
    assert.equal(rig.last().transmitting, true);
    assert.equal(rig.last().swrAntenna, 1.4);
    rig.sim.state.tunerMode = 'BYPASS';
    await until(() => rig.last().atu === 'bypass', 2000, 'bypass');
    rig.sim.state.band = 40;
    rig.sim.state.frequencyHz = 7100000;
    await until(() => rig.last().bandMetres === 40 && rig.last().frequencyHz === 7100000, 2000, 'band change');
  } finally {
    await rig.driver.stop();
  }
});

test('operate.set writes and reads back; a refusal, a read-back problem and a dead link are answered honestly', async () => {
  const rig = await connected();
  try {
    let res = await rig.driver.execute({ type: 'operate.set', operate: true });
    assert.equal(res.phase, OUTCOME.CONFIRMED);
    assert.equal(rig.sim.state.operateMode, 'OPERATE');
    assert.equal(rig.last().mode, MODE.OPERATE);
    res = await rig.driver.execute({ type: 'operate.set', operate: false });
    assert.equal(res.phase, OUTCOME.CONFIRMED);
    assert.equal(rig.sim.state.operateMode, 'STANDBY');
  } finally {
    await rig.driver.stop();
  }
  // the amplifier refuses with its own words (409)
  const refused = await connected({
    request: withOverride(new RfkitSimulator(), (o) => (o.method === 'PUT' && o.path === '/operate-mode'
      ? json(409, { status: 'error', reason: 'busy\nnow' }) : undefined)),
  });
  let res = await refused.driver.execute({ type: 'operate.set', operate: true });
  assert.equal(res.phase, OUTCOME.FAILED);
  assert.equal(res.reason, 'operate mode refused: busy now');
  await refused.driver.stop();
  // an error status without the amplifier's JSON words
  const plain = await connected({
    request: withOverride(new RfkitSimulator(), (o) => (o.method === 'PUT' && o.path === '/operate-mode'
      ? { status: 500, body: '' } : undefined)),
  });
  res = await plain.driver.execute({ type: 'operate.set', operate: true });
  assert.equal(res.phase, OUTCOME.FAILED);
  assert.equal(res.reason, 'operate mode refused: HTTP 500');
  await plain.driver.stop();
  // the write is accepted but the read-back still shows the old mode
  const stale = await connected({
    request: withOverride(new RfkitSimulator(), (o) => (o.method === 'GET' && o.path === '/operate-mode'
      ? json(200, { operate_mode: 'STANDBY' }) : undefined)),
  });
  res = await stale.driver.execute({ type: 'operate.set', operate: true });
  assert.equal(res.phase, OUTCOME.UNKNOWN);
  assert.match(res.reason, /still reports STANDBY/);
  await stale.driver.stop();
  // the write fails at the transport
  const dead = await connected({
    request: withOverride(new RfkitSimulator(), (o) => {
      if (o.method === 'PUT') throw new Error('socket hang up');
      return undefined;
    }),
  });
  res = await dead.driver.execute({ type: 'operate.set', operate: true });
  assert.equal(res.phase, OUTCOME.FAILED);
  assert.equal(res.reason, 'socket hang up');
  await dead.driver.stop();
});

test('antenna.set confirms through the antenna list; disabled, out-of-range and lying read-backs are answered honestly', async () => {
  const rig = await connected();
  try {
    let res = await rig.driver.execute({ type: 'antenna.set', antenna: 3 });
    assert.equal(res.phase, OUTCOME.CONFIRMED);
    assert.equal(rig.last().antenna, 3);
    res = await rig.driver.execute({ type: 'antenna.set', antenna: 4 }); // disabled on the amplifier
    assert.equal(res.phase, OUTCOME.FAILED);
    assert.equal(res.reason, 'antenna 4 refused: antenna is disabled');
    res = await rig.driver.execute({ type: 'antenna.set', antenna: 9 }); // never reaches the wire
    assert.equal(res.phase, OUTCOME.FAILED);
    assert.match(res.reason, /antenna 9 cannot exist/);
    assert.equal(rig.sim.requests.some((r) => r.method === 'PUT' && String(r.body).includes('"number":9')), false);
  } finally {
    await rig.driver.stop();
  }
  // the write is accepted but the antenna list still shows the old one
  const stale = await connected({
    request: withOverride(new RfkitSimulator(), (o) => (o.method === 'GET' && o.path === '/antennas'
      ? json(200, { antennas: [{ type: 'INTERNAL', number: 1, state: 'ACTIVE' }, { type: 'INTERNAL', number: 2, state: 'AVAILABLE' }] })
      : undefined)),
  });
  let res = await stale.driver.execute({ type: 'antenna.set', antenna: 2 });
  assert.equal(res.phase, OUTCOME.UNKNOWN);
  assert.equal(res.reason, 'the active antenna did not change');
  await stale.driver.stop();
  // the write fails at the transport
  const dead = await connected({
    request: withOverride(new RfkitSimulator(), (o) => {
      if (o.method === 'PUT') throw new Error('reset by peer');
      return undefined;
    }),
  });
  res = await dead.driver.execute({ type: 'antenna.set', antenna: 2 });
  assert.equal(res.phase, OUTCOME.FAILED);
  assert.equal(res.reason, 'reset by peer');
  await dead.driver.stop();
});

test('tune.start needs the modified REST server: capability, accepted, 405 and other failures', async () => {
  const stock = await connected();
  let res = await stock.driver.execute({ type: 'tune.start' });
  assert.equal(res.phase, OUTCOME.NOT_SUPPORTED);
  assert.match(res.reason, /modified REST server/);
  assert.equal(stock.sim.requests.some((r) => r.method === 'PUT' && r.path === '/tuner'), false);
  // allowTune on a stock amplifier: the server answers 405 -> honest failure
  stock.driver.allowTune = true;
  res = await stock.driver.execute({ type: 'tune.start' });
  assert.equal(res.phase, OUTCOME.FAILED);
  assert.match(res.reason, /no tune route/);
  await stock.driver.stop();
  // modified server: accepted (the /tuner read-back then shows TUNING)
  const modified = await connected({ sim: new RfkitSimulator({ modifiedServer: true }), allowTune: true });
  res = await modified.driver.execute({ type: 'tune.start' });
  assert.equal(res.phase, OUTCOME.ACCEPTED);
  assert.equal(modified.sim.state.tunerMode, 'AUTO_TUNING_FROM_AUTO');
  await modified.driver.stop();
  // other error statuses carry the amplifier's reason
  const failingSim = new RfkitSimulator({ modifiedServer: true });
  const failing = await connected({
    sim: failingSim,
    allowTune: true,
    request: withOverride(failingSim, (o) => (o.method === 'PUT' && o.path === '/tuner'
      ? json(500, { status: 'error', reason: 'busy' }) : undefined)),
  });
  res = await failing.driver.execute({ type: 'tune.start' });
  assert.equal(res.phase, OUTCOME.FAILED);
  assert.equal(res.reason, 'tune refused: busy');
  await failing.driver.stop();
  // transport failure
  const deadSim = new RfkitSimulator({ modifiedServer: true });
  const dead = await connected({
    sim: deadSim,
    allowTune: true,
    request: withOverride(deadSim, (o) => {
      if (o.method === 'PUT') throw new Error('no route to host');
      return undefined;
    }),
  });
  res = await dead.driver.execute({ type: 'tune.start' });
  assert.equal(res.phase, OUTCOME.FAILED);
  assert.equal(res.reason, 'no route to host');
  await dead.driver.stop();
});

test('error.reset confirms when the fault text is gone; a standing fault and a refusal are answered honestly', async () => {
  const rig = await connected();
  try {
    rig.sim.fault('High SWR');
    rig.sim.state.interfaceError = 'CAT link down';
    await until(() => rig.last().faultText === 'High SWR - CAT link down', 2000, 'fault text');
    assert.deepEqual(rig.last().alarms, ['amplifier-protection']);
    const res = await rig.driver.execute({ type: 'error.reset' });
    assert.equal(res.phase, OUTCOME.CONFIRMED);
    assert.equal(rig.last().faultText, null);
    assert.deepEqual(rig.last().alarms, []);
  } finally {
    await rig.driver.stop();
  }
  // the reset is accepted but the amplifier still reports the fault
  const stuckSim = new RfkitSimulator();
  stuckSim.fault('Overheating');
  const stuck = await connected({
    sim: stuckSim,
    request: withOverride(stuckSim, (o) => (o.method === 'POST' ? { status: 200, body: '' } : undefined)),
  });
  let res = await stuck.driver.execute({ type: 'error.reset' });
  assert.equal(res.phase, OUTCOME.UNKNOWN);
  assert.match(res.reason, /still reports: Overheating/);
  await stuck.driver.stop();
  // the amplifier refuses the reset
  const refusedSim = new RfkitSimulator();
  const refused = await connected({
    sim: refusedSim,
    request: withOverride(refusedSim, (o) => (o.method === 'POST'
      ? json(409, { status: 'error', reason: 'nothing to reset' }) : undefined)),
  });
  res = await refused.driver.execute({ type: 'error.reset' });
  assert.equal(res.phase, OUTCOME.FAILED);
  assert.equal(res.reason, 'error reset refused: nothing to reset');
  await refused.driver.stop();
  // transport failure on the reset
  const deadSim = new RfkitSimulator();
  const dead = await connected({
    sim: deadSim,
    request: withOverride(deadSim, (o) => {
      if (o.method === 'POST') throw new Error('broken pipe');
      return undefined;
    }),
  });
  res = await dead.driver.execute({ type: 'error.reset' });
  assert.equal(res.phase, OUTCOME.FAILED);
  assert.equal(res.reason, 'broken pipe');
  await dead.driver.stop();
});

test('read-back failures answer UNKNOWN with the reason (HTTP error or transport failure)', async () => {
  // operate read-back: HTTP error status
  let sim = new RfkitSimulator();
  let rig = await connected({ sim, request: withOverride(sim, (o) => (o.method === 'GET' && o.path === '/operate-mode'
    ? { status: 500, body: '' } : undefined)) });
  let res = await rig.driver.execute({ type: 'operate.set', operate: true });
  assert.equal(res.phase, OUTCOME.UNKNOWN);
  assert.equal(res.reason, 'operate mode read-back failed (HTTP 500)');
  await rig.driver.stop();
  // operate read-back: transport failure
  sim = new RfkitSimulator();
  rig = await connected({ sim, request: withOverride(sim, (o) => {
    if (o.method === 'GET' && o.path === '/operate-mode') throw new Error('read failed');
    return undefined;
  }) });
  res = await rig.driver.execute({ type: 'operate.set', operate: true });
  assert.equal(res.phase, OUTCOME.UNKNOWN);
  assert.equal(res.reason, 'operate mode read-back failed: read failed');
  await rig.driver.stop();
  // antenna read-back: HTTP error status and transport failure
  sim = new RfkitSimulator();
  rig = await connected({ sim, request: withOverride(sim, (o) => (o.method === 'GET' && o.path === '/antennas'
    ? { status: 500, body: '' } : undefined)) });
  res = await rig.driver.execute({ type: 'antenna.set', antenna: 2 });
  assert.equal(res.phase, OUTCOME.UNKNOWN);
  assert.equal(res.reason, 'antenna read-back failed (HTTP 500)');
  await rig.driver.stop();
  sim = new RfkitSimulator();
  rig = await connected({ sim, request: withOverride(sim, (o) => {
    if (o.method === 'GET' && o.path === '/antennas') throw new Error('list failed');
    return undefined;
  }) });
  res = await rig.driver.execute({ type: 'antenna.set', antenna: 2 });
  assert.equal(res.phase, OUTCOME.UNKNOWN);
  assert.equal(res.reason, 'antenna read-back failed: list failed');
  await rig.driver.stop();
  // reset read-back: HTTP error status and transport failure
  sim = new RfkitSimulator();
  rig = await connected({ sim, request: withOverride(sim, (o) => (o.method === 'GET' && o.path === '/data'
    ? { status: 500, body: '' } : undefined)) });
  res = await rig.driver.execute({ type: 'error.reset' });
  assert.equal(res.phase, OUTCOME.UNKNOWN);
  assert.equal(res.reason, 'status read-back failed (HTTP 500)');
  await rig.driver.stop();
  sim = new RfkitSimulator();
  rig = await connected({ sim, request: withOverride(sim, (o) => {
    if (o.method === 'GET' && o.path === '/data') throw new Error('data failed');
    return undefined;
  }) });
  res = await rig.driver.execute({ type: 'error.reset' });
  assert.equal(res.phase, OUTCOME.UNKNOWN);
  assert.equal(res.reason, 'status read-back failed: data failed');
  await rig.driver.stop();
});

test('three transport failures mark the link down and drop the readings; the link comes back with the device', async () => {
  const rig = await connected();
  try {
    rig.sim.offline = true;
    await until(() => rig.driver.link === LINK.DISCONNECTED, 2000, 'link down');
    assert.ok(rig.logs.some((m) => /3 failed requests in a row - link down/.test(m)));
    await until(() => rig.last() && rig.last().mode === MODE.UNKNOWN && rig.last().bandMetres === null, 2000, 'cleared state');
    rig.sim.offline = false;
    await until(() => rig.driver.link === LINK.CONNECTED, 2000, 'link up again');
    await until(() => rig.last().mode === MODE.STANDBY && rig.last().bandMetres === 20, 2000, 'state back');
  } finally {
    await rig.driver.stop();
  }
});

test('HTTP error statuses are the device answering: the link stays and the last reading stays', async () => {
  const sim = new RfkitSimulator();
  let breakIt = false;
  const rig = await connected({
    sim,
    request: withOverride(sim, (o) => {
      if (!breakIt) return undefined;
      if (o.method === 'GET' && o.path === '/power') return { status: 500, body: '' };
      if (o.method === 'GET' && o.path === '/data') return { status: 200, body: '<html>not json</html>' };
      return undefined;
    }),
  });
  try {
    rig.sim.state.forward = 300;
    await until(() => rig.last().outputWatts === 300, 2000, 'forward power');
    breakIt = true;
    await sleep(60); // several poll ticks with broken answers
    assert.equal(rig.driver.link, LINK.CONNECTED);
    assert.equal(rig.driver.failures, 0);
    assert.equal(rig.last().outputWatts, 300); // the last good reading is kept
    assert.equal(rig.last().bandMetres, 20);
  } finally {
    await rig.driver.stop();
  }
});

test('a poll round is skipped while a command is in flight (no growing backlog)', async () => {
  const sim = new RfkitSimulator();
  let slow = false;
  const rig = await connected({
    sim,
    request: withOverride(sim, async (o) => {
      if (slow && o.method === 'PUT') await sleep(45); // the write takes longer than several poll ticks
      return undefined;
    }),
  });
  try {
    const countPower = () => rig.sim.requests.filter((r) => r.method === 'GET' && r.path === '/power').length;
    slow = true;
    const before = countPower();
    const pending = rig.driver.execute({ type: 'operate.set', operate: true });
    await sleep(25);
    assert.equal(countPower(), before); // the ticks saw the queue busy and queued no poll round
    assert.equal((await pending).phase, OUTCOME.CONFIRMED);
    await until(() => countPower() > before, 2000, 'polls resume');
  } finally {
    await rig.driver.stop();
  }
});

test('unknown commands are refused; stop() goes down and clears the state; start() twice is harmless', async () => {
  const rig = await connected();
  try {
    const res = await rig.driver.execute({ type: 'band.step', direction: 'up' });
    assert.equal(res.phase, OUTCOME.NOT_SUPPORTED);
    assert.equal(res.reason, 'RF2K-S does not support band.step');
  } catch (e) {
    await rig.driver.stop();
    throw e;
  }
  await rig.driver.stop();
  assert.equal(rig.driver.link, LINK.DISCONNECTED);
  assert.deepEqual(rig.links, [LINK.CONNECTED, LINK.DISCONNECTED]);
  assert.equal(rig.last().mode, MODE.UNKNOWN);
  assert.equal(rig.last().bandMetres, null);
  await rig.driver.stop(); // harmless: already stopped
  await rig.driver.start();
  await rig.driver.start(); // already started: no second connect
  await until(() => rig.driver.link === LINK.CONNECTED, 2000, 'restart');
  await rig.driver.stop();
  assert.equal(rig.driver.started, false);
});

test('a non-RF-KIT answer on /info does not half-connect; the driver retries until the device answers', async () => {
  const sim = new RfkitSimulator();
  let ready = false;
  const rig = makeDriver({
    sim,
    request: withOverride(sim, (o) => (o.path === '/info' && !ready ? { status: 404, body: 'not found' } : undefined)),
  });
  try {
    await rig.driver.start();
    await sleep(60);
    assert.equal(rig.driver.link, LINK.DISCONNECTED);
    assert.deepEqual(rig.links, []);
    assert.equal(rig.sim.requests.some((r) => r.path === '/power'), false); // no polling while not connected
    ready = true;
    await until(() => rig.driver.link === LINK.CONNECTED, 2000, 'connect after retry');
    await until(() => rig.last() && rig.last().mode === MODE.STANDBY, 2000, 'state');
  } finally {
    await rig.driver.stop();
  }
});
