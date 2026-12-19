'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  encodeHostFrame, encodeKey, AmpFrameDecoder, HostFrameDecoder, sumBytes, TYPE_DISPLAY, DISPLAY_FRAME_BYTES,
} = require('../src/drivers/spe-expert/frames');
const { KEYS } = require('../src/drivers/spe-expert/keys');
const { SpeSimulator, formatStatusPayload } = require('../src/drivers/spe-expert/SpeSimulator');

/** Builds the amplifier's status frame around a simulator payload. */
function statusFrame(options) {
  const sim = new SpeSimulator(options);
  const payload = formatStatusPayload(sim.amp);
  const sum = sumBytes(payload);
  return Buffer.concat([
    Buffer.from([0xaa, 0xaa, 0xaa, 0x43]), payload, Buffer.from([sum & 0xff, (sum >> 8) & 0xff, 0x0d, 0x0a]),
  ]);
}

test('encodeKey(OPERATE) is the guide example 55 55 55 01 0D 0D', () => {
  assert.deepEqual([...encodeKey(KEYS.OPERATE)], [0x55, 0x55, 0x55, 0x01, 0x0d, 0x0d]);
});

test('encodeHostFrame checks the length and adds the modulo-256 sum', () => {
  assert.deepEqual([...encodeHostFrame([0x01, 0x02, 0x03])], [0x55, 0x55, 0x55, 0x03, 0x01, 0x02, 0x03, 0x06]);
  assert.deepEqual([...encodeHostFrame([0x90, 0x90])].slice(3), [2, 0x90, 0x90, 0x20]); // 0x120 & 0xFF
  assert.throws(() => encodeHostFrame([]), /1\.\.255/);
  assert.throws(() => encodeHostFrame(Buffer.alloc(256)), /1\.\.255/);
});

test('AmpFrameDecoder decodes echo and status frames (guide layout and comma-before-CRLF variant)', () => {
  const decoder = new AmpFrameDecoder();
  const ack = decoder.push(Buffer.from([0xaa, 0xaa, 0xaa, 0x01, 0x0d, 0x0d]));
  assert.deepEqual(ack, [{ type: 'ack', key: 0x0d }]);

  const frame = statusFrame({ bandIndex: 5, mode: 'O' });
  const withComma = Buffer.concat([frame.slice(0, -2), Buffer.from([0x2c, 0x0d, 0x0a])]);
  for (const candidate of [frame, withComma]) {
    const frames = decoder.push(candidate);
    assert.equal(frames.length, 1);
    assert.equal(frames[0].type, 'status');
    assert.equal(frames[0].payload.length, 67);
    assert.equal(frames[0].payload.toString('latin1').slice(1, 4), '20K');
  }
});

test('AmpFrameDecoder handles a frame split into single bytes and two frames in one chunk', () => {
  const decoder = new AmpFrameDecoder();
  const frame = statusFrame();
  const ack = Buffer.from([0xaa, 0xaa, 0xaa, 0x01, 0x04, 0x04]);
  const parts = [];
  for (const byte of Buffer.concat([ack, frame])) parts.push(...decoder.push(Buffer.from([byte])));
  assert.deepEqual(parts.map((f) => f.type), ['ack', 'status']);
  assert.equal(parts[0].key, 0x04);
});

test('garbage before the sync, wrong checksums and unknown types resynchronise to the next frame', () => {
  const decoder = new AmpFrameDecoder();
  const frame = statusFrame();
  const badChecksum = Buffer.from(frame);
  badChecksum[70] ^= 0xff;
  const stream = Buffer.concat([
    Buffer.from([0x00, 0x11, 0x22]), // garbage
    badChecksum,
    Buffer.from([0xaa, 0xaa, 0xaa, 0x77, 0x01]), // unknown type
    Buffer.from([0xaa, 0xaa, 0xaa, 0x01, 0x05, 0x99]), // echo with wrong check byte
    frame,
  ]);
  const frames = decoder.push(stream);
  assert.equal(frames.length, 1);
  assert.equal(frames[0].type, 'status');
});

test('a display frame (0x6A, 371 bytes) is reported and skipped', () => {
  const decoder = new AmpFrameDecoder();
  const display = Buffer.alloc(DISPLAY_FRAME_BYTES, 0x00);
  display[0] = 0xaa; display[1] = 0xaa; display[2] = 0xaa; display[3] = TYPE_DISPLAY;
  const stream = Buffer.concat([display, statusFrame()]);
  const first = decoder.push(stream.slice(0, 200));
  assert.deepEqual(first, []); // display frame not complete yet
  const rest = decoder.push(stream.slice(200));
  assert.deepEqual(rest.map((f) => f.type), ['display', 'status']);
});

test('a frame that ends without CR LF resynchronises instead of being accepted', () => {
  const decoder = new AmpFrameDecoder();
  const frame = statusFrame();
  const truncatedTrailer = Buffer.concat([frame.slice(0, -2), Buffer.from([0x00, 0x00]), frame]);
  const frames = decoder.push(truncatedTrailer);
  assert.equal(frames.length, 1);
  assert.equal(frames[0].type, 'status');
});

test('HostFrameDecoder decodes host frames, keeps split sync bytes and drops bad checksums', () => {
  const decoder = new HostFrameDecoder();
  const key = encodeKey(KEYS.STATUS);
  assert.deepEqual(decoder.push(key.subarray(0, 2)), []); // split inside the sync
  assert.deepEqual(decoder.push(key.subarray(2)), [{ type: 'key', key: KEYS.STATUS, data: Buffer.from([KEYS.STATUS]) }]);
  const badChecksum = Buffer.from([0x55, 0x55, 0x55, 0x01, 0x0d, 0x00]);
  const frames = decoder.push(Buffer.concat([badChecksum, encodeHostFrame([0x02, 0x03])]));
  assert.deepEqual(frames.map((f) => f.key), [0x02]);
  const afterGarbage = decoder.push(Buffer.concat([Buffer.from([0x99]), key]));
  assert.equal(afterGarbage.length, 1);
  assert.equal(afterGarbage[0].key, KEYS.STATUS);
});
