'use strict';

/**
 * Configuration of Paxx, stored as `config.json` in the data directory (schemaVersion + migrations).
 * Every persisted file carries a `schemaVersion`; a newer schema than the software refuses to load.
 */
const SCHEMA_VERSION = 1;
const AMP_KINDS = Object.freeze(['spe-serial']);
const SPE_MODELS = Object.freeze(['2K-FA', '1.3K-FA']);

/** A fresh configuration: no amplifier yet, PGXL endpoint on port 9008 (this computer only). */
function emptyConfig() {
  return {
    schemaVersion: SCHEMA_VERSION,
    amplifiers: [],
    combined: false,
    pgxl: { enabled: true, port: 9008, host: '127.0.0.1' },
  };
}

/** Migrations: STEPS[n] turns schema n into n+1. Add a step for every schema change. */
const STEPS = Object.freeze({});

/** Applies the migration steps up to the current schema; refuses newer files. */
function migrate(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('config must be an object');
  let version = raw.schemaVersion;
  if (!Number.isInteger(version) || version < 1) throw new Error('config needs a schemaVersion');
  if (version > SCHEMA_VERSION) {
    throw new Error(`config schemaVersion ${version} is newer than this software (${SCHEMA_VERSION})`);
  }
  let cfg = raw;
  while (version < SCHEMA_VERSION) {
    const step = STEPS[version];
    if (!step) throw new Error(`no migration from schemaVersion ${version}`);
    cfg = step(cfg);
    version = cfg.schemaVersion;
  }
  return cfg;
}

/**
 * Validates a config object and returns a clean copy with only the known fields.
 * @returns {{ok: true, config: object} | {ok: false, errors: string[]}}
 */
function normalizeConfig(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, errors: ['config must be an object'] };
  const errors = [];
  const amplifiers = [];
  if (!Array.isArray(raw.amplifiers)) errors.push('amplifiers must be an array');
  const ids = new Set();
  (Array.isArray(raw.amplifiers) ? raw.amplifiers : []).forEach((amp, i) => {
    const where = `amplifiers[${i}]`;
    if (!amp || typeof amp !== 'object') {
      errors.push(`${where} must be an object`);
      return;
    }
    const id = String(amp.id || '').trim();
    if (!id) errors.push(`${where}.id is required`);
    else if (ids.has(id)) errors.push(`${where}.id '${id}' is used twice`);
    ids.add(id);
    if (!AMP_KINDS.includes(amp.kind)) errors.push(`${where}.kind must be one of ${AMP_KINDS.join(', ')}`);
    const portPath = String(amp.path || '').trim();
    if (!portPath) errors.push(`${where}.path is required (e.g. COM3)`);
    const model = String(amp.model || '2K-FA');
    if (!SPE_MODELS.includes(model)) errors.push(`${where}.model must be one of ${SPE_MODELS.join(', ')}`);
    amplifiers.push({ id, name: String(amp.name || '').trim() || id, kind: amp.kind, path: portPath, model });
  });
  const pgxlRaw = raw.pgxl && typeof raw.pgxl === 'object' ? raw.pgxl : {};
  const enabled = pgxlRaw.enabled !== false;
  const port = Number(pgxlRaw.port === undefined ? 9008 : pgxlRaw.port);
  if (!Number.isInteger(port) || port < 0 || port > 65535) errors.push('pgxl.port must be 0..65535 (0 = any free port)');
  const host = String(pgxlRaw.host === undefined || pgxlRaw.host === null ? '127.0.0.1' : pgxlRaw.host).trim();
  if (!host) errors.push('pgxl.host is required');
  if (errors.length) return { ok: false, errors };
  return {
    ok: true,
    config: {
      schemaVersion: SCHEMA_VERSION,
      amplifiers,
      combined: Boolean(raw.combined),
      pgxl: { enabled, port, host },
    },
  };
}

/** Reads and writes config.json through an IStore (JsonFileStore, MemoryStore). */
class ConfigStore {
  /** @param {{store: object, log?: Function}} options */
  constructor({ store, log = () => {} }) {
    this.store = store;
    this.log = log;
    this.config = null;
  }

  /**
   * Loads config.json (migrates, validates). Returns null when nothing was saved yet (first start).
   * @returns {object|null}
   */
  load() {
    const raw = this.store.read('config.json');
    if (!raw) return null;
    const result = normalizeConfig(migrate(raw));
    if (!result.ok) throw new Error(`config.json is invalid: ${result.errors.join('; ')}`);
    this.config = result.config;
    return this.config;
  }

  /** Validates and writes the config; throws (with `issues`) when invalid. */
  save(raw) {
    const result = normalizeConfig(raw);
    if (!result.ok) {
      const err = new Error(`invalid config: ${result.errors.join('; ')}`);
      err.issues = result.errors;
      throw err;
    }
    this.store.write('config.json', result.config);
    this.config = result.config;
    return this.config;
  }
}

module.exports = {
  ConfigStore, SCHEMA_VERSION, AMP_KINDS, SPE_MODELS, STEPS, emptyConfig, migrate, normalizeConfig,
};
