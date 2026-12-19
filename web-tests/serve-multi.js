'use strict';
// Starts Paxx with three simulated amplifiers for the Playwright multi-amplifier UI tests (PORT, default
// 3103): two SPE Expert 2K-FA behind fake serial ports and one RF-KIT RF2K-S behind a simulated REST
// device, config from memory (no config file). The PGXL endpoints are off (no port fights).
const { EventEmitter } = require('node:events');
const { createApp } = require('../src/app/App');
const { MemoryStore } = require('../src/adapters/JsonFileStore');
const { SpeSimulator } = require('../src/drivers/spe-expert/SpeSimulator');
const { RfkitSimulator } = require('../src/drivers/rfkit/RfkitSimulator');

function wiredPortClass(sims) {
  return class FakeSerialPort extends EventEmitter {
    constructor(options) {
      super();
      this.sim = sims[options.path] || null;
      if (this.sim) this.sim.on('data', (chunk) => this.emit('data', chunk));
    }

    open(cb) { cb(null); }

    write(buffer, cb) {
      if (this.sim) this.sim.write(buffer);
      cb(null);
    }

    set(settings, cb) {
      // DTR/RTS control lines go to the simulator (its remote-on wake-up)
      if (this.sim && settings) {
        for (const [line, level] of Object.entries(settings)) this.sim.setLine(line, Boolean(level));
      }
      cb(null);
    }

    close(cb) { cb(null); }
  };
}

// SPE one has a remote-on line (DTR, high, 50 ms): ON wakes it after OFF. SPE two has none.
const sims = { COM3: new SpeSimulator({ remoteOn: { line: 'dtr', activeLevel: true } }), COM4: new SpeSimulator() };
const rfkit = new RfkitSimulator();
const store = new MemoryStore({
  'config.json': {
    schemaVersion: 2,
    amplifiers: [
      { id: 'spe1', name: 'SPE one (COM3)', kind: 'spe-serial', path: 'COM3', model: '2K-FA', pgxlPort: 9008,
        remoteOn: { line: 'dtr', activeLevel: true, pulseMs: 50 } },
      { id: 'rfkit1', name: 'RF-KIT (rfkit.local)', kind: 'rfkit-rest', host: 'rfkit.local', httpPort: 8080, modifiedServer: false, pgxlPort: 9009 },
      { id: 'spe2', name: 'SPE two (COM4)', kind: 'spe-serial', path: 'COM4', model: '2K-FA', pgxlPort: 9010 },
    ],
    pgxl: { enabled: false, host: '127.0.0.1' },
  },
});

const app = createApp({
  log: () => {},
  store,
  serialPortClass: wiredPortClass(sims),
  serialPortLister: async () => [],
  rfkitClient: (amp) => (amp.id === 'rfkit1' ? rfkit.request : null),
});

app.start({ port: Number(process.env.PORT || 3103), host: '127.0.0.1' }).catch((e) => {
  console.error(e);
  process.exit(1);
});
