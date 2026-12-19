'use strict';
// Demo server for the manual screenshots (PORT, default 3104): three simulated amplifiers (two SPE Expert
// 2K-FA and one RF-KIT RF2K-S) in config mode, each with its own PGXL port (DEMO_PGXL_BASE, default 19008).
// DEMO=fault gives the RF-KIT an error text ("High SWR"); DEMO=rf lets the first SPE report 60 W forward
// in standby (the Auto operate "armed" state). Both flags may be combined: DEMO=fault,rf.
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

const demo = (process.env.DEMO || '').split(',');
const pgxlBase = Number(process.env.DEMO_PGXL_BASE || 19008);

// SPE 2K-FA on COM3 has a remote-on line: its ON key is usable; the second SPE has none (ON greyed out).
// DEMO=operating: all three amplifiers are in operate and transmitting with live readings (20 m, HIGH
// power level, about 850 W each on the SPE amplifiers, 600 W on the RF-KIT) and combiner mode is on.
const operating = demo.includes('operating');
const sims = {
  COM3: new SpeSimulator({ remoteOn: true, ...(operating ? { mode: 'O', bandIndex: 5 } : {}) }),
  COM4: new SpeSimulator(operating ? { mode: 'O', bandIndex: 5 } : {}),
};
const rfkit = new RfkitSimulator();
if (demo.includes('fault')) rfkit.fault('High SWR');
if (demo.includes('rf')) {
  // the first amplifier sees RF while it is in standby: Auto operate arms once it is switched on in the UI
  Object.assign(sims.COM3.amp, { watts: 60, swrAntenna: 1.3, volts: 48.2, amps: 12.4, tempUpper: 41 });
  sims.COM3.amp.swrAtu = 1.2;
}
if (operating) {
  Object.assign(sims.COM3.amp, {
    tx: 'T', level: 'H', antenna: 1, watts: 850, swrAtu: 1.12, swrAntenna: 1.25,
    volts: 48.2, amps: 21.4, tempUpper: 41, tempLower: 38, tempCombiner: 35,
  });
  Object.assign(sims.COM4.amp, {
    tx: 'T', level: 'H', antenna: 2, watts: 820, swrAtu: 1.18, swrAntenna: 1.3,
    volts: 48.0, amps: 21.0, tempUpper: 42, tempLower: 39, tempCombiner: 36,
  });
  Object.assign(rfkit.state, {
    operateMode: 'OPERATE', forward: 600, reflected: 24, swr: 1.3, temperatureC: 38.5,
    voltage: 48.2, current: 21.4, band: 20, frequencyHz: 14200000,
  });
}

const store = new MemoryStore({
  'config.json': {
    schemaVersion: 2,
    amplifiers: [
      { id: 'spe1', name: 'SPE 2K-FA (COM3)', kind: 'spe-serial', path: 'COM3', model: '2K-FA', pgxlPort: pgxlBase, remoteOn: true },
      { id: 'rfkit1', name: 'RF-KIT (192.168.1.50)', kind: 'rfkit-rest', host: '192.168.1.50', httpPort: 8080, modifiedServer: false, pgxlPort: pgxlBase + 1 },
      { id: 'spe2', name: 'SPE 2K-FA (COM4)', kind: 'spe-serial', path: 'COM4', model: '2K-FA', pgxlPort: pgxlBase + 2, remoteOn: false },
    ],
    combiner: operating,
    pgxl: { enabled: true, host: '127.0.0.1' },
  },
});

const app = createApp({
  log: () => {},
  store,
  serialPortClass: wiredPortClass(sims),
  serialPortLister: async () => [],
  rfkitClient: (amp) => (amp.id === 'rfkit1' ? rfkit.request : null),
});

app.start({ port: Number(process.env.PORT || 3104), host: '127.0.0.1' }).catch((e) => {
  console.error(e);
  process.exit(1);
});
