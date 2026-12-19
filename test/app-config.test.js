'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { createApp } = require('../src/app/App');
const { MemoryStore } = require('../src/adapters/JsonFileStore');
const { SpeSimulator } = require('../src/drivers/spe-expert/SpeSimulator');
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
      cb(null);
    }

    close(cb) {
      cb(null);
    }
  };
}

const TWO_AMPS = {
  schemaVersion: 1,
  amplifiers: [
    { id: 'spe1', name: 'One', kind: 'spe-serial', path: 'COM3', model: '2K-FA' },
    { id: 'spe2', name: 'Two', kind: 'spe-serial', path: 'COM4', model: '2K-FA' },
  ],
  combined: false,
  pgxl: { enabled: true, port: 0, host: '127.0.0.1' },
};

test('first start scans the serial ports, writes the config and combines two amplifiers', async () => {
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
    assert.equal(saved.combined, true);
    assert.deepEqual(saved.pgxl, { enabled: true, port: 9008, host: '127.0.0.1' });
    // the listener itself only when port 9008 was free (a running Paxx instance may hold it); the
    // saved config always names 9008 (runtime.pgxlError carries the reason otherwise)
    if (info.pgxl) assert.equal(info.pgxl.port, 9008);

    const state = await waitState(info.url, (b) => b.link === 'connected');
    assert.equal(state.amplifierId, 'combined');
    assert.deepEqual(state.amplifiers.map((a) => a.id), ['combined', 'spe1', 'spe2']);
    // the combined target lists both amplifiers individually for the UI
    assert.deepEqual(state.members.map((m) => [m.id, m.name, m.link, m.mode]), [
      ['spe1', 'SPE 2K-FA (COM3)', 'connected', 'standby'],
      ['spe2', 'SPE 2K-FA (COM4)', 'connected', 'standby'],
    ]);
    assert.equal(typeof state.members[0].tempC, 'number');
    assert.equal(state.members[0].outputWatts, 0);
    assert.equal(state.members[0].powerLevel, 'LOW');
    const res = await fetch(`${info.url}/api/v1/commands`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ type: 'operate.set', operate: true }),
    });
    const outcome = await res.json();
    assert.equal(outcome.phase, 'confirmed');
    assert.match(outcome.id, /^c\d+$/);
    assert.equal(sims.COM3.amp.mode, 'O');
    assert.equal(sims.COM4.amp.mode, 'O');

    // the power level is chosen per amplifier (?amplifier=spe2): only that one changes
    const levelRes = await fetch(`${info.url}/api/v1/commands?amplifier=spe2`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ type: 'powerlevel.set', level: 'HIGH' }),
    });
    assert.equal((await levelRes.json()).phase, 'confirmed');
    assert.equal(sims.COM3.amp.level, 'L');
    assert.equal(sims.COM4.amp.level, 'H');
    const split = await waitState(info.url, (b) => b.members && b.members[1].powerLevel === 'HIGH');
    assert.deepEqual(split.members.map((m) => m.powerLevel), ['LOW', 'HIGH']);
    assert.equal(split.state.powerLevel, 'LOW');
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

test('GET/PUT /api/v1/config changes the setup live; scan and invalid configs work', async () => {
  const sims = { COM3: new SpeSimulator(), COM4: new SpeSimulator() };
  const store = new MemoryStore({ 'config.json': TWO_AMPS });
  const app = createApp({
    log: () => {},
    store,
    serialPortClass: wiredPortClass(sims),
    serialPortLister: async () => [{ path: 'COM3', manufacturer: 'FTDI' }, { path: 'COM4' }],
    retryMs: 50,
  });
  const info = await app.start({ port: 0 });
  try {
    let state = await waitState(info.url, (b) => b.link === 'connected');
    assert.equal(state.amplifierId, 'spe1');
    assert.deepEqual(state.amplifiers.map((a) => [a.id, a.name]), [['spe1', 'One'], ['spe2', 'Two']]);

    const cfg = await (await fetch(`${info.url}/api/v1/config`)).json();
    assert.equal(cfg.editable, true);
    assert.equal(cfg.config.amplifiers.length, 2);
    assert.deepEqual(cfg.ports.map((p) => p.path), ['COM3', 'COM4']);
    assert.equal(cfg.pgxlError, null);

    const scan = await (await fetch(`${info.url}/api/v1/scan`, { method: 'POST' })).json();
    assert.deepEqual(scan.found.map((f) => [f.path, f.model]), [['COM3', '2K-FA'], ['COM4', '2K-FA']]);

    const put = await fetch(`${info.url}/api/v1/config`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...cfg.config, combined: true }),
    });
    assert.equal(put.status, 200);
    const body = await put.json();
    assert.equal(body.config.combined, true);
    assert.equal(body.state.amplifierId, 'combined');
    assert.equal(store.read('config.json').combined, true);
    state = await waitState(info.url, (b) => b.link === 'connected' && b.amplifierId === 'combined');
    assert.equal(state.amplifiers[0].name, 'Combined (2 amplifiers)');

    const bad = await fetch(`${info.url}/api/v1/config`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ schemaVersion: 1, amplifiers: [{ id: 'x', kind: 'spe-serial', path: '', model: '2K-FA' }] }),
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
