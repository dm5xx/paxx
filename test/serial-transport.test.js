'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { SerialPortTransport } = require('../src/adapters/SerialPortTransport');
const { SpeExpertDriver } = require('../src/drivers/spe-expert/SpeExpertDriver');
const { SpeSimulator } = require('../src/drivers/spe-expert/SpeSimulator');
const { createApp } = require('../src/app/App');
const { LINK } = require('../src/core/model/state');
const { FAST, waitFor } = require('./spe-helpers');

/**
 * Fake SerialPort (the API surface SerialPortTransport uses). With `wire` (anything with write(buffer)
 * and 'data' events, e.g. SpeSimulator) it behaves like a cable to a device.
 */
class FakeSerialPort extends EventEmitter {
  constructor(options, wire = null) {
    super();
    this.options = options;
    this.settings = {};
    this.written = [];
    this.closed = false;
    this.wire = wire;
    if (wire) wire.on('data', (chunk) => this.emit('data', chunk));
  }

  open(cb) {
    cb(null);
  }

  write(buffer, cb) {
    this.written.push(Buffer.from(buffer));
    if (this.wire) this.wire.write(buffer);
    cb(null);
  }

  set(settings, cb) {
    Object.assign(this.settings, settings);
    cb(null);
  }

  close(cb) {
    this.closed = true;
    cb();
  }
}

test('open configures 8N1, pulls DTR/RTS low and forwards data and events', async () => {
  let made = null;
  class Port extends FakeSerialPort {
    constructor(options) {
      super(options);
      made = this;
    }
  }
  const transport = new SerialPortTransport({ path: 'COM9', SerialPort: Port });
  const data = [];
  const closes = [];
  const errors = [];
  transport.on('data', (chunk) => data.push(chunk));
  transport.on('close', () => closes.push('close'));
  transport.on('error', (e) => errors.push(e.message));
  await transport.open();
  assert.equal(made.options.path, 'COM9');
  assert.equal(made.options.baudRate, 115200);
  assert.equal(made.options.dataBits, 8);
  assert.equal(made.options.stopBits, 1);
  assert.equal(made.options.parity, 'none');
  assert.deepEqual(made.settings, { dtr: false, rts: false });
  made.emit('data', Buffer.from([1, 2]));
  made.emit('close');
  made.emit('error', new Error('kabel weg'));
  assert.deepEqual(data, [Buffer.from([1, 2])]);
  assert.deepEqual(closes, ['close']);
  assert.deepEqual(errors, ['kabel weg']);
  await transport.write(Buffer.from([0x55]));
  assert.deepEqual(made.written, [Buffer.from([0x55])]);
  await transport.setLine('dtr', true);
  assert.deepEqual(made.settings, { dtr: true, rts: false });
  await transport.close();
  assert.equal(made.closed, true);
  await transport.close(); // harmless
});

test('a failing open rejects; closed ports reject; bad DTR/RTS setting only logs', async () => {
  class OpenFail extends FakeSerialPort {
    open(cb) {
      cb(new Error('access denied'));
    }
  }
  const bad = new SerialPortTransport({ path: 'COM3', SerialPort: OpenFail });
  await assert.rejects(() => bad.open(), /access denied/);
  await assert.rejects(() => bad.write(Buffer.from([1])), /not open/);
  await assert.rejects(() => bad.setLine('rts', true), /not open/);
  await bad.close();

  const logs = [];
  class SetFail extends FakeSerialPort {
    set(settings, cb) {
      cb(new Error('nope'));
    }
  }
  const transport = new SerialPortTransport({ path: 'COM4', SerialPort: SetFail, log: (m) => logs.push(m) });
  await transport.open();
  assert.deepEqual(logs, ['serial COM4: could not set DTR/RTS low: nope']);
  assert.throws(() => new SerialPortTransport({}), /serial path is required/);
});

test('the SPE driver talks through SerialPortTransport to a simulated amplifier', async () => {
  const sim = new SpeSimulator({ bandIndex: 5, remoteOn: { line: 'dtr', activeLevel: true } });
  let made = null;
  class WiredPort extends FakeSerialPort {
    constructor(options) {
      super(options, sim);
      made = this;
    }
  }
  const transport = new SerialPortTransport({ path: 'COM5', SerialPort: WiredPort });
  const driver = new SpeExpertDriver({
    transport, ...FAST, remoteOn: { line: 'dtr', activeLevel: true, pulseMs: 5 },
  });
  await driver.start();
  try {
    await waitFor(() => driver.link === LINK.CONNECTED);
    assert.equal(driver.state.bandMetres, 20);
    assert.equal((await driver.execute({ type: 'operate.set', operate: true })).phase, 'confirmed');
    assert.equal(sim.amp.mode, 'O');
    assert.equal((await driver.execute({ type: 'power.on' })).phase, 'confirmed'); // remote-on through setLine
    assert.deepEqual(made.settings, { dtr: false, rts: false });
  } finally {
    await driver.stop();
  }
  assert.equal(made.closed, true);
  assert.ok(made.written.length > 0);
});

test('createApp with amplifier "serial" uses the serial transport; a missing path is refused', async () => {
  const sim = new SpeSimulator();
  class WiredPort extends FakeSerialPort {
    constructor(options) {
      super(options, sim);
    }
  }
  const app = createApp({ amplifier: 'serial', serialPath: 'COM7', serialPortClass: WiredPort, log: () => {} });
  const info = await app.start({ port: 0 });
  try {
    const start = Date.now();
    for (;;) {
      const body = await (await fetch(`${info.url}/api/v1/state`)).json();
      if (body.link === 'connected') {
        assert.equal(body.state.model, '2K-FA');
        break;
      }
      if (Date.now() - start > 4000) throw new Error('state timeout');
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  } finally {
    await app.close();
  }
  assert.throws(() => createApp({ amplifier: 'serial' }), /needs a serial path/);
});
