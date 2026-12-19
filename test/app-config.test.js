'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { createApp } = require('../src/app/App');
const { MemoryStore } = require('../src/adapters/JsonFileStore');
const { SpeSimulator } = require('../src/drivers/spe-expert/SpeSimulator');
const { RfkitSimulator } = require('../src/drivers/rfkit/RfkitSimulator');
const { waitState } = require('./pgxl-helpers');

/** SerialPort class that connects each COM port to a simulator behind it. */
function wiredPortClass(sims) {
  return class FakeSerialPort extends EventEmitter {
    constructor(options) {
      super();
      this.sim = sims[options.path] || null;
      if (this.sim) this.sim.on('data', (chunk) => this.emit('data', chunk));
    }

    open(cb) {
      cb(null);
    }

    write(buffer, cb) {
      if (this.sim) this.sim.write(buffer);
      cb(null);
    }

    set(settings, cb) {
      // DTR/RTS control lines go to the simulator (its remote-on wake-up)
      if (this.sim && settings) {
        for (const [line, level] of Object.entries(settings)) this.sim.setLine(line, Boolean(level));
      }
      cb(null);
    }

    close(cb) {
      cb(null);
    }
  };
}

const TWO_AMPS = {
  schemaVersion: 2,
  amplifiers: [
    { id: 'spe1', name: 'One', kind: 'spe-serial', path: 'COM3', model: '2K-FA', pgxlPort: 0 },
    { id: 'spe2', name: 'Two', kind: 'spe-serial', path: 'COM4', model: '2K-FA', pgxlPort: 0 },
  ],
  pgxl: { enabled: true, host: '127.0.0.1' },
};

/** Polls a predicate until it holds (test helper). */
async function until(predicate, timeoutMs = 4000, label = 'condition') {
  const start = Date.now();
  for (;;) {
    if (predicate()) return;
    if (Date.now() - start > timeoutMs) throw new Error(`timeout waiting for ${label}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

/** A currently free TCP port on 127.0.0.1 (for fixed PGXL ports in a test). */
function freePort() {
  return new Promise((resolve, reject) => {
    const server = require('node:net').createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

function post(base, command, amplifierId = null) {
  const url = amplifierId ? `${base}/api/v1/commands?amplifier=${amplifierId}` : `${base}/api/v1/commands`;
  return fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(command),
  }).then((res) => res.json());
}

function putCombiner(base, enabled) {
  return fetch(`${base}/api/v1/combiner`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ enabled }),
  });
}

test('first start scans the serial ports, writes the config (one PGXL port each) and keeps two amplifiers on their own', async () => {
  const sims = { COM3: new SpeSimulator(), COM4: new SpeSimulator() };
  const store = new MemoryStore();
  const app = createApp({
    log: () => {},
    store,
    serialPortClass: wiredPortClass(sims),
    serialPortLister: async () => [{ path: 'COM3' }, { path: 'COM4' }, { path: 'COM9' }],
    retryMs: 50,
  });
  const info = await app.start({ port: 0 });
  try {
    const saved = store.read('config.json');
    assert.equal(saved.amplifiers.length, 2);
    assert.deepEqual(saved.amplifiers.map((a) => a.path), ['COM3', 'COM4']);
    assert.equal(saved.amplifiers[0].model, '2K-FA');
    assert.deepEqual(saved.amplifiers.map((a) => a.pgxlPort), [9008, 9009]); // one PGXL port per amplifier
    assert.deepEqual(saved.pgxl, { enabled: true, host: '127.0.0.1' });
    assert.equal(saved.combiner, false); // the combiner switch starts off
    assert.equal('combined' in saved, false); // the old always-synced mode is gone
    // the listeners themselves only when 9008 / 9009 were free (a running Paxx may hold them)
    if (info.pgxlEndpoints.length === 2) {
      assert.deepEqual(info.pgxlEndpoints.map((e) => [e.port, e.target]), [[9008, 'spe1'], [9009, 'spe2']]);
    }

    const state = await waitState(info.url, (b) => b.link === 'connected' && b.amplifiers.length === 2
      && b.amplifiers.every((a) => a.link === 'connected'));
    assert.equal(state.amplifierId, 'spe1'); // the first amplifier is the default target
    assert.deepEqual(state.amplifiers.map((a) => [a.id, a.name, a.detail]), [
      ['spe1', 'SPE 2K-FA (COM3)', 'COM3'],
      ['spe2', 'SPE 2K-FA (COM4)', 'COM4'],
    ]);
    assert.equal(state.amplifiers[0].state.model, '2K-FA');
    assert.equal(state.amplifiers[0].state.powerLevel, 'LOW');
    assert.equal(typeof state.amplifiers[0].state.temperatures.upperC, 'number');
    assert.equal(state.combiner.enabled, false);

    // without combiner mode a command without ?amplifier= acts on the default amplifier only
    const outcome = await post(info.url, { type: 'operate.set', operate: true });
    assert.equal(outcome.phase, 'confirmed');
    assert.match(outcome.id, /^c\d+$/);
    assert.equal(sims.COM3.amp.mode, 'O');
    assert.equal(sims.COM4.amp.mode, 'S');
    // and the power level is chosen per amplifier (?amplifier=spe2): only that one changes
    assert.equal((await post(info.url, { type: 'powerlevel.set', level: 'HIGH' }, 'spe2')).phase, 'confirmed');
    assert.equal(sims.COM3.amp.level, 'L');
    assert.equal(sims.COM4.amp.level, 'H');

    // Combiner mode: operate/standby and power level act on every amplifier (the clicked level wins)
    assert.deepEqual(await (await putCombiner(info.url, true)).json(), { combiner: { enabled: true } });
    assert.equal(store.read('config.json').combiner, true); // the switch is saved with the config
    const on = await waitState(info.url, (b) => b.combiner.enabled === true);
    assert.deepEqual(on.combiner, { enabled: true });
    assert.equal((await post(info.url, { type: 'operate.set', operate: false })).phase, 'confirmed');
    assert.equal(sims.COM3.amp.mode, 'S');
    assert.equal(sims.COM4.amp.mode, 'S');
    assert.equal((await post(info.url, { type: 'operate.set', operate: true }, 'spe2')).phase, 'confirmed');
    assert.equal(sims.COM3.amp.mode, 'O');
    assert.equal(sims.COM4.amp.mode, 'O');
    assert.equal((await post(info.url, { type: 'powerlevel.set', level: 'HIGH' }, 'spe2')).phase, 'confirmed');
    assert.equal(sims.COM3.amp.level, 'H');
    assert.equal(sims.COM4.amp.level, 'H');
    assert.equal((await post(info.url, { type: 'powerlevel.set', level: 'LOW' })).phase, 'confirmed');
    assert.equal(sims.COM3.amp.level, 'L');
    assert.equal(sims.COM4.amp.level, 'L');
    const synced = await waitState(info.url, (b) => b.amplifiers.every((a) => a.state.powerLevel === 'LOW'
      && a.state.mode === 'operate'));
    assert.equal(synced.amplifiers.length, 2);
    // a command that is not synced (band) stays on the addressed amplifier in combiner mode
    assert.equal((await post(info.url, { type: 'band.step', direction: 'up' }, 'spe1')).phase, 'confirmed');
    const afterBand = await waitState(info.url, (b) => b.amplifiers[0].state.bandMetres === 80);
    assert.equal(afterBand.amplifiers[1].state.bandMetres, 160);

    // Combiner mode off again: back to per-amplifier operation
    assert.deepEqual(await (await putCombiner(info.url, false)).json(), { combiner: { enabled: false } });
    assert.equal(store.read('config.json').combiner, false);
    assert.equal((await post(info.url, { type: 'operate.set', operate: false }, 'spe2')).phase, 'confirmed');
    assert.equal(sims.COM3.amp.mode, 'O');
    assert.equal(sims.COM4.amp.mode, 'S');
  } finally {
    await app.close();
  }
});

test('combiner mode is saved: it is on again after a restart and one PGXL port serves the group', async () => {
  const sims = { COM3: new SpeSimulator(), COM4: new SpeSimulator() };
  const store = new MemoryStore({ 'config.json': TWO_AMPS });
  const make = () => createApp({
    log: () => {},
    store,
    serialPortClass: wiredPortClass(sims),
    serialPortLister: async () => [],
    retryMs: 50,
  });
  let app = make();
  let info = await app.start({ port: 0 });
  try {
    await waitState(info.url, (b) => b.link === 'connected' && b.amplifiers.length === 2);
    assert.equal((await putCombiner(info.url, true)).status, 200);
    assert.equal(store.read('config.json').combiner, true);
  } finally {
    await app.close();
  }
  app = make();
  info = await app.start({ port: 0 });
  try {
    // on again after the restart, without touching the switch
    const state = await waitState(info.url, (b) => b.link === 'connected' && b.amplifiers.length === 2);
    assert.equal(state.combiner.enabled, true);
    // and the PGXL side follows: one endpoint for the group, bound to the first amplifier's port entry
    const cfg = await (await fetch(`${info.url}/api/v1/config`)).json();
    assert.deepEqual(cfg.pgxl.map((e) => e.target), ['combined']);
    // operate is in step right away, a second switch-off is saved as well
    assert.equal((await post(info.url, { type: 'operate.set', operate: true }, 'spe2')).phase, 'confirmed');
    assert.equal(sims.COM3.amp.mode, 'O');
    assert.equal(sims.COM4.amp.mode, 'O');
    await putCombiner(info.url, false);
    assert.equal(store.read('config.json').combiner, false);
  } finally {
    await app.close();
  }
});

test('the group PGXL endpoint listens on the FIRST amplifier port; the others are closed while combiner mode is on', async () => {
  const sims = { COM3: new SpeSimulator(), COM4: new SpeSimulator() };
  const firstPort = await freePort();
  const secondPort = await freePort();
  const config = {
    schemaVersion: 2,
    amplifiers: [
      { id: 'spe1', name: 'One', kind: 'spe-serial', path: 'COM3', model: '2K-FA', pgxlPort: firstPort },
      { id: 'spe2', name: 'Two', kind: 'spe-serial', path: 'COM4', model: '2K-FA', pgxlPort: secondPort },
    ],
    combiner: false,
    pgxl: { enabled: true, host: '127.0.0.1' },
  };
  const store = new MemoryStore({ 'config.json': config });
  const app = createApp({
    log: () => {}, store, serialPortClass: wiredPortClass(sims), serialPortLister: async () => [], retryMs: 50,
  });
  const info = await app.start({ port: 0 });
  try {
    await waitState(info.url, (b) => b.link === 'connected' && b.amplifiers.length === 2);
    const before = (await (await fetch(`${info.url}/api/v1/config`)).json()).pgxl;
    assert.deepEqual(before.map((e) => [e.target, e.port]), [['spe1', firstPort], ['spe2', secondPort]]);
    await putCombiner(info.url, true);
    const during = (await (await fetch(`${info.url}/api/v1/config`)).json()).pgxl;
    assert.deepEqual(during.map((e) => [e.target, e.port]), [['combined', firstPort]]); // the second port is closed
    await putCombiner(info.url, false);
    const after = (await (await fetch(`${info.url}/api/v1/config`)).json()).pgxl;
    assert.deepEqual(after.map((e) => [e.target, e.port]), [['spe1', firstPort], ['spe2', secondPort]]);
  } finally {
    await app.close();
  }
});

test('a first start without any amplifier writes no config and scans again on the next start', async () => {
  const store = new MemoryStore();
  const logs = [];
  const app = createApp({
    log: (m) => logs.push(m),
    store,
    serialPortClass: wiredPortClass({}),
    serialPortLister: async () => [{ path: 'COM9' }],
  });
  const info = await app.start({ port: 0 });
  try {
    assert.equal(store.read('config.json'), null);
    assert.equal(app.runtime.config.amplifiers.length, 0);
    assert.equal(app.runtime.editable, true);
    assert.ok(logs.includes('first start: no amplifier found on the serial ports - scanning again on the next start'));
    const state = await (await fetch(`${info.url}/api/v1/state`)).json();
    assert.equal(state.link, 'disconnected');
    assert.equal(state.amplifierId, null);
  } finally {
    await app.close();
  }
});

test('GET/PUT /api/v1/config changes the setup live; scan, invalid configs and per-amplifier PGXL ports', async () => {
  const sims = { COM3: new SpeSimulator(), COM4: new SpeSimulator(), COM5: new SpeSimulator() };
  const store = new MemoryStore({ 'config.json': TWO_AMPS });
  const app = createApp({
    log: () => {},
    store,
    serialPortClass: wiredPortClass(sims),
    serialPortLister: async () => [{ path: 'COM3', manufacturer: 'FTDI' }, { path: 'COM4' }, { path: 'COM5' }],
    retryMs: 50,
  });
  const info = await app.start({ port: 0 });
  try {
    let state = await waitState(info.url, (b) => b.link === 'connected' && b.amplifiers.length === 2);
    assert.equal(state.amplifierId, 'spe1');
    assert.deepEqual(state.amplifiers.map((a) => [a.id, a.name]), [['spe1', 'One'], ['spe2', 'Two']]);

    const cfg = await (await fetch(`${info.url}/api/v1/config`)).json();
    assert.equal(cfg.editable, true);
    assert.equal(cfg.config.amplifiers.length, 2);
    assert.equal(cfg.config.pgxl.enabled, true);
    assert.deepEqual(cfg.ports.map((p) => p.path), ['COM3', 'COM4', 'COM5']);
    assert.equal(cfg.pgxlError, null);
    // one PGXL endpoint per amplifier (pgxlPort 0 in this test = any free port, each with its own target)
    assert.deepEqual(cfg.pgxl.map((e) => e.target), ['spe1', 'spe2']);
    assert.ok(cfg.pgxl.every((e) => Number.isInteger(e.port) && e.port > 0));

    const scan = await (await fetch(`${info.url}/api/v1/scan`, { method: 'POST' })).json();
    assert.deepEqual(scan.found.map((f) => [f.path, f.model]), [['COM3', '2K-FA'], ['COM4', '2K-FA'], ['COM5', '2K-FA']]);

    // combiner mode is a runtime switch: it survives a reconfiguration (settings saved while it is on)
    assert.deepEqual(await (await putCombiner(info.url, true)).json(), { combiner: { enabled: true } });
    await waitState(info.url, (b) => b.combiner.enabled === true);

    // add a third amplifier (COM5) and rename the second one; the PGXL endpoints follow the new list
    // (the Settings form carries the saved combiner switch, so fetch the config after turning it on)
    const fresh = await (await fetch(`${info.url}/api/v1/config`)).json();
    assert.equal(fresh.config.combiner, true);
    const next = JSON.parse(JSON.stringify(fresh.config));
    next.amplifiers[1].name = 'Two (renamed)';
    next.amplifiers.push({ id: 'spe3', name: 'Three', kind: 'spe-serial', path: 'COM5', model: '2K-FA', pgxlPort: 0 });
    const put = await fetch(`${info.url}/api/v1/config`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(next),
    });
    assert.equal(put.status, 200);
    const body = await put.json();
    assert.equal(body.config.amplifiers.length, 3);
    assert.equal(body.state.combiner.enabled, true); // still on after the reconfiguration
    assert.equal(store.read('config.json').amplifiers.length, 3);
    state = await waitState(info.url, (b) => b.amplifiers.length === 3
      && b.amplifiers.every((a) => a.link === 'connected'));
    assert.deepEqual(state.amplifiers.map((a) => [a.id, a.name]), [
      ['spe1', 'One'], ['spe2', 'Two (renamed)'], ['spe3', 'Three'],
    ]);
    // the third amplifier takes part in combiner mode too
    assert.equal((await post(info.url, { type: 'operate.set', operate: true }, 'spe3')).phase, 'confirmed');
    await waitState(info.url, (b) => b.amplifiers.every((a) => a.state.mode === 'operate'));
    // PGXL: one endpoint for the whole group while combiner mode is on
    const cfgOn = await (await fetch(`${info.url}/api/v1/config`)).json();
    assert.deepEqual(cfgOn.pgxl.map((e) => e.target), ['combined']);
    // combiner off: one endpoint per amplifier again (three now)
    await putCombiner(info.url, false);
    await waitState(info.url, (b) => b.combiner.enabled === false);
    const cfgOff = await (await fetch(`${info.url}/api/v1/config`)).json();
    assert.deepEqual(cfgOff.pgxl.map((e) => e.target), ['spe1', 'spe2', 'spe3']);

    const bad = await fetch(`${info.url}/api/v1/config`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ schemaVersion: 2, amplifiers: [{ id: 'x', kind: 'spe-serial', path: '', model: '2K-FA' }] }),
    });
    assert.equal(bad.status, 400);
    const badBody = await bad.json();
    assert.equal(badBody.error, 'invalid_config');
    assert.match(badBody.issues.join(' '), /path is required/);
    const broken = await fetch(`${info.url}/api/v1/config`, { method: 'PUT', body: '{oops' });
    assert.equal(broken.status, 400);
    assert.equal((await broken.json()).error, 'invalid_json');
  } finally {
    await app.close();
  }
});

test('an RF-KIT amplifier from the config (simulated REST device) runs next to SPE amplifiers', async () => {
  const sims = { COM3: new SpeSimulator(), COM4: new SpeSimulator() };
  const rfkit = new RfkitSimulator({ customName: 'RF2K' });
  const config = {
    schemaVersion: 2,
    amplifiers: [
      { id: 'spe1', name: 'SPE one', kind: 'spe-serial', path: 'COM3', model: '2K-FA', pgxlPort: 0 },
      { id: 'rfkit1', name: 'RF-KIT', kind: 'rfkit-rest', host: 'rfkit.local', httpPort: 8080, modifiedServer: false, pgxlPort: 0 },
      { id: 'spe2', name: 'SPE two', kind: 'spe-serial', path: 'COM4', model: '2K-FA', pgxlPort: 0 },
    ],
    pgxl: { enabled: false, host: '127.0.0.1' },
  };
  const store = new MemoryStore({ 'config.json': config });
  const app = createApp({
    log: () => {},
    store,
    serialPortClass: wiredPortClass(sims),
    serialPortLister: async () => [],
    rfkitClient: (amp) => (amp.id === 'rfkit1' ? rfkit.request : null),
    retryMs: 50,
  });
  const info = await app.start({ port: 0 });
  try {
    const state = await waitState(info.url, (b) => b.amplifiers.length === 3
      && b.amplifiers.every((a) => a.link === 'connected'));
    const kit = state.amplifiers[1];
    assert.deepEqual([kit.id, kit.name, kit.detail, kit.state.model, kit.state.mode, kit.state.bandMetres],
      ['rfkit1', 'RF-KIT', 'rfkit.local:8080', 'RF2K-S', 'standby', 20]);
    assert.equal(kit.capabilities.tune, false); // stock REST server: no tune route
    assert.equal(kit.capabilities.errorReset, true);
    assert.deepEqual(kit.capabilities.bands, []);
    assert.equal(kit.state.antenna, 1);
    assert.equal(kit.state.temperatures.upperC, 31.5);
    // RF-KIT commands: operate, antenna select, error reset; band / power level are not supported
    assert.equal((await post(info.url, { type: 'antenna.set', antenna: 3 }, 'rfkit1')).phase, 'confirmed');
    await waitState(info.url, (b) => b.amplifiers[1].state.antenna === 3);
    assert.equal((await post(info.url, { type: 'band.step', direction: 'up' }, 'rfkit1')).phase, 'not-supported');
    assert.equal((await post(info.url, { type: 'powerlevel.set', level: 'HIGH' }, 'rfkit1')).phase, 'not-supported');
    rfkit.fault('High SWR');
    await waitState(info.url, (b) => b.amplifiers[1].state.faultText === 'High SWR');
    assert.equal((await post(info.url, { type: 'error.reset' }, 'rfkit1')).phase, 'confirmed');
    await waitState(info.url, (b) => b.amplifiers[1].state.faultText === null);

    // combiner mode across the mixed rig: operate reaches all three; power level only the SPE amplifiers
    await putCombiner(info.url, true);
    await waitState(info.url, (b) => b.combiner.enabled === true);
    assert.equal((await post(info.url, { type: 'operate.set', operate: true }, 'rfkit1')).phase, 'confirmed');
    assert.equal(rfkit.state.operateMode, 'OPERATE');
    assert.equal(sims.COM3.amp.mode, 'O');
    assert.equal(sims.COM4.amp.mode, 'O');
    assert.equal((await post(info.url, { type: 'powerlevel.set', level: 'MID' }, 'spe1')).phase, 'confirmed');
    assert.equal(sims.COM3.amp.level, 'M');
    assert.equal(sims.COM4.amp.level, 'M');
  } finally {
    await app.close();
  }
});

test('remote-on from the config: power.off then power.on wakes the amplifier, without remoteOn it is refused', async () => {
  const simA = new SpeSimulator({ remoteOn: true });
  const simB = new SpeSimulator();
  const store = new MemoryStore({
    'config.json': {
      schemaVersion: 2,
      amplifiers: [
        { id: 'spe1', name: 'One', kind: 'spe-serial', path: 'COM3', model: '2K-FA', pgxlPort: 0, remoteOn: true },
        // remoteOn left out means the default (on); false switches the ON key / power.on off
        { id: 'spe2', name: 'Two', kind: 'spe-serial', path: 'COM4', model: '2K-FA', pgxlPort: 0, remoteOn: false },
      ],
      pgxl: { enabled: false, host: '127.0.0.1' },
    },
  });
  const app = createApp({
    log: () => {},
    store,
    serialPortClass: wiredPortClass({ COM3: simA, COM4: simB }),
    serialPortLister: async () => [],
    retryMs: 50,
  });
  const info = await app.start({ port: 0 });
  try {
    let state = await waitState(info.url, (b) => b.link === 'connected' && b.amplifiers.length === 2
      && b.amplifiers.every((a) => a.link === 'connected'));
    // only the amplifier with a remote-on line offers power.on
    assert.equal(state.amplifiers[0].capabilities.powerOn, true);
    assert.equal(state.amplifiers[1].capabilities.powerOn, false);
    // switch it off: the amplifier goes silent
    const off = await post(info.url, { type: 'power.off' }, 'spe1');
    assert.equal(off.phase, 'accepted');
    await until(() => simA.poweredOff, 2000, 'simulator power off');
    // the remote-on pulse sequence wakes it again (the answer may be the early "accepted": the driver
    // pulses DTR/RTS and waits for a status)
    const on = await post(info.url, { type: 'power.on' }, 'spe1');
    assert.ok(['accepted', 'confirmed'].includes(on.phase), `unexpected phase ${on.phase}`);
    await until(() => simA.poweredOff === false, 4000, 'simulator wake up');
    await waitState(info.url, (b) => b.amplifiers[0].link === 'connected' && b.amplifiers[0].state.mode === 'standby');
    assert.deepEqual(simA.lines, { dtr: true, rts: false }); // the sequence ends DTR high / RTS low
    // the amplifier without a remote-on line refuses honestly
    const refused = await post(info.url, { type: 'power.on' }, 'spe2');
    assert.equal(refused.phase, 'not-supported');
  } finally {
    await app.close();
  }
});

test('combiner mode on: power.off / power.on on one amplifier reach the second amplifier too', async () => {
  const simA = new SpeSimulator({ remoteOn: true });
  const simB = new SpeSimulator({ remoteOn: true });
  const store = new MemoryStore({
    'config.json': {
      schemaVersion: 2,
      amplifiers: [
        { id: 'spe1', name: 'One', kind: 'spe-serial', path: 'COM3', model: '2K-FA', pgxlPort: 0 },
        { id: 'spe2', name: 'Two', kind: 'spe-serial', path: 'COM4', model: '2K-FA', pgxlPort: 0 },
      ],
      pgxl: { enabled: false, host: '127.0.0.1' },
    },
  });
  const app = createApp({
    log: () => {},
    store,
    serialPortClass: wiredPortClass({ COM3: simA, COM4: simB }),
    serialPortLister: async () => [],
    retryMs: 50,
  });
  const info = await app.start({ port: 0 });
  try {
    await waitState(info.url, (b) => b.link === 'connected' && b.amplifiers.length === 2
      && b.amplifiers.every((a) => a.link === 'connected'));
    await putCombiner(info.url, true);
    await waitState(info.url, (b) => b.combiner.enabled === true);
    // OFF on one amplifier switches both off
    const off = await post(info.url, { type: 'power.off' }, 'spe1');
    assert.ok(['accepted', 'confirmed'].includes(off.phase), `unexpected phase ${off.phase}`);
    await until(() => simA.poweredOff && simB.poweredOff, 3000, 'both amplifiers off');
    // ON on one amplifier wakes both (one remote-on pulse per amplifier)
    const on = await post(info.url, { type: 'power.on' }, 'spe1');
    assert.ok(['accepted', 'confirmed'].includes(on.phase), `unexpected phase ${on.phase}`);
    await until(() => simA.poweredOff === false && simB.poweredOff === false, 6000, 'both amplifiers awake');
    assert.deepEqual(simA.lines, { dtr: true, rts: false });
    assert.deepEqual(simB.lines, { dtr: true, rts: false });
    await waitState(info.url, (b) => b.amplifiers.every((a) => a.link === 'connected' && a.state.mode === 'standby'));
  } finally {
    await app.close();
  }
});

test('explicit mode keeps the config routes read-only', async () => {
  const app = createApp({ log: () => {}, amplifier: 'simulator', serialPortLister: async () => [] });
  const info = await app.start({ port: 0 });
  try {
    const cfg = await (await fetch(`${info.url}/api/v1/config`)).json();
    assert.equal(cfg.editable, false);
    assert.equal(cfg.config, null);
    assert.deepEqual(cfg.ports, []);
    const put = await fetch(`${info.url}/api/v1/config`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(put.status, 409);
    assert.equal((await put.json()).error, 'config_disabled');
  } finally {
    await app.close();
  }
});

test('a serial port that is not ready yet is retried until it opens', async () => {
  const sim = new SpeSimulator();
  let attempts = 0;
  class FlakyPort extends EventEmitter {
    constructor() {
      super();
      sim.on('data', (chunk) => this.emit('data', chunk));
    }

    open(cb) {
      attempts += 1;
      cb(attempts === 1 ? new Error('port busy') : null);
    }

    write(buffer, cb) {
      sim.write(buffer);
      cb(null);
    }

    set(settings, cb) {
      cb(null);
    }

    close(cb) {
      cb(null);
    }
  }
  const logs = [];
  const app = createApp({
    log: (m) => logs.push(m), amplifier: 'serial', serialPath: 'COM3', serialPortClass: FlakyPort, retryMs: 20,
  });
  const info = await app.start({ port: 0 });
  try {
    await waitState(info.url, (b) => b.link === 'connected', 3000);
    assert.ok(attempts >= 2);
    assert.ok(logs.some((m) => /port busy - retrying/.test(m)));
  } finally {
    await app.close();
  }
});
