'use strict';

const path = require('node:path');
const { HttpServer } = require('../server/HttpServer');
const { buildApiRoutes } = require('../server/ApiRoutes');
const { BridgeRouter } = require('../core/bridge/BridgeRouter');
const { AmplifierService } = require('../core/amp/AmplifierService');
const { SpeExpertDriver } = require('../drivers/spe-expert/SpeExpertDriver');
const { SpeSimulator } = require('../drivers/spe-expert/SpeSimulator');
const { SerialPortTransport } = require('../adapters/SerialPortTransport');
const { PgxlServer } = require('../endpoints/pgxl/PgxlServer');

/** UI files served to the browser and to the Electron window. */
const PUBLIC_DIR = path.join(__dirname, '..', '..', 'public');
/** Amplifier kinds the composition root can build: simulated SPE 2K-FA, the real one on a serial port, or none. */
const AMPLIFIER_KINDS = Object.freeze(['simulator', 'serial', 'none']);

/**
 * Composition root: the only place that constructs adapters and server parts.
 * Both the HTTP API / UI (source `http`) and a later PGXL endpoint (source `pgxl`) drive the same router
 * and the same amplifier - there is no mode switch (user decision 2026-12-19).
 * @param {{dataDir?: string|null, publicDir?: string, log?: Function, amplifier?: string,
 *          serialPath?: string|null, serialPortClass?: Function, pgxlPort?: number|null,
 *          pgxlHost?: string, pgxlEarlyReplyMs?: number}} [options]
 *   amplifier 'serial' opens `serialPath` (e.g. COM5 / /dev/ttyUSB0) with the serialport package;
 *   `serialPortClass` is a test hook to inject a fake SerialPort.
 *   pgxlPort: number enables the PowerGenius XL endpoint (0 = any free port), null = off.
 * @returns {{dataDir: string|null, router: object, start: Function, close: Function}}
 */
function createApp({
  dataDir = null, publicDir = PUBLIC_DIR, log = () => {}, amplifier = 'simulator',
  serialPath = null, serialPortClass = null, pgxlPort = null, pgxlHost = '127.0.0.1', pgxlEarlyReplyMs = 0,
} = {}) {
  if (!AMPLIFIER_KINDS.includes(amplifier)) throw new Error(`unknown amplifier kind: ${amplifier}`);
  if (pgxlPort !== null && (!Number.isInteger(pgxlPort) || pgxlPort < 0 || pgxlPort > 65535)) {
    throw new Error(`invalid pgxl port: ${pgxlPort}`);
  }
  const router = new BridgeRouter({ log });
  let driver = null;
  if (amplifier === 'simulator') {
    driver = new SpeExpertDriver({ transport: new SpeSimulator(), log });
  } else if (amplifier === 'serial') {
    if (!serialPath) throw new Error('amplifier "serial" needs a serial path (e.g. COM5)');
    const transport = new SerialPortTransport({ path: serialPath, log, SerialPort: serialPortClass });
    driver = new SpeExpertDriver({ transport, log });
  }
  if (driver) router.addAmplifier(new AmplifierService({ id: 'spe', driver, log }));
  const pgxl = pgxlPort === null
    ? null
    : new PgxlServer({ router, port: pgxlPort, host: pgxlHost, earlyReplyDelayMs: pgxlEarlyReplyMs, log });
  const http = new HttpServer({ routes: buildApiRoutes({ router }), publicDir, log });

  return {
    dataDir,
    router,
    async start({ port = 0, host = '127.0.0.1' } = {}) {
      if (driver) await driver.start();
      const info = await http.listen(port, host);
      const pgxlInfo = pgxl ? await pgxl.listen() : null;
      log(`paxx listening on ${info.url}${pgxlInfo ? `, PGXL endpoint on ${pgxlInfo.host}:${pgxlInfo.port}` : ''}`);
      return { ...info, pgxl: pgxlInfo };
    },
    async close() {
      if (driver) await driver.stop();
      if (pgxl) await pgxl.close();
      await http.close();
    },
  };
}

module.exports = { createApp, PUBLIC_DIR, AMPLIFIER_KINDS };
