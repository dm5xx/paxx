'use strict';

// Standalone entry (Docker, a terminal, tests by hand): `node src/index.js`.
// The Electron shell (electron/main.js) starts the same app inside the main process.
// Environment: PAXX_PORT, PAXX_HOST, PAXX_DATA_DIR, PAXX_AMPLIFIER (simulator | serial | rfkit-simulator |
// none), PAXX_SERIAL_PORT (e.g. COM5 for PAXX_AMPLIFIER=serial), PAXX_PGXL_PORT (default 9008, 'off'
// disables), PAXX_PGXL_HOST (default 127.0.0.1, e.g. 0.0.0.0 for clients on the LAN).
const { createApp } = require('./app/App');
const pkg = require('../package.json');

async function main() {
  // Normal start: data/config.json decides (first start scans the serial ports for SPE amplifiers).
  // Overrides for special runs: PAXX_AMPLIFIER (simulator | serial | rfkit-simulator | none),
  // PAXX_SERIAL_PORT, PAXX_PGXL_PORT (when PAXX_AMPLIFIER is set), PAXX_PGXL_HOST; PAXX_DATA_DIR.
  const path = require('node:path');
  const options = {
    dataDir: process.env.PAXX_DATA_DIR || path.join(process.cwd(), 'data'),
    log: (msg) => console.log(msg),
  };
  if (process.env.PAXX_AMPLIFIER) {
    options.amplifier = process.env.PAXX_AMPLIFIER;
    options.serialPath = process.env.PAXX_SERIAL_PORT || null;
    if (process.env.PAXX_PGXL_PORT !== undefined) {
      options.pgxlPort = process.env.PAXX_PGXL_PORT === 'off' || process.env.PAXX_PGXL_PORT === ''
        ? null : Number(process.env.PAXX_PGXL_PORT);
    }
    if (process.env.PAXX_PGXL_HOST) options.pgxlHost = process.env.PAXX_PGXL_HOST;
  }
  const app = createApp(options);
  const info = await app.start({
    port: Number(process.env.PAXX_PORT || 0),
    host: process.env.PAXX_HOST || '127.0.0.1',
  });
  console.log(`Paxx ${pkg.version} on ${info.url}`);
  const stop = () => app.close().finally(() => process.exit(0));
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
