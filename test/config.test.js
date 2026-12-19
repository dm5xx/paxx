'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  ConfigStore, SCHEMA_VERSION, emptyConfig, migrate, normalizeConfig, FIRST_PGXL_PORT, DEFAULT_RFKIT_HTTP_PORT,
  DEFAULT_REMOTE_ON_PULSE_MS,
} = require('../src/core/config/ConfigStore');
const { JsonFileStore, MemoryStore } = require('../src/adapters/JsonFileStore');

test('a missing config.json means first start; save writes the file and load returns it again', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'paxx-cfg-'));
  const store = new ConfigStore({ store: new JsonFileStore({ dir }) });
  assert.equal(store.load(), null);
  const saved = store.save({
    schemaVersion: SCHEMA_VERSION,
    amplifiers: [{ id: 'spe1', name: 'SPE 1', kind: 'spe-serial', path: 'COM3', model: '2K-FA', pgxlPort: 9008 }],
    combiner: true,
    pgxl: { enabled: true, host: '127.0.0.1' },
  });
  assert.equal(saved.amplifiers.length, 1);
  assert.equal(saved.amplifiers[0].path, 'COM3');
  assert.equal(saved.amplifiers[0].pgxlPort, 9008);
  assert.equal(saved.combiner, true); // the combiner switch is saved with the config
  const disk = JSON.parse(fs.readFileSync(path.join(dir, 'config.json'), 'utf8'));
  assert.equal(disk.schemaVersion, SCHEMA_VERSION);
  assert.deepEqual(new ConfigStore({ store: new JsonFileStore({ dir }) }).load(), saved);
});

test('normalizeConfig fills defaults for SPE and RF-KIT amplifiers and reports every problem', () => {
  const ok = normalizeConfig({
    amplifiers: [
      { id: 'a', kind: 'spe-serial', path: 'COM4', model: '1.3K-FA' },
      { id: 'r', kind: 'rfkit-rest', host: '192.168.1.50' },
    ],
    pgxl: {},
  });
  assert.equal(ok.ok, true);
  assert.equal(ok.config.amplifiers[0].name, 'a');
  assert.equal(ok.config.amplifiers[0].pgxlPort, FIRST_PGXL_PORT);
  assert.equal(ok.config.amplifiers[1].pgxlPort, FIRST_PGXL_PORT + 1);
  assert.deepEqual(ok.config.amplifiers[1], {
    id: 'r', name: 'r', kind: 'rfkit-rest', host: '192.168.1.50', httpPort: DEFAULT_RFKIT_HTTP_PORT,
    modifiedServer: false, pgxlPort: FIRST_PGXL_PORT + 1,
  });
  assert.deepEqual(ok.config.pgxl, { enabled: true, host: '127.0.0.1' });
  assert.equal(ok.config.combiner, false); // the combiner switch defaults to off
  assert.equal('combined' in ok.config, false); // the old always-synced mode is gone
  assert.equal('port' in ok.config.pgxl, false); // one PGXL port per amplifier now
  const bad = normalizeConfig({
    amplifiers: [
      { id: 'a', kind: 'spe-serial', path: 'COM1', model: '2K-FA', pgxlPort: 9010 },
      { id: 'a', kind: 'other', path: '', model: '9K' },
      { id: 'r', kind: 'rfkit-rest', host: '', httpPort: 70000, pgxlPort: 9010 },
      { id: 's', kind: 'spe-serial', path: 'COM2', model: '2K-FA', pgxlPort: 70000 },
      null,
    ],
    pgxl: { host: '' },
  });
  assert.equal(bad.ok, false);
  const joined = bad.errors.join('\n');
  assert.match(joined, /used twice/);
  assert.match(joined, /kind must be one of/);
  assert.match(joined, /path is required/);
  assert.match(joined, /model must be one of/);
  assert.match(joined, /host is required/);
  assert.match(joined, /httpPort must be 1\.\.65535/);
  assert.match(joined, /pgxlPort 9010 is used twice/);
  assert.match(joined, /pgxlPort must be 0\.\.65535/);
  assert.match(joined, /amplifiers\[4\] must be an object/);
  assert.match(joined, /pgxl\.host is required/);
  assert.equal(normalizeConfig(null).ok, false);
  assert.equal(normalizeConfig([]).ok, false);
  assert.equal(normalizeConfig({ amplifiers: 'x' }).ok, false);
  // port 0 = any free port: allowed more than once
  const any = normalizeConfig({
    amplifiers: [
      { id: 'a', kind: 'spe-serial', path: 'COM1', model: '2K-FA', pgxlPort: 0 },
      { id: 'b', kind: 'spe-serial', path: 'COM2', model: '2K-FA', pgxlPort: 0 },
    ],
  });
  assert.equal(any.ok, true);
  assert.deepEqual(any.config.amplifiers.map((a) => a.pgxlPort), [0, 0]);
});

test('SPE remote-on pulse: off by default, validated, pulseMs defaults to 500 ms', () => {
  const off = normalizeConfig({ amplifiers: [{ id: 'a', kind: 'spe-serial', path: 'COM3', model: '2K-FA' }] });
  assert.equal(off.ok, true);
  assert.equal(off.config.amplifiers[0].remoteOn, null);
  const defaults = normalizeConfig({
    amplifiers: [{ id: 'a', kind: 'spe-serial', path: 'COM3', model: '2K-FA', remoteOn: { line: 'RTS', activeLevel: false } }],
  });
  assert.equal(defaults.ok, true);
  assert.deepEqual(defaults.config.amplifiers[0].remoteOn, {
    line: 'rts', activeLevel: false, pulseMs: DEFAULT_REMOTE_ON_PULSE_MS,
  });
  const full = normalizeConfig({
    amplifiers: [{ id: 'a', kind: 'spe-serial', path: 'COM3', model: '2K-FA', remoteOn: { line: 'dtr', activeLevel: true, pulseMs: 250 } }],
  });
  assert.deepEqual(full.config.amplifiers[0].remoteOn, { line: 'dtr', activeLevel: true, pulseMs: 250 });
  const bad = normalizeConfig({
    amplifiers: [
      { id: 'a', kind: 'spe-serial', path: 'COM3', model: '2K-FA', remoteOn: 'dtr' },
      { id: 'b', kind: 'spe-serial', path: 'COM4', model: '2K-FA', remoteOn: { line: 'cts', activeLevel: 'yes', pulseMs: 5 } },
    ],
  });
  assert.equal(bad.ok, false);
  const joined = bad.errors.join('\n');
  assert.match(joined, /remoteOn must be an object/);
  assert.match(joined, /remoteOn\.line must be dtr or rts/);
  assert.match(joined, /remoteOn\.activeLevel must be true or false/);
  assert.match(joined, /remoteOn\.pulseMs must be 10\.\.10000/);
  // a v1 config has no remoteOn: after the migration it is off (null)
  const migrated = normalizeConfig(migrate({
    schemaVersion: 1,
    amplifiers: [{ id: 'a', kind: 'spe-serial', path: 'COM3', model: '2K-FA' }],
    pgxl: {},
  }));
  assert.equal(migrated.config.amplifiers[0].remoteOn, null);
});

test('migrate refuses a newer schema, needs schemaVersion and turns a v1 config into v2', () => {
  assert.throws(() => migrate({ schemaVersion: 99 }), /newer than this software/);
  assert.throws(() => migrate({}), /needs a schemaVersion/);
  assert.throws(() => migrate(null), /must be an object/);
  const v2 = migrate({
    schemaVersion: 1,
    amplifiers: [
      { id: 'spe1', name: 'One', kind: 'spe-serial', path: 'COM3', model: '2K-FA' },
      { id: 'spe2', name: 'Two', kind: 'spe-serial', path: 'COM4', model: '2K-FA' },
    ],
    combined: true,
    pgxl: { enabled: true, port: 9008, host: '0.0.0.0' },
  });
  assert.equal(v2.schemaVersion, 2);
  assert.deepEqual(v2.amplifiers.map((a) => a.pgxlPort), [9008, 9009]); // old port to the first, next ones after it
  assert.equal('combined' in v2, false);
  assert.equal(v2.combiner, false); // the old combined mode does not carry over (it synced much more)
  assert.deepEqual(v2.pgxl, { enabled: true, host: '0.0.0.0' });
  // a stored v1 config loads migrated: old port 0 (any free port) becomes the first default port
  const loaded = new ConfigStore({ store: new MemoryStore({
    'config.json': {
      schemaVersion: 1,
      amplifiers: [{ id: 'spe1', kind: 'spe-serial', path: 'COM3', model: '2K-FA' }],
      combined: true,
      pgxl: { enabled: false, port: 0, host: '127.0.0.1' },
    },
  }) }).load();
  assert.equal(loaded.schemaVersion, 2);
  assert.equal(loaded.amplifiers[0].pgxlPort, FIRST_PGXL_PORT);
  assert.equal(loaded.pgxl.enabled, false);
  assert.equal(loaded.combiner, false);
  const newer = new ConfigStore({ store: new MemoryStore({ 'config.json': { schemaVersion: 5 } }) });
  assert.throws(() => newer.load(), /newer than this software/);
  const broken = new ConfigStore({ store: new MemoryStore({
    'config.json': { schemaVersion: 2, amplifiers: [{ id: '', kind: 'x', path: '', model: 'y' }] },
  }) });
  assert.throws(() => broken.load(), /config\.json is invalid/);
});

test('save throws with issues for an invalid config and leaves the file alone; MemoryStore clones', () => {
  const memory = new MemoryStore();
  const store = new ConfigStore({ store: memory });
  assert.throws(
    () => store.save({ schemaVersion: 2, amplifiers: [{ id: '', kind: 'spe-serial', path: '', model: '2K-FA' }] }),
    (e) => Array.isArray(e.issues) && e.issues.length >= 2,
  );
  assert.equal(store.load(), null);
  assert.equal(emptyConfig().schemaVersion, SCHEMA_VERSION);
  memory.write('a.json', { list: [1] });
  const first = memory.read('a.json');
  first.list.push(2);
  assert.deepEqual(memory.read('a.json'), { list: [1] });
});
