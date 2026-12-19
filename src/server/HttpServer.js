'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { Router } = require('./Router');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

/**
 * Local HTTP server of Paxx. `/api/...` goes to the API routes, every other GET or HEAD to a file below
 * `publicDir`. It owns the socket and the JSON plumbing only; the routes live in ApiRoutes (and later
 * CommandRoutes / LiveRoutes).
 */
class HttpServer {
  /**
   * @param {{routes: {method: string, path: string, handler: Function}[], publicDir: string, log?: Function}} options
   */
  constructor({ routes, publicDir, log = () => {} }) {
    this.router = new Router(routes);
    this.publicDir = path.resolve(publicDir);
    this.log = log;
    this.server = null;
    this.sockets = new Set();
  }

  /** Entry for every request from the HTTP server. */
  handle(req, res) {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (url.pathname.startsWith('/api/')) return this.handleApi(req, res, url);
    return this.handleStatic(req, res, url);
  }

  handleApi(req, res, url) {
    const route = this.router.match(req.method, url.pathname);
    if (!route) return sendJson(res, 404, { error: 'not_found', path: url.pathname });
    const ctx = { url, query: url.searchParams, json: (status, body) => sendJson(res, status, body) };
    try {
      route.handler(ctx);
    } catch (e) {
      this.log(`api ${url.pathname}: ${e.message}`);
      sendJson(res, 500, { error: 'internal_error' });
    }
  }

  handleStatic(req, res, url) {
    if (req.method !== 'GET' && req.method !== 'HEAD') return sendJson(res, 405, { error: 'method_not_allowed' });
    const rel = url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname).replace(/^\/+/, '');
    const file = path.resolve(this.publicDir, rel);
    // a path that climbs out of publicDir is not served, whatever it looks like after URL normalisation
    if (file !== this.publicDir && !file.startsWith(this.publicDir + path.sep)) return sendJson(res, 404, { error: 'not_found' });
    fs.readFile(file, (err, data) => {
      if (err) return sendJson(res, 404, { error: 'not_found' });
      res.writeHead(200, {
        'content-type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
        'cache-control': 'no-cache',
      });
      res.end(req.method === 'HEAD' ? undefined : data);
    });
  }

  /**
   * @param {number} [port]  0 = any free port
   * @param {string} [host]  default loopback only
   * @returns {Promise<{host: string, port: number, url: string}>}
   */
  listen(port = 0, host = '127.0.0.1') {
    this.server = http.createServer((req, res) => this.handle(req, res));
    this.server.on('connection', (socket) => {
      this.sockets.add(socket);
      socket.on('close', () => this.sockets.delete(socket));
    });
    return new Promise((resolve, reject) => {
      this.server.once('error', reject);
      this.server.listen(port, host, () => {
        const address = this.server.address();
        resolve({ host: address.address, port: address.port, url: `http://${address.address}:${address.port}` });
      });
    });
  }

  /** Closes the listener and every open connection. */
  close() {
    if (!this.server) return Promise.resolve();
    const server = this.server;
    this.server = null;
    for (const socket of this.sockets) socket.destroy();
    this.sockets.clear();
    return new Promise((resolve) => server.close(() => resolve()));
  }
}

function sendJson(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(payload),
  });
  res.end(payload);
}

module.exports = { HttpServer, MIME };
