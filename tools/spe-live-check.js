'use strict';

// Live acceptance check against a real SPE Expert over the serial helper:
//   1. finds the COM port (argument, or waits for the first serial port to appear)
//   2. scans the ports like the first app start does (SpeScanner over the helper transport)
//   3. runs the app (explicit serial mode, HTTP API) and toggles OPERATE/STANDBY for a few rounds
//   node tools/spe-live-check.js [COMx] [rounds] [waitSeconds]
const { SerialPort } = require('serialport');
const { SerialHelperTransport } = require('../src/adapters/SerialHelperTransport');
const { scanSpePorts } = require('../src/drivers/spe-expert/SpeScanner');
const { createApp } = require('../src/app/App');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function listPorts() {
  const ports = await SerialPort.list();
  return ports.map((port) => ({ path: port.path, manufacturer: port.manufacturer }));
}

async function waitForPort(timeoutSeconds) {
  const end = Date.now() + timeoutSeconds * 1000;
  for (;;) {
    const ports = await listPorts();
    if (ports.length > 0) return ports[0].path;
    if (Date.now() > end) return null;
    await sleep(1000);
  }
}

async function getJson(url, body) {
  const res = await fetch(url, body === undefined ? undefined : {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  return res.json();
}

async function waitState(base, predicate, ms = 8000) {
  const start = Date.now();
  for (;;) {
    const body = await getJson(`${base}/api/v1/state`);
    if (predicate(body)) return body;
    if (Date.now() - start > ms) return null;
    await sleep(100);
  }
}

(async () => {
  let port = process.argv[2] || null;
  const rounds = Number(process.argv[3] || 4);
  const waitSeconds = Number(process.argv[4] || 45);
  if (!port) {
    port = await waitForPort(waitSeconds);
    if (!port) {
      console.log(`no serial port within ${waitSeconds} s - is the amplifier plugged in?`);
      process.exit(1);
    }
  }
  console.log(`port: ${port}`);

  const found = await scanSpePorts({
    makeTransport: (portPath) => new SerialHelperTransport({ path: portPath }),
    list: listPorts,
  });
  console.log('scan:', JSON.stringify(found));

  const app = createApp({ amplifier: 'serial', serialPath: port, pgxlPort: null, log: (m) => console.log('[app]', m) });
  const info = await app.start({ port: 0 });
  try {
    const state = await waitState(info.url, (b) => b.link === 'connected');
    if (!state) throw new Error('amplifier did not connect');
    console.log('connected:', JSON.stringify({
      model: state.state.model, mode: state.state.mode, band: state.state.bandMetres,
      antenna: state.state.antenna, level: state.state.powerLevel, t: state.state.temperatures,
    }));
    let failures = 0;
    for (let round = 1; round <= rounds; round += 1) {
      const toOperate = round % 2 === 1;
      const want = toOperate ? 'operate' : 'standby';
      const t0 = Date.now();
      const outcome = await getJson(`${info.url}/api/v1/commands`, { type: 'operate.set', operate: toOperate });
      const replyMs = Date.now() - t0;
      const got = await waitState(info.url, (b) => b.state.mode === want);
      const ok = Boolean(got);
      if (!ok) failures += 1;
      console.log(`round ${round}: ${want} -> reply ${outcome.phase} in ${replyMs} ms, state ${ok ? got.state.mode : 'TIMEOUT'}`);
    }
    const end = await waitState(info.url, (b) => b.link === 'connected');
    console.log(`final: link ${end ? end.link : 'lost'}, mode ${end ? end.state.mode : '-'}, failures ${failures}`);
    process.exitCode = failures > 0 ? 1 : 0;
  } finally {
    await app.close();
  }
})().catch((e) => {
  console.error('live check failed:', e.message);
  process.exit(1);
});
