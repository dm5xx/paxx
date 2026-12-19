'use strict';

const pkg = require('../../package.json');

/** Version of the HTTP API path (`/api/v1/...`). */
const API_VERSION = 1;

/**
 * Health answer: the server is up. Used by the start scripts and the tests.
 * @returns {{status: string, name: string, version: string}}
 */
function health() {
  return { status: 'ok', name: 'paxx', version: pkg.version };
}

/**
 * Routes of the HTTP API. Later phases add state, commands and the live stream here.
 * @returns {{method: string, path: string, handler: Function}[]}
 */
function buildApiRoutes() {
  return [
    { method: 'GET', path: '/api/v1/health', handler: ({ json }) => json(200, health()) },
  ];
}

module.exports = { API_VERSION, buildApiRoutes, health };
