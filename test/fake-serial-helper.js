'use strict';

// Emulates resources/SerialHelper.exe for the transport tests: same line protocol on stdin/stdout.
// FAKE_HELPER_MODE: simulator (default, an SPE simulator behind the port) | fail | no-open | exit-early |
//                   error-after-open | no-quit (ignores Q)
// FAKE_HELPER_LOG:  file that receives every argv and command line
// FAKE_HELPER_ID:   model id of the simulator ('20K' default, '13K' for a 1.3K-FA)
const fs = require('node:fs');
const { SpeSimulator } = require('../src/drivers/spe-expert/SpeSimulator');

const args = process.argv.slice(2);
const argOf = (name) => {
  const index = args.indexOf(name);
  return index >= 0 && index + 1 < args.length ? args[index + 1] : '';
};
const port = argOf('--port');
const baud = argOf('--baud');
const mode = process.env.FAKE_HELPER_MODE || 'simulator';
const logFile = process.env.FAKE_HELPER_LOG || '';

const log = (entry) => {
  if (logFile) fs.appendFileSync(logFile, `${entry}\n`);
};
const out = (line) => fs.writeSync(1, `${line}\n`);

log(`ARGS ${port} ${baud}`);
if (mode === 'exit-early') process.exit(3);
if (mode === 'fail') {
  out('ERR access denied');
  process.exit(2);
}
if (mode !== 'no-open') out('OPENED');
if (mode === 'error-after-open') {
  setTimeout(() => {
    out('ERR read broken');
    out('CLOSED');
    process.exit(1);
  }, 20);
}

let sim = null;
if (mode === 'simulator') {
  sim = new SpeSimulator({ id: process.env.FAKE_HELPER_ID || '20K' });
  sim.on('data', (chunk) => out(`RX ${chunk.toString('hex')}`));
}

let buffer = '';
process.stdin.on('data', (chunk) => {
  buffer += chunk.toString('ascii');
  let index;
  while ((index = buffer.indexOf('\n')) >= 0) {
    const line = buffer.slice(0, index).trim();
    buffer = buffer.slice(index + 1);
    if (!line) continue;
    log(line);
    if (line === 'Q') {
      if (mode === 'no-quit') continue;
      out('CLOSED');
      process.exit(0);
    }
    if (line.startsWith('TX ') && sim) sim.write(Buffer.from(line.slice(3), 'hex'));
  }
});
