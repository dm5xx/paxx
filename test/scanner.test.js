'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { scanSpePorts, probePort } = require('../src/drivers/spe-expert/SpeScanner');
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

test('the scanner finds SPE amplifiers on the ports that answer with a valid status frame', async () => {
  const sims = { COM3: new SpeSimulator({ id: '20K' }), COM4: new SpeSimulator({ id: '13K' }) };
  const found = await scanSpePorts({
    SerialPort: fakePortClass(sims),
    list: async () => [{ path: 'COM3' }, { path: 'COM4' }, { path: 'COM5' }, { path: 'COMERR' }],
    timeoutMs: 80,
  });
  assert.deepEqual(found.map((f) => [f.path, f.model]), [['COM3', '2K-FA'], ['COM4', '1.3K-FA']]);
});

test('a silent port is skipped after the timeout; a failing open gives null', async () => {
  const Port = fakePortClass({});
  const started = Date.now();
  assert.equal(await probePort(Port, 'COM9', 60), null);
  assert.ok(Date.now() - started >= 40);
  class OpenFail extends EventEmitter {
    open(cb) {
      cb(new Error('access denied'));
    }

    close(cb) {
      cb(null);
    }
  }
  assert.equal(await probePort(OpenFail, 'COM1', 60), null);
  class Broken {
    constructor() {
      throw new Error('no such port');
    }
  }
  assert.equal(await probePort(Broken, 'X', 60), null);
});
