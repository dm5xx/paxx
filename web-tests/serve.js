'use strict';
// Starts Paxx with the simulated SPE 2K-FA for the Playwright runs (PORT, default 3100).
process.env.PAXX_PORT = process.env.PORT || '3100';
process.env.PAXX_HOST = '127.0.0.1';
process.env.PAXX_AMPLIFIER = 'simulator'; // deterministic UI tests, no serial scan, no config file
process.env.PAXX_PGXL_PORT = 'off'; // two test servers must not fight over port 9008
require('../src/index.js');
