'use strict';

const net = require('node:net');
const { createApp } = require('../src/app/App');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Minimal PGXL client on a real socket: reads lines, sends C<seq>|<cmd>, waits for lines. */
class TestClient {
  constructor(socket) {
    this.socket = socket;
    this.buffer = '';
    this.lines = [];
    this.waiters = [];
    socket.on('data', (chunk) => {
      this.buffer += chunk.toString('latin1');
      let i = this.buffer.indexOf('\n');
      while (i >= 0) {
        const line = this.buffer.slice(0, i).replace(/\r$/, '');
        this.buffer = this.buffer.slice(i + 1);
        this.deliver(line);
        i = this.buffer.indexOf('\n');
      }
    });
  }

  deliver(line) {
    const index = this.waiters.findIndex((w) => w.match(line));
    if (index >= 0) {
      const waiter = this.waiters.splice(index, 1)[0];
      clearTimeout(waiter.timer);
      waiter.resolve(line);
      return;
    }
    this.lines.push(line);
  }

  static connect(port) {
    return new Promise((resolve, reject) => {
      const socket = net.connect(port, '127.0.0.1');
      socket.once('connect', () => resolve(new TestClient(socket)));
      socket.once('error', reject);
    });
  }

  waitLine(match, timeoutMs = 4000) {
    const index = this.lines.findIndex(match);
    if (index >= 0) return Promise.resolve(this.lines.splice(index, 1)[0]);
    return new Promise((resolve, reject) => {
      const waiter = { match, resolve };
      waiter.timer = setTimeout(() => {
        this.waiters.splice(this.waiters.indexOf(waiter), 1);
        reject(new Error('line timeout'));
      }, timeoutMs);
      this.waiters.push(waiter);
    });
  }

  send(seq, command) {
    this.socket.write(`C${seq}|${command}\n`);
  }

  async request(seq, command) {
    this.send(seq, command);
    return this.waitLine((line) => line.startsWith(`R${seq}|`));
  }

  close() {
    this.socket.destroy();
  }
}

/** Polls GET /api/v1/state until the predicate holds. */
async function waitState(base, predicate, timeoutMs = 4000) {
  const start = Date.now();
  for (;;) {
    const body = await (await fetch(`${base}/api/v1/state`)).json();
    if (predicate(body)) return body;
    if (Date.now() - start > timeoutMs) throw new Error('state timeout');
    await sleep(10);
  }
}

/** Paxx with the simulated amplifier and the PGXL endpoint on a free port. */
async function startEndpoint(options = {}) {
  const app = createApp({ log: () => {}, amplifier: 'simulator', pgxlPort: 0, ...options });
  const info = await app.start({ port: 0 });
  if (options.amplifier !== 'none') await waitState(info.url, (b) => b.link === 'connected');
  return { app, base: info.url, pgxlPort: info.pgxl.port };
}

module.exports = { TestClient, waitState, startEndpoint, sleep };
