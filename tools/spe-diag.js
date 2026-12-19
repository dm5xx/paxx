'use strict';

// Raw diagnostic on a real SPE Expert: logs every byte with a timestamp and sends a few keys.
//   node tools/spe-diag.js COM7            status polls only (read-only)
//   node tools/spe-diag.js COM7 operate    additionally toggles OPERATE (0x0d) once
const { SerialPort } = require('serialport');
const { encodeKey, AmpFrameDecoder } = require('../src/drivers/spe-expert/frames');
const { KEYS } = require('../src/drivers/spe-expert/keys');

const portPath = process.argv[2];
const mode = process.argv[3] || 'status';
const baud = Number(process.argv[4] || 115200);
const gapMs = Number(process.argv[5] || 500);
if (!portPath) {
  console.error('usage: node tools/spe-diag.js <COMx> [status|operate] [baud] [gapMs]');
  process.exit(2);
}

const t0 = Date.now();
const stamp = () => `${String(Date.now() - t0).padStart(5)} ms`;
const hex = (buf) => buf.toString('hex').replace(/../g, '$& ').trim();
const port = new SerialPort({ path: portPath, baudRate: baud, dataBits: 8, stopBits: 1, parity: 'none', autoOpen: false });
const decoder = new AmpFrameDecoder();

port.on('data', (chunk) => {
  console.log(`${stamp()} RX ${chunk.length}: ${hex(chunk)}`);
  for (const frame of decoder.push(chunk)) {
    if (frame.type === 'status') console.log(`${stamp()}    status: ${JSON.stringify(frame.payload.toString('latin1'))}`);
    else if (frame.type === 'ack') console.log(`${stamp()}    ack key 0x${frame.key.toString(16)}`);
    else console.log(`${stamp()}    ${frame.type} frame`);
  }
});

function send(key, label) {
  const frame = encodeKey(key);
  console.log(`${stamp()} TX ${label} (0x${key.toString(16)}): ${hex(frame)}`);
  port.write(frame);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

port.open((err) => {
  if (err) {
    console.error(`open failed: ${err.message}`);
    process.exit(1);
  }
  const skipSet = process.argv[6] === 'noset';
  const ready = async () => {
    console.log(`${stamp()} port open`);
    for (let i = 0; i < 4; i += 1) {
      send(KEYS.STATUS, 'STATUS');
      await sleep(gapMs);
    }
    if (mode === 'operate') {
      send(KEYS.OPERATE, 'OPERATE');
      await sleep(gapMs);
      for (let i = 0; i < 3; i += 1) {
        send(KEYS.STATUS, 'STATUS');
        await sleep(gapMs);
      }
      send(KEYS.OPERATE, 'OPERATE');
      await sleep(gapMs);
      send(KEYS.STATUS, 'STATUS');
      await sleep(gapMs);
    }
    port.close(() => console.log('closed'));
  };
  if (skipSet) ready();
  else port.set({ dtr: false, rts: false }, (setErr) => {
    console.log(`${stamp()} set dtr/rts low${setErr ? ` failed: ${setErr.message}` : ''}`);
    ready();
  });
});
