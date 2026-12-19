'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  ConfigStore, SCHEMA_VERSION, emptyConfig, migrate, normalizeConfig,
} = require('../src/core/config/ConfigStore');
const { JsonFileStore, MemoryStore } = require('../src/adapters/JsonFileStore');

test('a missing config.json means first start; save writes the file and load returns it again', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'paxx-cfg-'));
  const store = new ConfigStore({ store: new JsonFileStore({ dir }) });
  assert.equal(store.load(), null);
  const saved = store.save({
    schemaVersion: SCHEMA_VERSION,
    amplifiers: [{ id: 'spe1', name: 'SPE 1', kind: 'spe-serial', path: 'COM3', model: '2K-FA' }],
    combined: true,
    pgxl: { enabled: true, port: 9008, host: '127.0.0.1' },
  });
  assert.equal(saved.amplifiers.length, 1);
  assert.equal(saved.amplifiers[0].path, 'COM3');
  const disk = JSON.parse(fs.readFileSync(path.join(dir, 'config.json'), 'utf8'));
  assert.equal(disk.schemaVersion, SCHEMA_VERSION);
  assert.deepEqual(new ConfigStore({ store: new JsonFileStore({ dir }) }).load(), saved);
});

test('normalizeConfig fills defaults and reports every problem', () => {
  const ok = normalizeConfig({ amplifiers: [{ id: 'a', kind: 'spe-serial', path: 'COM4', model: '1.3K-FA' }], pgxl: {} });
  assert.equal(ok.ok, true);
  assert.equal(ok.config.amplifiers[0].name, 'a');
  assert.equal(ok.config.combined, false);
  assert.deepEqual(ok.config.pgxl, { enabled: true, port: 9008, host: '127.0.0.1' });
  const bad = normalizeConfig({
    amplifiers: [
      { id: 'a', kind: 'spe-serial', path: 'COM1', model: '2K-FA' },
      { id: 'a', kind: 'other', path: '', model: '9K' },
      null,
    ],
    pgxl: { port: 70000, host: '' },
  });
  assert.equal(bad.ok, false);
  const joined = bad.errors.join('\n');
  assert.match(joined, /used twice/);
  assert.match(joined, /kind must be one of/);
  assert.match(joined, /path is required/);
  assert.match(joined, /model must be one of/);
  assert.match(joined, /amplifiers\[2\] must be an object/);
  assert.match(joined, /pgxl\.port/);
  assert.match(joined, /pgxl\.host is required/);
  assert.equal(normalizeConfig(null).ok, false);
  assert.equal(normalizeConfig([]).ok, false);
  assert.equal(normalizeConfig({ amplifiers: 'x' }).ok, false);
});

test('migrate refuses a newer schema and configs without schemaVersion', () => {
  assert.throws(() => migrate({ schemaVersion: 99 }), /newer than this software/);
  assert.throws(() => migrate({}), /needs a schemaVersion/);
  assert.throws(() => migrate(null), /must be an object/);
  assert.equal(migrate({ schemaVersion: 1 }).schemaVersion, 1);
  const newer = new ConfigStore({ store: new MemoryStore({ 'config.json': { schemaVersion: 5 } }) });
  assert.throws(() => newer.load(), /newer than this software/);
  const broken = new ConfigStore({ store: new MemoryStore({
    'config.json': { schemaVersion: 1, amplifiers: [{ id: '', kind: 'x', path: '', model: 'y' }] },
  }) });
  assert.throws(() => broken.load(), /config\.json is invalid/);
});

test('save throws with issues for an invalid config and leaves the file alone; MemoryStore clones', () => {
  const memory = new MemoryStore();
  const store = new ConfigStore({ store: memory });
  assert.throws(
    () => store.save({ schemaVersion: 1, amplifiers: [{ id: '', kind: 'spe-serial', path: '', model: '2K-FA' }] }),
    (e) => Array.isArray(e.issues) && e.issues.length >= 2,
  );
  assert.equal(store.load(), null);
  assert.equal(emptyConfig().schemaVersion, SCHEMA_VERSION);
  memory.write('a.json', { list: [1] });
  const first = memory.read('a.json');
  first.list.push(2);
  assert.deepEqual(memory.read('a.json'), { list: [1] });
});
