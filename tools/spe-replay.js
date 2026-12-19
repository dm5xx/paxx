'use strict';

// Replays a probe log (tools/probe/spe-probe.ps1 or tools/spe-probe.js): rebuilds the received byte
// stream from the "RX <ms> <len> <hex>" lines, runs it through the SPE frame decoder and prints every
// frame. Status frames are decoded with the same parser the driver uses.
//   node tools/spe-replay.js spe-probe.log
const fs = require('node:fs');
const { AmpFrameDecoder } = require('../src/drivers/spe-expert/frames');
const { parseStatus, toGenericState } = require('../src/drivers/spe-expert/status');

/**
 * RX chunks of a probe log, in order.
 * @param {string} text
 * @returns {{timeMs: number, bytes: Buffer}[]}
 */
function readLog(text) {
  const chunks = [];
  for (const line of text.split(/\r?\n/)) {
    const m = /^RX\s+(\d+)ms\s+(\d+)\s+([0-9a-fA-F ]+)$/.exec(line.trim());
    if (!m) continue;
    const bytes = Buffer.from(m[3].trim().split(/\s+/).map((h) => parseInt(h, 16)));
    chunks.push({ timeMs: Number(m[1]), bytes });
  }
  return chunks;
}

/**
 * Decodes a whole log; returns the frames and writes one line per frame through `log`.
 * @param {string} text
 * @param {Function} [log]
 */
function replay(text, log = console.log) {
  const decoder = new AmpFrameDecoder();
  const frames = [];
  for (const chunk of readLog(text)) {
    for (const frame of decoder.push(chunk.bytes)) frames.push({ timeMs: chunk.timeMs, frame });
  }
  for (const { timeMs, frame } of frames) {
    if (frame.type === 'ack') {
      log(`${timeMs}ms ack key=0x${frame.key.toString(16).padStart(2, '0')}`);
    } else if (frame.type === 'status') {
      try {
        log(`${timeMs}ms status ${JSON.stringify(toGenericState(parseStatus(frame.payload)))}`);
      } catch (e) {
        log(`${timeMs}ms status invalid: ${e.message}`);
      }
    } else {
      log(`${timeMs}ms ${frame.type} (${frame.raw ? frame.raw.length : '?'} bytes)`);
    }
  }
  return frames;
}

if (require.main === module) {
  const file = process.argv[2];
  if (!file) {
    console.error('usage: node tools/spe-replay.js <logfile>');
    process.exit(2);
  }
  replay(fs.readFileSync(file, 'utf8'));
}

module.exports = { readLog, replay };
