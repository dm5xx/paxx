'use strict';

const path = require('node:path');
const { HttpServer } = require('../server/HttpServer');
const { buildApiRoutes } = require('../server/ApiRoutes');

/** UI files served to the browser and to the Electron window. */
const PUBLIC_DIR = path.join(__dirname, '..', '..', 'public');

/**
 * Composition root: the only place that constructs adapters and server parts. Later phases add the amplifier
 * drivers, the bridge router and the PGXL endpoint here.
 * @param {{dataDir?: string|null, publicDir?: string, log?: Function}} [options]
 * @returns {{dataDir: string|null, start: (listen?: {port?: number, host?: string}) => Promise<{host: string, port: number, url: string}>, close: () => Promise<void>}}
 */
function createApp({ dataDir = null, publicDir = PUBLIC_DIR, log = () => {} } = {}) {
  const http = new HttpServer({ routes: buildApiRoutes(), publicDir, log });

  return {
    dataDir,
    async start({ port = 0, host = '127.0.0.1' } = {}) {
      const info = await http.listen(port, host);
      log(`paxx listening on ${info.url}`);
      return info;
    },
    close: () => http.close(),
  };
}

module.exports = { createApp, PUBLIC_DIR };
