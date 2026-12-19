'use strict';

const http = require('node:http');

/** No RF-KIT REST reply is larger than a few hundred bytes; a bigger body is not that device. */
const MAX_BODY_BYTES = 64 * 1024;
/** One timeout for the whole request (an inactivity timeout would let a trickling peer hold it forever). */
const DEFAULT_TIMEOUT_MS = 4000;

/**
 * Minimal plain-HTTP JSON transport for device REST APIs (the RF-KIT amplifier's REST server,
 * RFKIT API 0.9.0: HTTP/1.1 + JSON on port 8080, no login).
 *
 * request({host, port, method, path, body?, timeoutMs?}) -> Promise<{status, body}>
 *   status: HTTP status code; body: reply text (the caller parses it).
 *   Transport failures (refused, reset, timeout, oversized body) reject with an Error.
 *   An HTTP error status (4xx/5xx) is the device answering, so it resolves.
 *
 * Boundary hygiene (the peer is a LAN device): bodies capped at 64 KiB while streaming, no redirects
 * followed, `connection: close` (one request per connection, also no keep-alive state to go stale).
 */
function request({
  host, port = 80, method = 'GET', path = '/', body = null, timeoutMs = DEFAULT_TIMEOUT_MS,
} = {}) {
  if (!host) return Promise.reject(new Error('host is required'));
  return new Promise((resolve, reject) => {
    const payload = body === null || body === undefined
      ? null
      : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body), 'utf8');
    const headers = { connection: 'close' };
    if (payload) {
      headers['content-type'] = 'application/json';
      headers['content-length'] = String(payload.length);
    }
    let settled = false;
    let timer = null;
    const done = (error, value) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      if (error) reject(error);
      else resolve(value);
    };
    const req = http.request({ host, port, method, path, headers, agent: false }, (res) => {
      const chunks = [];
      let size = 0;
      res.on('data', (chunk) => {
        size += chunk.length;
        if (size > MAX_BODY_BYTES) {
          req.destroy();
          done(new Error(`reply larger than ${MAX_BODY_BYTES} bytes`));
          return;
        }
        chunks.push(chunk);
      });
      res.on('end', () => done(null, { status: res.statusCode, body: Buffer.concat(chunks).toString('utf8') }));
      res.on('error', (e) => done(e));
      res.on('aborted', () => done(new Error('reply aborted')));
    });
    timer = setTimeout(() => {
      req.destroy();
      done(new Error(`request timeout after ${timeoutMs} ms`));
    }, timeoutMs);
    if (typeof timer.unref === 'function') timer.unref();
    req.on('error', (e) => done(e));
    if (payload) req.write(payload);
    req.end();
  });
}

module.exports = { request, MAX_BODY_BYTES, DEFAULT_TIMEOUT_MS };
