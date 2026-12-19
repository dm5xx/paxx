'use strict';

// Standalone entry (Docker, a terminal, tests by hand): `node src/index.js`.
// The Electron shell (electron/main.js) starts the same app inside the main process.
// Environment: PAXX_PORT, PAXX_HOST, PAXX_DATA_DIR, PAXX_AMPLIFIER (simulator | serial | none),
// PAXX_SERIAL_PORT (e.g. COM5 for PAXX_AMPLIFIER=serial), PAXX_PGXL_PORT (default 9008, 'off' disables),
// PAXX_PGXL_HOST (default 127.0.0.1, e.g. 0.0.0.0 for clients on the LAN).
const { createApp } = require('./app/App');
const pkg = require('../package.json');

async function main() {
  // PGXL endpoint: on port 9008 by default, PAXX_PGXL_PORT=off disables it, PAXX_PGXL_HOST for LAN access.
  const pgxlEnv = process.env.PAXX_PGXL_PORT === undefined ? '9008' : process.env.PAXX_PGXL_PORT;
  const pgxlPort = pgxlEnv === 'off' || pgxlEnv === '' ? null : Number(pgxlEnv);
  const app = createApp({
    dataDir: process.env.PAXX_DATA_DIR || null,
    amplifier: process.env.PAXX_AMPLIFIER || 'simulator',
    serialPath: process.env.PAXX_SERIAL_PORT || null,
    pgxlPort,
    pgxlHost: process.env.PAXX_PGXL_HOST || '127.0.0.1',
    log: (msg) => console.log(msg),
  });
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
