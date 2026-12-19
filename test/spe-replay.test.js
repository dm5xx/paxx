'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { readLog, replay } = require('../tools/spe-replay');
const { SpeSimulator } = require('../src/drivers/spe-expert/SpeSimulator');
const { DISPLAY_FRAME_BYTES } = require('../src/drivers/spe-expert/frames');
const { framedStatus } = require('./spe-helpers');

const hex = (buf) => [...buf].map((b) => b.toString(16).padStart(2, '0')).join(' ');

test('readLog takes the RX lines of a probe log and ignores the rest', () => {
  const text = [
    '# paxx spe-probe 2026-12-19T16:00:00 port=COM3 baud=115200 8N1 dtr=low rts=low',
    'TX 0ms 6 55 55 55 01 90 90',
    'RX 12ms 6 aa aa aa 01 0d 0d',
    'RX 20ms 4 AA AA AA 43',
    '# done',
  ].join('\r\n');
  const chunks = readLog(text);
  assert.equal(chunks.length, 2);
  assert.deepEqual(chunks[0], { timeMs: 12, bytes: Buffer.from([0xaa, 0xaa, 0xaa, 0x01, 0x0d, 0x0d]) });
  assert.deepEqual(chunks[1].bytes, Buffer.from([0xaa, 0xaa, 0xaa, 0x43]));
});

test('replay decodes echo and status frames from chunks split across log lines', () => {
  const sim = new SpeSimulator({ bandIndex: 5, mode: 'O' });
  const status = sim.statusFrame();
  const ack = Buffer.from([0xaa, 0xaa, 0xaa, 0x01, 0x0d, 0x0d]);
  const split = 20;
  const text = [
    '# probe log',
    `RX 12ms ${ack.length} ${hex(ack)}`,
    `RX 20ms ${split} ${hex(status.subarray(0, split))}`,
    `RX 32ms ${status.length - split} ${hex(status.subarray(split))}`,
    'RX 40ms 4 aa aa aa 43', // truncated frame stays in the decoder
  ].join('\n');
  const lines = [];
  const frames = replay(text, (l) => lines.push(l));
  assert.equal(frames.length, 2);
  assert.match(lines[0], /^12ms ack key=0x0d$/);
  assert.match(lines[1], /^32ms status .*"model":"2K-FA"/);
  assert.match(lines[1], /"mode":"operate"/);
  assert.match(lines[1], /"bandMetres":20/);
});

test('replay reports an invalid status payload instead of throwing', () => {
  const bad = framedStatus(Buffer.alloc(67, 0x41));
  const lines = [];
  const frames = replay(`RX 5ms ${bad.length} ${hex(bad)}\n`, (l) => lines.push(l));
  assert.equal(frames.length, 1);
  assert.match(lines[0], /^5ms status invalid: status payload must hold 19 fields, got 1$/);
});

test('replay reports display frames with their length', () => {
  const display = Buffer.alloc(DISPLAY_FRAME_BYTES, 0);
  display[0] = 0xaa;
  display[1] = 0xaa;
  display[2] = 0xaa;
  display[3] = 0x6a;
  const lines = [];
  replay(`RX 7ms ${display.length} ${hex(display)}\n`, (l) => lines.push(l));
  assert.deepEqual(lines, [`7ms display (${DISPLAY_FRAME_BYTES} bytes)`]);
});
