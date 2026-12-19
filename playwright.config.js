'use strict';
const { defineConfig } = require('@playwright/test');

// One worker: the UI tests share one server (and its simulated amplifier) and run in a fixed order;
// the manual project uses its own fresh server for the screenshot.
module.exports = defineConfig({
  testDir: 'web-tests',
  workers: 1,
  timeout: 20000,
  webServer: [
    { command: 'node web-tests/serve.js', env: { PORT: '3100' }, url: 'http://127.0.0.1:3100/api/v1/health', reuseExistingServer: false, timeout: 30000 },
    { command: 'node web-tests/serve.js', env: { PORT: '3102' }, url: 'http://127.0.0.1:3102/api/v1/health', reuseExistingServer: false, timeout: 30000 },
  ],
  projects: [
    { name: 'ui', testMatch: /ui\.spec\.js/, use: { baseURL: 'http://127.0.0.1:3100', viewport: { width: 1280, height: 900 } } },
    { name: 'manual', testMatch: /manual\.spec\.js/, use: { baseURL: 'http://127.0.0.1:3102', viewport: { width: 1280, height: 900 } } },
  ],
});
