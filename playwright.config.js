'use strict';
const { defineConfig } = require('@playwright/test');

// One worker: the UI tests share one server (and its simulated amplifier) and run in a fixed order;
// the multi project has its own server with three amplifiers (two SPE, one RF-KIT); the manual project
// uses its own fresh servers for the screenshots: the single simulated amplifier (3102) and the demo
// server with three amplifiers: clean (3104), with an RF-KIT fault and RF in standby (3105) and in
// operating/transmitting state with combiner mode on (3106).
module.exports = defineConfig({
  testDir: 'web-tests',
  workers: 1,
  timeout: 20000,
  webServer: [
    { command: 'node web-tests/serve.js', env: { PORT: '3100' }, url: 'http://127.0.0.1:3100/api/v1/health', reuseExistingServer: false, timeout: 30000 },
    { command: 'node web-tests/serve.js', env: { PORT: '3102' }, url: 'http://127.0.0.1:3102/api/v1/health', reuseExistingServer: false, timeout: 30000 },
    { command: 'node web-tests/serve-multi.js', env: { PORT: '3103' }, url: 'http://127.0.0.1:3103/api/v1/health', reuseExistingServer: false, timeout: 30000 },
    { command: 'node web-tests/serve-demo.js', env: { PORT: '3104' }, url: 'http://127.0.0.1:3104/api/v1/health', reuseExistingServer: false, timeout: 30000 },
    { command: 'node web-tests/serve-demo.js', env: { PORT: '3105', DEMO: 'fault,rf', DEMO_PGXL_BASE: '19018' }, url: 'http://127.0.0.1:3105/api/v1/health', reuseExistingServer: false, timeout: 30000 },
    { command: 'node web-tests/serve-demo.js', env: { PORT: '3106', DEMO: 'operating', DEMO_PGXL_BASE: '19028' }, url: 'http://127.0.0.1:3106/api/v1/health', reuseExistingServer: false, timeout: 30000 },
  ],
  projects: [
    { name: 'ui', testMatch: /ui\.spec\.js/, use: { baseURL: 'http://127.0.0.1:3100', viewport: { width: 1280, height: 900 } } },
    { name: 'multi', testMatch: /ui-multi\.spec\.js/, use: { baseURL: 'http://127.0.0.1:3103', viewport: { width: 1280, height: 900 } } },
    { name: 'manual', testMatch: /manual\.spec\.js/, use: { baseURL: 'http://127.0.0.1:3102', viewport: { width: 1280, height: 900 } } },
  ],
});
