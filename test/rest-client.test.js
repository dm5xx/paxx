'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { request, MAX_BODY_BYTES } = require('../src/adapters/HttpRestClient');

/** Local HTTP server for the client tests; handler(req, res) decides the answer. */
async function withServer(handler, run) {
  const server = http.createServer(handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  try {
    return await run(port);
  } finally {
    if (typeof server.closeAllConnections === 'function') server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
}

test('request answers status and body for GET and JSON PUT/POST', async () => {
  const seen = [];
  await withServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      seen.push({
        method: req.method, url: req.url, type: req.headers['content-type'], connection: req.headers.connection, body,
      });
      if (req.url === '/info') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end('{"device":"RF2K-S"}');
        return;
      }
      if (req.url === '/operate-mode' && req.method === 'PUT') {
        res.writeHead(200);
        res.end('{"operate_mode":"OPERATE"}');
        return;
      }
      if (req.url === '/missing') {
        res.writeHead(404);
        res.end('nope');
        return;
      }
      res.writeHead(500);
      res.end('');
    });
  }, async (port) => {
    const info = await request({ host: '127.0.0.1', port, path: '/info' });
    assert.deepEqual(info, { status: 200, body: '{"device":"RF2K-S"}' });
    const put = await request({
      host: '127.0.0.1', port, method: 'PUT', path: '/operate-mode', body: '{"operate_mode":"OPERATE"}',
    });
    assert.equal(put.status, 200);
    assert.equal(put.body, '{"operate_mode":"OPERATE"}');
    const missing = await request({ host: '127.0.0.1', port, path: '/missing' });
    assert.deepEqual(missing, { status: 404, body: 'nope' });
    const failed = await request({ host: '127.0.0.1', port, path: '/broken' });
    assert.equal(failed.status, 500);
    assert.equal(seen[1].method, 'PUT');
    assert.equal(seen[1].type, 'application/json');
    assert.equal(seen[1].body, '{"operate_mode":"OPERATE"}');
    assert.equal(seen[1].url, '/operate-mode');
    assert.equal(seen[1].connection, 'close');
  });
});

test('an object body is sent as JSON; a reply larger than the cap is a transport failure', async () => {
  await withServer((req, res) => {
    if (req.url === '/big') {
      res.writeHead(200);
      res.end('x'.repeat(MAX_BODY_BYTES + 10));
      return;
    }
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      res.writeHead(200);
      res.end(body);
    });
  }, async (port) => {
    await assert.rejects(() => request({ host: '127.0.0.1', port, path: '/big' }), /larger than/);
    const echo = await request({ host: '127.0.0.1', port, method: 'PUT', path: '/echo', body: { a: 1 } });
    assert.equal(echo.body, '{"a":1}');
  });
});

test('a server that does not answer in time, a broken reply and a refused port reject', async () => {
  await withServer((req, res) => {
    if (req.url === '/cut') {
      res.writeHead(200, { 'content-length': '100' });
      res.write('partial');
      res.destroy();
    }
    // /slow: never answers
  }, async (port) => {
    await assert.rejects(() => request({ host: '127.0.0.1', port, path: '/slow', timeoutMs: 60 }), /timeout after 60 ms/);
    await assert.rejects(() => request({ host: '127.0.0.1', port, path: '/cut', timeoutMs: 500 }),
      /aborted|ECONNRESET|socket hang up/i);
  });
  await assert.rejects(() => request({ host: '127.0.0.1', port: 1, path: '/info', timeoutMs: 500 }),
    /ECONNREFUSED|connect/i);
  await assert.rejects(() => request({ path: '/info' }), /host is required/);
});
