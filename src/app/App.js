'use strict';

const path = require('node:path');
const { EventEmitter } = require('node:events');
const { HttpServer } = require('../server/HttpServer');
const { buildApiRoutes } = require('../server/ApiRoutes');
const { BridgeRouter } = require('../core/bridge/BridgeRouter');
const { AmplifierService } = require('../core/amp/AmplifierService');
const { GroupAmplifierService } = require('../core/amp/GroupAmplifierService');
const { CombinerSync } = require('../core/amp/CombinerSync');
const { AutoOperate } = require('../core/automation/AutoOperate');
const { ConfigStore, SCHEMA_VERSION, FIRST_PGXL_PORT, normalizeConfig } = require('../core/config/ConfigStore');
const { SpeExpertDriver } = require('../drivers/spe-expert/SpeExpertDriver');
const { SpeSimulator } = require('../drivers/spe-expert/SpeSimulator');
const { RfkitDriver } = require('../drivers/rfkit/RfkitDriver');
const { RfkitSimulator } = require('../drivers/rfkit/RfkitSimulator');
const { scanSpePorts } = require('../drivers/spe-expert/SpeScanner');
const { SerialPortTransport } = require('../adapters/SerialPortTransport');
const { SerialHelperTransport } = require('../adapters/SerialHelperTransport');
const { HttpRestClient } = require('../adapters/HttpRestClient');
const { PgxlServer } = require('../endpoints/pgxl/PgxlServer');
const { JsonFileStore, MemoryStore } = require('../adapters/JsonFileStore');

/** UI files served to the browser and to the Electron window. */
const PUBLIC_DIR = path.join(__dirname, '..', '..', 'public');
/** Explicit amplifier kinds (tests and special runs); otherwise the stored config decides. */
const AMPLIFIER_KINDS = Object.freeze(['simulator', 'serial', 'rfkit-simulator', 'none']);
/** Retry delay when a serial port cannot be opened (amplifier still off, port busy). */
const RETRY_MS = 5000;
/** Amplifier id of the combiner group target (all amplifiers as one, for the PGXL endpoint while combiner mode is on). */
const GROUP_ID = 'combined';

/**
 * Composition root. Normal start (Electron app, `npm start` without PAXX_AMPLIFIER): reads data/config.json;
 * on the very first start it scans the serial ports for SPE amplifiers, writes the config and builds the
 * amplifiers from it. Every amplifier gets its own PGXL endpoint on its `pgxlPort`; while combiner mode is
 * on (saved in `config.json` like the other settings) one PGXL endpoint on the first amplifier's port
 * serves the combiner group and operate / power level act on all amplifiers. With `amplifier: 'simulator' |
 * 'serial' | 'rfkit-simulator' | 'none'` an explicit setup is built instead (tests, special runs).
 * @param {object} [options]  rfkitClient: (amp) => request function, for RF-KIT amplifiers without a socket (tests)
 * @returns {{dataDir: string|null, router: object|null, runtime: object, start: Function, close: Function}}
 */
function createApp({
  dataDir = null, publicDir = PUBLIC_DIR, log = () => {}, amplifier = null,
  serialPath = null, serialPortClass = null, pgxlPort = undefined, pgxlHost = undefined, pgxlEarlyReplyMs = 0,
  serialPortLister = null, store = null, retryMs = RETRY_MS, earlyReplyMs = 150, simulatorLatencyMs = 0,
  rfkitClient = null,
} = {}) {
  if (amplifier !== null && !AMPLIFIER_KINDS.includes(amplifier)) throw new Error(`unknown amplifier kind: ${amplifier}`);
  if (amplifier === 'serial' && !serialPath) throw new Error('amplifier "serial" needs a serial path (e.g. COM5)');
  if (pgxlPort !== undefined && pgxlPort !== null && (!Number.isInteger(pgxlPort) || pgxlPort < 0 || pgxlPort > 65535)) {
    throw new Error(`invalid pgxl port: ${pgxlPort}`);
  }
  const configMode = amplifier === null;
  let autoOperateWanted = false; // the two runtime switches survive a reconfiguration (settings saved while on)
  let combinerWanted = false;
  const runtime = {
    hub: new EventEmitter(),
    router: null,
    drivers: [],
    names: new Map(),
    details: new Map(),
    amplifierIds: [],
    groupId: null,
    combinerSync: null,
    autoOperate: null,
    pgxlSpec: null,
    pgxlPorts: new Map(),
    pgxlServers: [],
    pgxlEndpoints: [],
    pgxlError: null,
    pgxlChain: Promise.resolve(),
    config: null,
    configStore: null,
    editable: configMode,
    retryTimers: new Set(),
    earlyReplyMs,
  };
  /** First PGXL endpoint (the single one without combiner mode) - kept for existing callers. */
  Object.defineProperty(runtime, 'pgxlInfo', { get: () => runtime.pgxlEndpoints[0] || null });


  /** Serial ports of this computer (settings page). */
  async function listPorts() {
    try {
      const ports = serialPortLister ? await serialPortLister() : await require('serialport').SerialPort.list();
      return ports.map((port) => ({ path: port.path, manufacturer: port.manufacturer || undefined }));
    } catch (e) {
      log(`cannot list serial ports: ${e.message}`);
      return [];
    }
  }

  /**
   * Transport for one serial port: the serial helper (resources/SerialHelper.exe, .NET SerialPort) in
   * normal operation, or SerialPortTransport around an injected SerialPort class (tests).
   */
  function makeTransport(portPath) {
    if (serialPortClass) return new SerialPortTransport({ path: portPath, log, SerialPort: serialPortClass });
    return new SerialHelperTransport({ path: portPath, log });
  }

  /** Looks for SPE amplifiers on the serial ports (read only: status key, DTR/RTS low). */
  async function scan() {
    try {
      const list = serialPortLister || (() => require('serialport').SerialPort.list());
      return await scanSpePorts({ makeTransport, list });
    } catch (e) {
      log(`scan failed: ${e.message}`);
      return [];
    }
  }

  function startDriverWithRetry(driver, id) {
    const attempt = async () => {
      if (!runtime.drivers.includes(driver)) return;
      try {
        await driver.start();
      } catch (e) {
        log(`amplifier ${id}: ${e.message} - retrying every ${retryMs} ms`);
        const timer = setTimeout(() => {
          runtime.retryTimers.delete(timer);
          attempt();
        }, retryMs);
        if (typeof timer.unref === 'function') timer.unref();
        runtime.retryTimers.add(timer);
      }
    };
    return attempt();
  }

  /** Closes every PGXL endpoint (awaited, so a re-open can bind the same port again). */
  async function closePgxl() {
    const servers = runtime.pgxlServers;
    runtime.pgxlServers = [];
    runtime.pgxlEndpoints = [];
    for (const server of servers) {
      try {
        await server.close();
      } catch (e) {
        log(`closing a PGXL endpoint failed: ${e.message}`);
      }
    }
  }

  async function stopRuntime() {
    for (const timer of runtime.retryTimers) clearTimeout(timer);
    runtime.retryTimers.clear();
    for (const driver of runtime.drivers) {
      try {
        await driver.stop();
      } catch (e) {
        log(`stopping an amplifier failed: ${e.message}`);
      }
    }
    runtime.drivers = [];
    runtime.pgxlChain = runtime.pgxlChain.catch(() => {}).then(() => closePgxl());
    await runtime.pgxlChain;
    if (runtime.autoOperate) {
      runtime.autoOperate.stop();
      runtime.autoOperate = null;
    }
    runtime.combinerSync = null;
    runtime.dispatch = null;
    runtime.router = null;
    runtime.names = new Map();
    runtime.details = new Map();
    runtime.amplifierIds = [];
    runtime.groupId = null;
    runtime.pgxlSpec = null;
    runtime.pgxlPorts = new Map();
    runtime.pgxlError = null;
  }

  /**
   * (Re)opens the PGXL endpoints for the current combiner mode: one endpoint per amplifier on its own
   * `pgxlPort`, or - with combiner mode on - one endpoint for the whole combiner group on the first
   * amplifier's port. Serialised: a switch closes the old listeners before the new ones bind.
   */
  function applyPgxl() {
    const run = runtime.pgxlChain.then(() => rebuildPgxl());
    runtime.pgxlChain = run.catch(() => {});
    return run;
  }

  async function rebuildPgxl() {
    await closePgxl();
    runtime.pgxlError = null;
    const spec = runtime.pgxlSpec;
    const router = runtime.router;
    if (!spec || !spec.enabled || !router) return;
    const plan = [];
    if (runtime.amplifierIds.length === 0) {
      if (spec.port === undefined || spec.port === null) return;
      plan.push({ source: 'pgxl', target: null, port: spec.port });
    } else if (runtime.combinerSync && runtime.combinerSync.enabled && runtime.groupId) {
      plan.push({ source: 'pgxl', target: runtime.groupId, port: runtime.pgxlPorts.get(runtime.amplifierIds[0]) });
    } else {
      for (const id of runtime.amplifierIds) {
        plan.push({ source: `pgxl-${id}`, target: id, port: runtime.pgxlPorts.get(id) });
      }
    }
    for (const item of plan) {
      const server = new PgxlServer({
        router, port: item.port, host: spec.host, source: item.source, earlyReplyDelayMs: pgxlEarlyReplyMs, log,
      });
      try {
        if (item.target) router.bind(item.source, item.target);
        const info = await server.listen();
        runtime.pgxlServers.push(server);
        runtime.pgxlEndpoints.push({ host: info.host, port: info.port, target: item.target });
      } catch (e) {
        runtime.pgxlError = e.message;
        log(`PGXL endpoint for ${item.target || 'no amplifier'} not started: ${e.message}`);
        await server.close().catch(() => {});
      }
    }
  }

  /** Builds router, amplifier services, drivers and the PGXL endpoints from a spec. */
  async function startRuntime(spec) {
    await stopRuntime();
    const router = new BridgeRouter({ log });
    router.on('state', (snap) => runtime.hub.emit('state', snap));
    const services = [];
    const ids = [];
    for (const amp of spec.amplifiers) {
      const driver = amp.createDriver();
      runtime.drivers.push(driver);
      const service = new AmplifierService({ id: amp.id, driver, log });
      router.addAmplifier(service);
      services.push(service);
      ids.push(amp.id);
      runtime.names.set(amp.id, amp.name);
      runtime.details.set(amp.id, amp.detail || null);
      runtime.pgxlPorts.set(amp.id, amp.pgxlPort);
      startDriverWithRetry(driver, amp.id);
    }
    runtime.amplifierIds = ids;
    if (services.length > 1) {
      // the combiner group target: one PGXL endpoint for all while combiner mode is on (never the default)
      runtime.groupId = GROUP_ID;
      router.addAmplifier(new GroupAmplifierService({ id: GROUP_ID, members: services, log }));
      runtime.names.set(GROUP_ID, `Combined (${services.length} amplifiers)`);
    }
    runtime.router = router;
    runtime.combinerSync = new CombinerSync({
      router, amplifierIds: ids, log, onChange: () => runtime.hub.emit('state', null),
    });
    if (combinerWanted) runtime.combinerSync.setEnabled(true);
    runtime.dispatch = (targetId, raw, options) => (runtime.combinerSync
      ? runtime.combinerSync.execute(targetId, raw, options)
      : Promise.resolve({ phase: 'failed', reason: 'no amplifier configured' }));
    if (runtime.autoOperate) runtime.autoOperate.stop();
    runtime.autoOperate = new AutoOperate({
      router, log, onChange: () => runtime.hub.emit('state', null),
      dispatch: (command) => runtime.dispatch(null, command),
    });
    if (autoOperateWanted) runtime.autoOperate.setEnabled(true);
    runtime.pgxlSpec = spec.pgxl || null;
    await applyPgxl();
  }

  function explicitSpec() {
    const amplifiers = [];
    const port = pgxlPort !== undefined && pgxlPort !== null ? pgxlPort : FIRST_PGXL_PORT;
    if (amplifier === 'simulator') {
      amplifiers.push({
        id: 'spe', name: 'Simulator', detail: 'simulator', pgxlPort: port,
        createDriver: () => new SpeExpertDriver({
          transport: new SpeSimulator({ latencyMs: simulatorLatencyMs, remoteOn: true }), model: '2K-FA', remoteOn: true, log,
        }),
      });
    } else if (amplifier === 'serial') {
      amplifiers.push({
        id: 'spe', name: `SPE (${serialPath})`, detail: serialPath, pgxlPort: port,
        createDriver: () => new SpeExpertDriver({ transport: makeTransport(serialPath), model: '2K-FA', remoteOn: true, log }),
      });
    } else if (amplifier === 'rfkit-simulator') {
      amplifiers.push({
        id: 'rfkit', name: 'RF-KIT RF2K-S (simulator)', detail: 'simulator', pgxlPort: port,
        createDriver: () => new RfkitDriver({ request: new RfkitSimulator({ latencyMs: simulatorLatencyMs }).request, log }),
      });
    }
    const wantPgxl = pgxlPort !== undefined && pgxlPort !== null;
    // `port` only exists for explicit runs: with no amplifier at all (`none`) the endpoint still listens
    // on the given port (a PGXL client then sees an empty amplifier, as before per-amplifier ports)
    return {
      amplifiers,
      pgxl: { enabled: wantPgxl, host: pgxlHost || '127.0.0.1', port: wantPgxl ? pgxlPort : undefined },
    };
  }

  function configSpec(config) {
    return {
      amplifiers: config.amplifiers.map((amp) => ({
        id: amp.id,
        name: amp.name,
        detail: amp.kind === 'rfkit-rest' ? `${amp.host}:${amp.httpPort}` : amp.path,
        pgxlPort: amp.pgxlPort,
        createDriver: () => createDriver(amp),
      })),
      pgxl: config.pgxl,
    };
  }

  /** Driver of one configured amplifier (the kind decides the family). */
  function createDriver(amp) {
    if (amp.kind === 'rfkit-rest') {
      const request = rfkitClient
        ? rfkitClient(amp)
        : (options) => HttpRestClient.request({ host: amp.host, port: amp.httpPort, ...options });
      return new RfkitDriver({ request, host: amp.host, port: amp.httpPort, allowTune: amp.modifiedServer, log });
    }
    return new SpeExpertDriver({
      transport: makeTransport(amp.path), model: amp.model, remoteOn: amp.remoteOn !== false, log,
    });
  }

  // hooks for the API routes (settings page and the two global switches)
  runtime.listPorts = listPorts;
  runtime.scan = scan;
  runtime.setAutoOperate = (enabled) => {
    autoOperateWanted = Boolean(enabled);
    if (!runtime.autoOperate) return null;
    const status = runtime.autoOperate.setEnabled(enabled);
    runtime.hub.emit('state', null);
    return status;
  };
  runtime.setCombiner = async (enabled) => {
    if (!runtime.combinerSync) return null;
    const status = runtime.combinerSync.setEnabled(enabled);
    combinerWanted = status.enabled;
    // the switch is saved with the config (user decision 2026-12-19): on again after a restart
    if (configMode && runtime.configStore && runtime.config) {
      try {
        runtime.config = runtime.configStore.save({ ...runtime.config, combiner: status.enabled });
      } catch (e) {
        log(`saving the combiner mode failed: ${e.message}`);
      }
    }
    await applyPgxl();
    runtime.hub.emit('state', null);
    return status;
  };
  runtime.applyConfig = async (raw) => {
    if (!configMode) {
      const err = new Error('configuration is only available in the normal start');
      err.code = 'CONFIG_DISABLED';
      throw err;
    }
    const saved = runtime.configStore.save(raw);
    runtime.config = saved;
    combinerWanted = Boolean(saved.combiner); // the saved config is the truth (the Settings form carries it)
    await startRuntime(configSpec(saved));
    runtime.hub.emit('state', null);
    return saved;
  };

  const http = new HttpServer({ routes: buildApiRoutes({ runtime }), publicDir, log });

  return {
    dataDir,
    get router() {
      return runtime.router;
    },
    runtime,
    async start({ port = 0, host = '127.0.0.1' } = {}) {
      if (configMode) {
        const fileStore = store || (dataDir ? new JsonFileStore({ dir: dataDir }) : new MemoryStore());
        runtime.configStore = new ConfigStore({ store: fileStore, log });
        let config = runtime.configStore.load();
        if (!config) {
          const found = await scan();
          const initial = {
            schemaVersion: SCHEMA_VERSION,
            amplifiers: found.map((f, i) => ({
              id: `spe${i + 1}`, name: `SPE ${f.model} (${f.path})`, kind: 'spe-serial', path: f.path, model: f.model,
              pgxlPort: FIRST_PGXL_PORT + i,
            })),
            combiner: false,
            pgxl: { enabled: true, host: '127.0.0.1' },
          };
          if (found.length > 0) {
            config = runtime.configStore.save(initial);
            log(`first start: ${found.length} amplifier(s) found on the serial ports`);
          } else {
            // nothing found (amplifier off, cable out): do not save an empty list, so the next start
            // scans the serial ports again; the Settings tab can still add and save an amplifier
            config = normalizeConfig(initial).config;
            log('first start: no amplifier found on the serial ports - scanning again on the next start');
          }
        }
        runtime.config = config;
        combinerWanted = Boolean(config.combiner);
        await startRuntime(configSpec(config));
      } else {
        await startRuntime(explicitSpec());
      }
      const info = await http.listen(port, host);
      const pgxlText = runtime.pgxlEndpoints.length
        ? `, PGXL endpoints on ${runtime.pgxlEndpoints.map((e) => `${e.host}:${e.port} (${e.target})`).join(', ')}`
        : '';
      log(`paxx listening on ${info.url}${pgxlText}`);
      return { ...info, pgxl: runtime.pgxlInfo, pgxlEndpoints: runtime.pgxlEndpoints };
    },
    async close() {
      await stopRuntime();
      await http.close();
    },
  };
}

module.exports = { createApp, PUBLIC_DIR, AMPLIFIER_KINDS };
