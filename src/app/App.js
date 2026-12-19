'use strict';

const path = require('node:path');
const { HttpServer } = require('../server/HttpServer');
const { buildApiRoutes } = require('../server/ApiRoutes');
const { BridgeRouter } = require('../core/bridge/BridgeRouter');
const { AmplifierService } = require('../core/amp/AmplifierService');
const { SpeExpertDriver } = require('../drivers/spe-expert/SpeExpertDriver');
const { SpeSimulator } = require('../drivers/spe-expert/SpeSimulator');
const { SerialPortTransport } = require('../adapters/SerialPortTransport');

/** UI files served to the browser and to the Electron window. */
const PUBLIC_DIR = path.join(__dirname, '..', '..', 'public');
/** Amplifier kinds the composition root can build: simulated SPE 2K-FA, the real one on a serial port, or none. */
const AMPLIFIER_KINDS = Object.freeze(['simulator', 'serial', 'none']);

/**
 * Composition root: the only place that constructs adapters and server parts.
 * Both the HTTP API / UI (source `http`) and a later PGXL endpoint (source `pgxl`) drive the same router
 * and the same amplifier - there is no mode switch (user decision 2026-12-19).
 * @param {{dataDir?: string|null, publicDir?: string, log?: Function, amplifier?: string,
 *          serialPath?: string|null, serialPortClass?: Function}} [options]
 *   amplifier 'serial' opens `serialPath` (e.g. COM5 / /dev/ttyUSB0) with the serialport package;
 *   `serialPortClass` is a test hook to inject a fake SerialPort.
 * @returns {{dataDir: string|null, router: object, start: Function, close: Function}}
 */
function createApp({
  dataDir = null, publicDir = PUBLIC_DIR, log = () => {}, amplifier = 'simulator',
  serialPath = null, serialPortClass = null,
} = {}) {
  if (!AMPLIFIER_KINDS.includes(amplifier)) throw new Error(`unknown amplifier kind: ${amplifier}`);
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
  const http = new HttpServer({ routes: buildApiRoutes({ router }), publicDir, log });

  return {
    dataDir,
    router,
    async start({ port = 0, host = '127.0.0.1' } = {}) {
      if (driver) await driver.start();
      const info = await http.listen(port, host);
      log(`paxx listening on ${info.url}`);
      return info;
    },
    async close() {
      if (driver) await driver.stop();
      await http.close();
    },
  };
}

module.exports = { createApp, PUBLIC_DIR, AMPLIFIER_KINDS };
