'use strict';

/**
 * SPE Expert serial framing (Application Programmer's Guide p. 5-6; ~/knowledge/proto/spe-expert.md).
 * Host -> amplifier: `55 55 55 <len> <data[len]> <sum(data) & 0xFF>`.
 * Amplifier -> host: sync `AA AA AA`, then
 *   - ACK:     `01 <key> <key>`                          (echo of the key, not a result)
 *   - STATUS:  `43 <data[67]> <chk_lo> <chk_hi> [2C] 0D 0A`
 *   - DISPLAY: `6A ...` ~371 bytes, undocumented LCD/RCU frame, skipped
 */
const SYNC_HOST = 0x55;
const SYNC_AMP = 0xaa;
const SYNC_HOST_BYTES = Buffer.from([SYNC_HOST, SYNC_HOST, SYNC_HOST]);
const SYNC_AMP_BYTES = Buffer.from([SYNC_AMP, SYNC_AMP, SYNC_AMP]);
const TYPE_ACK = 0x01;
const TYPE_STATUS = 0x43; // 67 decimal
const TYPE_DISPLAY = 0x6a;
const STATUS_PAYLOAD_BYTES = 67;
const DISPLAY_FRAME_BYTES = 371; // observed length of an RCU/LCD frame (third-party notes)

/** Sum of the bytes, not reduced: the frame checksum is modulo 256, the status uses low and high byte. */
function sumBytes(data) {
  let sum = 0;
  for (const b of data) sum += b;
  return sum;
}

/** Host -> amplifier frame around `data` (1..255 bytes). */
function encodeHostFrame(data) {
  const body = Buffer.from(data);
  if (body.length < 1 || body.length > 255) throw new Error(`host frame data must be 1..255 bytes, got ${body.length}`);
  return Buffer.concat([SYNC_HOST_BYTES, Buffer.from([body.length]), body, Buffer.from([sumBytes(body) & 0xff])]);
}

/** One-byte key command (e.g. OPERATE 0x0D) as a host frame. */
function encodeKey(key) {
  return encodeHostFrame([key]);
}

/** Number of trailing sync bytes (max 2) of `buf` equal to `byte`, to keep a split sync for the next chunk. */
function trailingSync(buf, byte) {
  let n = 0;
  for (let i = buf.length - 1; i >= 0 && n < 2 && buf[i] === byte; i -= 1) n += 1;
  return n;
}

/**
 * Streaming decoder for amplifier -> host frames. Reads may split or merge frames, so the rest stays
 * in the buffer. Frames: `{type:'ack', key}`, `{type:'status', payload: Buffer(67)}`, `{type:'display', raw}`.
 * Anything that does not parse drops one byte and searches for the next sync.
 */
class AmpFrameDecoder {
  constructor() {
    this.buf = Buffer.alloc(0);
  }

  /** @param {Buffer} chunk  @returns {object[]} frames completed by this chunk */
  push(chunk) {
    this.buf = this.buf.length ? Buffer.concat([this.buf, chunk]) : Buffer.from(chunk);
    const frames = [];
    for (;;) {
      const start = this.buf.indexOf(SYNC_AMP_BYTES);
      if (start < 0) {
        this.buf = this.buf.slice(this.buf.length - trailingSync(this.buf, SYNC_AMP));
        break;
      }
      if (start > 0) this.buf = this.buf.slice(start);
      if (this.buf.length < 4) break;
      const type = this.buf[3];
      let frame;
      if (type === TYPE_ACK) frame = this.readAck();
      else if (type === TYPE_STATUS) frame = this.readStatus();
      else if (type === TYPE_DISPLAY) frame = this.readDisplay();
      else frame = 'resync';
      if (frame === 'incomplete') break;
      if (frame === 'resync') {
        this.buf = this.buf.slice(1);
        continue;
      }
      frames.push(frame);
    }
    return frames;
  }

  readAck() {
    if (this.buf.length < 6) return 'incomplete';
    const key = this.buf[4];
    if (this.buf[5] !== (key & 0xff)) return 'resync';
    this.buf = this.buf.slice(6);
    return { type: 'ack', key };
  }

  readStatus() {
    const payloadEnd = 4 + STATUS_PAYLOAD_BYTES; // sync(3) + type(1) + 67 data bytes
    const frameEnd = payloadEnd + 2; // two checksum bytes follow the data
    if (this.buf.length < frameEnd) return 'incomplete';
    const payload = this.buf.slice(4, payloadEnd);
    const sum = sumBytes(payload);
    if (this.buf[payloadEnd] !== (sum & 0xff) || this.buf[payloadEnd + 1] !== ((sum >> 8) & 0xff)) return 'resync';
    let next = frameEnd;
    if (this.buf[next] === 0x2c) next += 1; // some firmware puts a comma before CR LF
    if (this.buf.length < next + 2) return 'incomplete';
    if (this.buf[next] !== 0x0d || this.buf[next + 1] !== 0x0a) return 'resync';
    const frame = { type: 'status', payload: Buffer.from(payload) };
    this.buf = this.buf.slice(next + 2);
    return frame;
  }

  readDisplay() {
    if (this.buf.length < DISPLAY_FRAME_BYTES) return 'incomplete';
    const raw = Buffer.from(this.buf.slice(0, DISPLAY_FRAME_BYTES));
    this.buf = this.buf.slice(DISPLAY_FRAME_BYTES);
    return { type: 'display', raw };
  }
}

/** Host -> amplifier decoder (`55 55 55 <len> <data> <chk>`), used by the simulator and the tests. */
class HostFrameDecoder {
  constructor() {
    this.buf = Buffer.alloc(0);
  }

  /** @param {Buffer} chunk  @returns {{type: 'key', key: number, data: Buffer}[]} */
  push(chunk) {
    this.buf = this.buf.length ? Buffer.concat([this.buf, chunk]) : Buffer.from(chunk);
    const frames = [];
    for (;;) {
      const start = this.buf.indexOf(SYNC_HOST_BYTES);
      if (start < 0) {
        this.buf = this.buf.slice(this.buf.length - trailingSync(this.buf, SYNC_HOST));
        break;
      }
      if (start > 0) this.buf = this.buf.slice(start);
      if (this.buf.length < 4) break;
      const len = this.buf[3];
      if (len < 1) {
        this.buf = this.buf.slice(1);
        continue;
      }
      if (this.buf.length < 4 + len + 1) break;
      const data = this.buf.slice(4, 4 + len);
      if (this.buf[4 + len] !== (sumBytes(data) & 0xff)) {
        this.buf = this.buf.slice(1);
        continue;
      }
      frames.push({ type: 'key', key: data[0], data: Buffer.from(data) });
      this.buf = this.buf.slice(4 + len + 1);
    }
    return frames;
  }
}

module.exports = {
  SYNC_HOST, SYNC_AMP, TYPE_ACK, TYPE_STATUS, TYPE_DISPLAY, STATUS_PAYLOAD_BYTES, DISPLAY_FRAME_BYTES,
  sumBytes, encodeHostFrame, encodeKey, AmpFrameDecoder, HostFrameDecoder,
};
