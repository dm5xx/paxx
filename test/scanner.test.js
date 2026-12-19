'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { scanSpePorts, probeTransport } = require('../src/drivers/spe-expert/SpeScanner');
const { SerialPortTransport } = require('../src/adapters/SerialPortTransport');
const { SpeSimulator } = require('../src/drivers/spe-expert/SpeSimulator');

/** Fake SerialPort: with a simulator behind the port it answers like a real amplifier. */
function fakePortClass(sims) {
  return class FakePort extends EventEmitter {
    constructor(options) {
      super();
      this.options = options;
      this.sim = sims[options.path] || null;
      if (this.sim) this.sim.on('data', (chunk) => this.emit('data', chunk));
    }

    open(cb) {
      cb(null);
    }

    write(buffer, cb) {
      if (this.sim) this.sim.write(buffer);
      cb(null);
    }

    set(settings, cb) {
      cb(null);
    }

    close(cb) {
      cb(null);
    }
  };
}

/** Transport over a fake SerialPort class (SerialPortTransport), like the app's real serial path. */
function transportFor(Port, portPath) {
  return new SerialPortTransport({ path: portPath, SerialPort: Port, log: () => {} });
}

test('the scanner finds SPE amplifiers on the ports that answer with a valid status frame', async () => {
  const sims = { COM3: new SpeSimulator({ id: '20K' }), COM4: new SpeSimulator({ id: '13K' }) };
  const Port = fakePortClass(sims);
  const found = await scanSpePorts({
    makeTransport: (portPath) => transportFor(Port, portPath),
    list: async () => [{ path: 'COM3', manufacturer: 'FTDI' }, { path: 'COM4' }, { path: 'COM5' }, { path: 'COMERR' }],
    timeoutMs: 80,
  });
  assert.deepEqual(found.map((f) => [f.path, f.model]), [['COM3', '2K-FA'], ['COM4', '1.3K-FA']]);
  assert.equal(found[0].manufacturer, 'FTDI');
  assert.equal(found[1].manufacturer, undefined);
});

test('a silent port is skipped after the timeout; a failing open gives null', async () => {
  const Port = fakePortClass({});
  const started = Date.now();
  const silent = await scanSpePorts({
    makeTransport: (portPath) => transportFor(Port, portPath),
    list: async () => [{ path: 'COM9' }],
    timeoutMs: 60,
  });
  assert.deepEqual(silent, []);
  assert.ok(Date.now() - started >= 40);

  class OpenFail extends EventEmitter {
    open(cb) {
      cb(new Error('access denied'));
    }

    close(cb) {
      cb(null);
    }
  }
  assert.equal(await probeTransport(transportFor(OpenFail, 'COM1'), 60), null);

  class Broken {
    constructor() {
      throw new Error('no such port');
    }
  }
  const result = await scanSpePorts({
    makeTransport: (portPath) => transportFor(Broken, portPath),
    list: async () => [{ path: 'X' }],
    timeoutMs: 60,
  });
  assert.deepEqual(result, []);

  // makeTransport returning nothing (or throwing) skips the port
  const skipped = await scanSpePorts({
    makeTransport: (portPath) => {
      if (portPath === 'COMX') throw new Error('boom');
      return null;
    },
    list: async () => [{ path: 'COMX' }, { path: 'COMY' }],
    timeoutMs: 60,
  });
  assert.deepEqual(skipped, []);
});

test('probeTransport waits through an invalid status payload and needs its options', async () => {
  const { sumBytes } = require('../src/drivers/spe-expert/frames');
  const junk = Buffer.alloc(67, 0x41); // checksum ok, but not a status CSV
  const sum = sumBytes(junk);
  const frame = Buffer.concat([Buffer.from([0xaa, 0xaa, 0xaa, 0x43]), junk, Buffer.from([sum & 0xff, (sum >> 8) & 0xff, 0x0d, 0x0a])]);
  const sim = new SpeSimulator({ id: '13K' });
  class TwoFrames extends EventEmitter {
    constructor() {
      super();
      sim.on('data', (chunk) => this.emit('data', chunk));
    }

    open() {
      return Promise.resolve();
    }

    close() {
      return Promise.resolve();
    }

    write(buffer) {
      this.emit('data', frame);
      sim.write(buffer);
      return Promise.resolve();
    }
  }
  assert.equal(await probeTransport(new TwoFrames(), 200), '1.3K-FA');
  class WriteFails extends EventEmitter {
    open() {
      return Promise.resolve();
    }

    close() {
      return Promise.resolve();
    }

    write() {
      return Promise.reject(new Error('write failed'));
    }
  }
  assert.equal(await probeTransport(new WriteFails(), 200), null);
  class Erroring extends EventEmitter {
    open() {
      this.emit('error', new Error('gone'));
      return Promise.resolve();
    }

    close() {
      return Promise.resolve();
    }
  }
  assert.equal(await probeTransport(new Erroring(), 200), null);
  await assert.rejects(() => scanSpePorts({}), /makeTransport is required/);
  await assert.rejects(() => scanSpePorts({ makeTransport: () => null }), /list is required/);
});
