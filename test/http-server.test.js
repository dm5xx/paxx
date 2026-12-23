'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { HttpServer } = require('../src/server/HttpServer');
const { Router } = require('../src/server/Router');

/** Temporary public dir with an index page, a binary file and a sub folder. */
function makePublic() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'paxx-public-'));
  fs.writeFileSync(path.join(dir, 'index.html'), '<!DOCTYPE html><title>Paxx</title>');
  fs.writeFileSync(path.join(dir, 'blob.bin'), Buffer.from([0, 1, 2, 3]));
  fs.mkdirSync(path.join(dir, 'sub'));
  return dir;
}

/** Starts an HttpServer on a free port. */
async function startServer(routes, publicDir) {
  const logs = [];
  const server = new HttpServer({ routes, publicDir, log: (m) => logs.push(m) });
  const info = await server.listen(0, '127.0.0.1');
  return { server, logs, port: info.port };
}

/** Plain http.get for paths that fetch would normalise. */
function rawGet(port, reqPath, method = 'GET') {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: reqPath, method }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('error', reject);
    req.end();
  });
}

test('Router matches method and path exactly', () => {
  const router = new Router([{ method: 'GET', path: '/api/v1/health', handler: () => {} }]);
  assert.equal(router.match('get', '/api/v1/health').path, '/api/v1/health');
  assert.equal(router.match('GET', '/api/v1/other'), null);
  assert.equal(router.match('POST', '/api/v1/health'), null);
  assert.equal(new Router().match('GET', '/'), null);
});

test('a route that throws answers 500 and is logged', async () => {
  const routes = [{ method: 'GET', path: '/api/v1/boom', handler: () => { throw new Error('kaputt'); } }];
  const { server, logs, port } = await startServer(routes, makePublic());
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/v1/boom`);
    assert.equal(res.status, 500);
    assert.deepEqual(await res.json(), { error: 'internal_error' });
    assert.deepEqual(logs, ['api /api/v1/boom: kaputt']);
  } finally {
    await server.close();
  }
});

test('only GET and HEAD are allowed on static files', async () => {
  const { server, port } = await startServer([], makePublic());
  try {
    const res = await rawGet(port, '/index.html', 'POST');
    assert.equal(res.status, 405);
    assert.deepEqual(JSON.parse(res.body), { error: 'method_not_allowed' });
  } finally {
    await server.close();
  }
});

test('HEAD answers the headers without a body', async () => {
  const { server, port } = await startServer([], makePublic());
  try {
    const res = await rawGet(port, '/index.html', 'HEAD');
    assert.equal(res.status, 200);
    assert.match(res.headers['content-type'], /text\/html/);
    assert.equal(res.body, '');
  } finally {
    await server.close();
  }
});

test('a path that climbs out of the public dir is not served', async () => {
  const { server, port } = await startServer([], makePublic());
  try {
    const res = await rawGet(port, '/..%2Fpackage.json');
    assert.equal(res.status, 404);
  } finally {
    await server.close();
  }
});

test('other file types are served as octet-stream, folders and missing files are 404', async () => {
  const { server, port } = await startServer([], makePublic());
  try {
    const blob = await rawGet(port, '/blob.bin');
    assert.equal(blob.status, 200);
    assert.equal(blob.headers['content-type'], 'application/octet-stream');
    assert.equal((await rawGet(port, '/sub')).status, 404);
    assert.equal((await rawGet(port, '/missing.html')).status, 404);
  } finally {
    await server.close();
  }
});

test('a port already in use rejects the listen call', async () => {
  const first = await startServer([], makePublic());
  const second = new HttpServer({ routes: [], publicDir: makePublic() });
  try {
    await assert.rejects(() => second.listen(first.port, '127.0.0.1'), { code: 'EADDRINUSE' });
  } finally {
    await second.close();
    await first.server.close();
  }
});

test('malformed request paths are refused and the server stays up', async () => {
  const { server, port } = await startServer([{ method: 'GET', path: '/api/ok', handler: (ctx) => ctx.json(200, { ok: true }) }], makePublic());
  try {
    // broken percent escape, NUL byte (fs throws synchronously), a target that is not a URL
    for (const bad of ['/%E0%A4%A', '/%00', '/index.html%00', '//']) {
      const res = await rawGet(port, bad);
      assert.ok(res.status === 400 || res.status === 404, `${bad} -> ${res.status}`);
    }
    assert.equal((await rawGet(port, '/')).status, 200, 'static files still served');
    assert.equal((await rawGet(port, '/api/ok')).status, 200, 'api still served');
  } finally {
    await server.close();
  }
});
