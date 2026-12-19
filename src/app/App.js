'use strict';

const path = require('node:path');
const { EventEmitter } = require('node:events');
const { HttpServer } = require('../server/HttpServer');
const { buildApiRoutes } = require('../server/ApiRoutes');
const { BridgeRouter } = require('../core/bridge/BridgeRouter');
const { AmplifierService } = require('../core/amp/AmplifierService');
const { GroupAmplifierService } = require('../core/amp/GroupAmplifierService');
const { AutoOperate } = require('../core/automation/AutoOperate');
const { ConfigStore, SCHEMA_VERSION, normalizeConfig } = require('../core/config/ConfigStore');
const { SpeExpertDriver } = require('../drivers/spe-expert/SpeExpertDriver');
const { SpeSimulator } = require('../drivers/spe-expert/SpeSimulator');
const { scanSpePorts } = require('../drivers/spe-expert/SpeScanner');
const { SerialPortTransport } = require('../adapters/SerialPortTransport');
const { SerialHelperTransport } = require('../adapters/SerialHelperTransport');
const { PgxlServer } = require('../endpoints/pgxl/PgxlServer');
const { JsonFileStore, MemoryStore } = require('../adapters/JsonFileStore');

/** UI files served to the browser and to the Electron window. */
const PUBLIC_DIR = path.join(__dirname, '..', '..', 'public');
/** Explicit amplifier kinds (tests and special runs); otherwise the stored config decides. */
const AMPLIFIER_KINDS = Object.freeze(['simulator', 'serial', 'none']);
/** Retry delay when a serial port cannot be opened (amplifier still off, port busy). */
const RETRY_MS = 5000;

/**
 * Composition root. Normal start (Electron app, `npm start` without PAXX_AMPLIFIER): reads data/config.json;
 * on the very first start it scans the serial ports for SPE amplifiers, writes the config and builds the
 * amplifiers from it (two amplifiers with `combined` form one combiner group; the PGXL endpoint listens on
 * the configured port). With `amplifier: 'simulator' | 'serial' | 'none'` an explicit setup is built instead
 * (tests, special runs).
 * @param {object} [options]
 * @returns {{dataDir: string|null, router: object|null, runtime: object, start: Function, close: Function}}
 */
function createApp({
  dataDir = null, publicDir = PUBLIC_DIR, log = () => {}, amplifier = null,
  serialPath = null, serialPortClass = null, pgxlPort = undefined, pgxlHost = undefined, pgxlEarlyReplyMs = 0,
  serialPortLister = null, store = null, retryMs = RETRY_MS, earlyReplyMs = 150, simulatorLatencyMs = 0,
} = {}) {
  if (amplifier !== null && !AMPLIFIER_KINDS.includes(amplifier)) throw new Error(`unknown amplifier kind: ${amplifier}`);
  if (amplifier === 'serial' && !serialPath) throw new Error('amplifier "serial" needs a serial path (e.g. COM5)');
  if (pgxlPort !== undefined && pgxlPort !== null && (!Number.isInteger(pgxlPort) || pgxlPort < 0 || pgxlPort > 65535)) {
    throw new Error(`invalid pgxl port: ${pgxlPort}`);
  }
  const configMode = amplifier === null;
  let autoOperateWanted = false; // survives a reconfiguration (settings saved while auto operate is on)
  const runtime = {
    hub: new EventEmitter(),
    router: null,
    drivers: [],
    names: new Map(),
    pgxl: null,
    pgxlInfo: null,
    pgxlError: null,
    config: null,
    configStore: null,
    editable: configMode,
    retryTimers: new Set(),
    earlyReplyMs,
  };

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
    if (runtime.pgxl) {
      try {
        await runtime.pgxl.close();
      } catch (e) {
        log(`closing the PGXL endpoint failed: ${e.message}`);
      }
      runtime.pgxl = null;
      runtime.pgxlInfo = null;
    }
    if (runtime.autoOperate) {
      runtime.autoOperate.stop();
      runtime.autoOperate = null;
    }
    runtime.router = null;
    runtime.names = new Map();
  }

  /** Builds router, amplifier services, drivers and the PGXL endpoint from a spec. */
  async function startRuntime(spec) {
    await stopRuntime();
    const router = new BridgeRouter({ log });
    router.on('state', (snap) => runtime.hub.emit('state', snap));
    const services = [];
    for (const amp of spec.amplifiers) {
      const driver = new SpeExpertDriver({ transport: amp.transport(), model: amp.model, log });
      runtime.drivers.push(driver);
      services.push(new AmplifierService({ id: amp.id, driver, log }));
      runtime.names.set(amp.id, amp.name);
      startDriverWithRetry(driver, amp.id);
    }
    if (spec.combined && services.length > 1) {
      router.addAmplifier(new GroupAmplifierService({ id: 'combined', members: services, log }));
      runtime.names.set('combined', `Combined (${services.length} amplifiers)`);
      // the members stay addressable on their own (power level per amplifier: /api/v1/commands?amplifier=)
      for (const service of services) router.addAmplifier(service);
    } else {
      for (const service of services) router.addAmplifier(service);
    }
    runtime.router = router;
    if (runtime.autoOperate) runtime.autoOperate.stop();
    runtime.autoOperate = new AutoOperate({
      router, log, onChange: () => runtime.hub.emit('state', null),
    });
    if (autoOperateWanted) runtime.autoOperate.setEnabled(true);
    if (spec.pgxl && spec.pgxl.enabled) {
      const server = new PgxlServer({
        router, port: spec.pgxl.port, host: spec.pgxl.host, earlyReplyDelayMs: pgxlEarlyReplyMs, log,
      });
      try {
        runtime.pgxlInfo = await server.listen();
        runtime.pgxl = server;
        runtime.pgxlError = null;
      } catch (e) {
        runtime.pgxlError = e.message;
        log(`PGXL endpoint not started: ${e.message}`);
      }
    }
  }

  function explicitSpec() {
    const amplifiers = [];
    if (amplifier === 'simulator') {
      amplifiers.push({
        id: 'spe', name: 'Simulator', model: '2K-FA',
        transport: () => new SpeSimulator({ latencyMs: simulatorLatencyMs }),
      });
    } else if (amplifier === 'serial') {
      amplifiers.push({
        id: 'spe',
        name: `SPE (${serialPath})`,
        model: '2K-FA',
        transport: () => makeTransport(serialPath),
      });
    }
    const wantPgxl = pgxlPort !== undefined && pgxlPort !== null;
    return {
      amplifiers,
      combined: false,
      pgxl: { enabled: wantPgxl, port: wantPgxl ? pgxlPort : 9008, host: pgxlHost || '127.0.0.1' },
    };
  }

  function configSpec(config) {
    return {
      amplifiers: config.amplifiers.map((amp) => ({
        id: amp.id,
        name: amp.name,
        model: amp.model,
        transport: () => makeTransport(amp.path),
      })),
      combined: config.combined,
      pgxl: config.pgxl,
    };
  }

  // hooks for the API routes (settings page and the auto operate switch)
  runtime.listPorts = listPorts;
  runtime.scan = scan;
  runtime.setAutoOperate = (enabled) => {
    autoOperateWanted = Boolean(enabled);
    if (!runtime.autoOperate) return null;
    const status = runtime.autoOperate.setEnabled(enabled);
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
            })),
            combined: found.length > 1,
            pgxl: { enabled: true, port: 9008, host: '127.0.0.1' },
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
        await startRuntime(configSpec(config));
      } else {
        await startRuntime(explicitSpec());
      }
      const info = await http.listen(port, host);
      log(`paxx listening on ${info.url}${runtime.pgxlInfo ? `, PGXL endpoint on ${runtime.pgxlInfo.host}:${runtime.pgxlInfo.port}` : ''}`);
      return { ...info, pgxl: runtime.pgxlInfo };
    },
    async close() {
      await stopRuntime();
      await http.close();
    },
  };
}

module.exports = { createApp, PUBLIC_DIR, AMPLIFIER_KINDS };
