'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../src/app/App');
const pkg = require('../package.json');

/** Starts the app on a free loopback port (no amplifier, no config file). */
async function start() {
  const app = createApp({ log: () => {}, amplifier: 'none' });
  const info = await app.start({ port: 0 });
  return { app, base: info.url };
}

test('GET /api/v1/health answers ok with name and version', async () => {
  const { app, base } = await start();
  try {
    const res = await fetch(`${base}/api/v1/health`);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type'), /application\/json/);
    assert.deepEqual(await res.json(), { status: 'ok', name: 'paxx', version: pkg.version });
  } finally {
    await app.close();
  }
});

test('GET / serves the UI index page', async () => {
  const { app, base } = await start();
  try {
    const res = await fetch(`${base}/`);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type'), /text\/html/);
    assert.match(await res.text(), /<title>Paxx<\/title>/);
  } finally {
    await app.close();
  }
});

test('GET /style.css serves the stylesheet', async () => {
  const { app, base } = await start();
  try {
    const res = await fetch(`${base}/style.css`);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type'), /text\/css/);
  } finally {
    await app.close();
  }
});

test('unknown API path answers 404 json', async () => {
  const { app, base } = await start();
  try {
    const res = await fetch(`${base}/api/v1/nope`);
    assert.equal(res.status, 404);
    assert.deepEqual(await res.json(), { error: 'not_found', path: '/api/v1/nope' });
  } finally {
    await app.close();
  }
});

test('start reports the bound address and close can be called twice', async () => {
  const app = createApp({ log: () => {}, amplifier: 'none' });
  const info = await app.start({ port: 0 });
  assert.equal(info.host, '127.0.0.1');
  assert.equal(info.url, `http://127.0.0.1:${info.port}`);
  await app.close();
  await app.close();
});
