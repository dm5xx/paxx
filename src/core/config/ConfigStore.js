'use strict';

/**
 * Configuration of Paxx, stored as `config.json` in the data directory (schemaVersion + migrations).
 * Every persisted file carries a `schemaVersion`; a newer schema than the software refuses to load.
 */
const SCHEMA_VERSION = 2;
const AMP_KINDS = Object.freeze(['spe-serial', 'rfkit-rest']);
const SPE_MODELS = Object.freeze(['2K-FA', '1.3K-FA']);
/** First PGXL port handed to a new amplifier list; every further amplifier gets the next port. */
const FIRST_PGXL_PORT = 9008;
/** HTTP port of the RF-KIT REST API (vendor document: 8080). */
const DEFAULT_RFKIT_HTTP_PORT = 8080;
/** Default length of the remote-on pulse that wakes an SPE Expert (milliseconds). */
const DEFAULT_REMOTE_ON_PULSE_MS = 500;

/** A fresh configuration: no amplifier yet, PGXL endpoints allowed on this computer only. */
function emptyConfig() {
  return {
    schemaVersion: SCHEMA_VERSION,
    amplifiers: [],
    combiner: false,
    pgxl: { enabled: true, host: '127.0.0.1' },
  };
}

/**
 * Migrations: STEPS[n] turns schema n into n+1. Add a step for every schema change.
 * v1 -> v2 (2026-12-19): the combiner switch changed its meaning (`combined` synced every command; the
 * `combiner` switch keeps operate/standby and the power level in step and is saved in the config, default
 * off after the upgrade); the single global PGXL port became one PGXL port per amplifier (`pgxlPort`, old
 * port to the first amplifier, next ports after it); amplifiers gained the `rfkit-rest` kind.
 */
const STEPS = Object.freeze({
  1: (cfg) => {
    const pgxl = cfg.pgxl && typeof cfg.pgxl === 'object' ? cfg.pgxl : {};
    const base = Number(pgxl.port) === 0 || !Number.isInteger(Number(pgxl.port)) ? FIRST_PGXL_PORT : Number(pgxl.port);
    const amplifiers = (Array.isArray(cfg.amplifiers) ? cfg.amplifiers : []).map((amp, i) => ({
      ...amp, kind: amp && amp.kind ? amp.kind : 'spe-serial', pgxlPort: base + i,
    }));
    return {
      schemaVersion: 2,
      amplifiers,
      combiner: false,
      pgxl: { enabled: pgxl.enabled !== false, host: pgxl.host === undefined ? '127.0.0.1' : pgxl.host },
    };
  },
});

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
 * Remote-on pulse of an SPE Expert: the protocol has no power-ON command, the amplifier is woken through a
 * pulse on a serial control line (DTR or RTS - line and active level are not measured on a 2K-FA yet, so
 * both are configurable). Returns { line, activeLevel, pulseMs } or null (no remote-on line).
 */
function normalizeRemoteOn(raw, where, errors) {
  if (raw === undefined || raw === null || raw === false) return null;
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    errors.push(`${where} must be an object { line, activeLevel, pulseMs } or null`);
    return null;
  }
  const line = String(raw.line || 'dtr').trim().toLowerCase();
  if (line !== 'dtr' && line !== 'rts') errors.push(`${where}.line must be dtr or rts`);
  if (typeof raw.activeLevel !== 'boolean') {
    errors.push(`${where}.activeLevel must be true or false (the level that wakes the amplifier)`);
  }
  const pulseMs = Number(raw.pulseMs === undefined || raw.pulseMs === null ? DEFAULT_REMOTE_ON_PULSE_MS : raw.pulseMs);
  if (!Number.isInteger(pulseMs) || pulseMs < 10 || pulseMs > 10000) {
    errors.push(`${where}.pulseMs must be 10..10000 (milliseconds)`);
  }
  return { line, activeLevel: Boolean(raw.activeLevel), pulseMs };
}

/** One amplifier entry of the config, validated and cleaned (kind-specific fields only). */
function normalizeAmplifier(amp, i, errors, ids, pgxlPorts) {
  const where = `amplifiers[${i}]`;
  if (!amp || typeof amp !== 'object') {
    errors.push(`${where} must be an object`);
    return null;
  }
  const id = String(amp.id || '').trim();
  if (!id) errors.push(`${where}.id is required`);
  else if (ids.has(id)) errors.push(`${where}.id '${id}' is used twice`);
  ids.add(id);
  if (!AMP_KINDS.includes(amp.kind)) {
    errors.push(`${where}.kind must be one of ${AMP_KINDS.join(', ')}`);
    // report the remaining problems of the entry too (a mistyped kind must not hide missing fields)
    if (!String(amp.path || '').trim()) errors.push(`${where}.path is required (e.g. COM3)`);
    const model = String(amp.model || '2K-FA');
    if (!SPE_MODELS.includes(model)) errors.push(`${where}.model must be one of ${SPE_MODELS.join(', ')}`);
    return null;
  }
  const name = String(amp.name || '').trim() || id;
  const pgxlPort = Number(amp.pgxlPort === undefined || amp.pgxlPort === null ? FIRST_PGXL_PORT + i : amp.pgxlPort);
  if (!Number.isInteger(pgxlPort) || pgxlPort < 0 || pgxlPort > 65535) {
    errors.push(`${where}.pgxlPort must be 0..65535 (0 = any free port)`);
  } else if (pgxlPort !== 0 && pgxlPorts.has(pgxlPort)) {
    errors.push(`${where}.pgxlPort ${pgxlPort} is used twice (also by ${pgxlPorts.get(pgxlPort)})`);
  } else if (pgxlPort !== 0) {
    pgxlPorts.set(pgxlPort, id);
  }
  if (amp.kind === 'spe-serial') {
    const portPath = String(amp.path || '').trim();
    if (!portPath) errors.push(`${where}.path is required (e.g. COM3)`);
    const model = String(amp.model || '2K-FA');
    if (!SPE_MODELS.includes(model)) errors.push(`${where}.model must be one of ${SPE_MODELS.join(', ')}`);
    const remoteOn = normalizeRemoteOn(amp.remoteOn, `${where}.remoteOn`, errors);
    return { id, name, kind: amp.kind, path: portPath, model, pgxlPort, remoteOn };
  }
  // rfkit-rest: the amplifier's REST API on the LAN (vendor document RFKIT API 0.9.0)
  const host = String(amp.host || '').trim();
  if (!host) errors.push(`${where}.host is required (IP address or host name of the RF-KIT amplifier)`);
  const httpPort = Number(amp.httpPort === undefined || amp.httpPort === null ? DEFAULT_RFKIT_HTTP_PORT : amp.httpPort);
  if (!Number.isInteger(httpPort) || httpPort < 1 || httpPort > 65535) {
    errors.push(`${where}.httpPort must be 1..65535 (default ${DEFAULT_RFKIT_HTTP_PORT})`);
  }
  return { id, name, kind: amp.kind, host, httpPort, modifiedServer: Boolean(amp.modifiedServer), pgxlPort };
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
  const pgxlPorts = new Map();
  (Array.isArray(raw.amplifiers) ? raw.amplifiers : []).forEach((amp, i) => {
    const clean = normalizeAmplifier(amp, i, errors, ids, pgxlPorts);
    if (clean) amplifiers.push(clean);
  });
  const pgxlRaw = raw.pgxl && typeof raw.pgxl === 'object' ? raw.pgxl : {};
  const enabled = pgxlRaw.enabled !== false;
  const host = String(pgxlRaw.host === undefined || pgxlRaw.host === null ? '127.0.0.1' : pgxlRaw.host).trim();
  if (!host) errors.push('pgxl.host is required');
  if (errors.length) return { ok: false, errors };
  return {
    ok: true,
    config: {
      schemaVersion: SCHEMA_VERSION,
      amplifiers,
      // Combiner mode is saved with the config (user decision 2026-12-19): on again after a restart
      combiner: Boolean(raw.combiner),
      pgxl: { enabled, host },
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
  FIRST_PGXL_PORT, DEFAULT_RFKIT_HTTP_PORT, DEFAULT_REMOTE_ON_PULSE_MS,
};
