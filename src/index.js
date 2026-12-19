'use strict';

// Standalone entry (Docker, a terminal, tests by hand): `node src/index.js`.
// The Electron shell (electron/main.js) starts the same app inside the main process.
const { createApp } = require('./app/App');
const pkg = require('../package.json');

async function main() {
  const app = createApp({
    dataDir: process.env.PAXX_DATA_DIR || null,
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
