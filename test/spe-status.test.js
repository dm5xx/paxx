'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  parseStatus, toGenericState, splitStatusFields, speBandMetres, speBandCode, STATUS_LENGTH,
} = require('../src/drivers/spe-expert/status');
const { formatStatusPayload, SpeSimulator } = require('../src/drivers/spe-expert/SpeSimulator');
const { MODE } = require('../src/core/model/state');
const { WARNINGS, ALARMS } = require('../src/core/model/conditions');
const { AmpFrameDecoder } = require('../src/drivers/spe-expert/frames');
const fs = require('node:fs');
const path = require('node:path');

const GUIDE_CSV = 'C,20K,S,R,x,1,00,1a,0r,L,0000, 0.00, 0.00, 0.0, 0.0,033,000,000,N,N';

test('the guide CSV is 67 bytes and splits into 19 fields', () => {
  const payload = Buffer.from(GUIDE_CSV, 'latin1');
  assert.equal(payload.length, STATUS_LENGTH);
  const fields = splitStatusFields(payload);
  assert.equal(fields.length, 19);
  assert.deepEqual(fields.slice(0, 5), ['20K', 'S', 'R', 'x', '1']);
  const suffixed = Buffer.from(`,20K,S,R,x,1,00,1a,0r,L,0000, 0.00, 0.00, 0.0, 0.0,033,000,000,N,N,`, 'latin1');
  assert.equal(suffixed.length, STATUS_LENGTH);
  assert.deepEqual(splitStatusFields(suffixed), fields);
});

test('splitStatusFields rejects a wrong length, field count and non-buffers', () => {
  assert.throws(() => splitStatusFields(Buffer.alloc(10)), /must be 67 bytes, got 10/);
  assert.throws(() => splitStatusFields(null), /must be 67 bytes/);
  assert.throws(() => splitStatusFields(Buffer.alloc(67, 0x41)), /must hold 19 fields/);
});

test('parseStatus reads the guide example', () => {
  const s = parseStatus(Buffer.from(GUIDE_CSV, 'latin1'));
  assert.equal(s.id, '20K');
  assert.equal(s.modeLetter, 'S');
  assert.equal(s.txLetter, 'R');
  assert.equal(s.bank, 'x');
  assert.equal(s.input, 1);
  assert.equal(s.bandCode, '00');
  assert.equal(s.antennaPort, 1);
  assert.equal(s.atuChar, 'a');
  assert.equal(s.rxAntenna, '0r');
  assert.equal(s.powerLevelLetter, 'L');
  assert.equal(s.outputWatts, 0);
  assert.equal(s.swrAtu, 0);
  assert.equal(s.swrAntenna, 0);
  assert.equal(s.supplyVolts, 0);
  assert.equal(s.supplyAmps, 0);
  assert.equal(s.tempUpper, 33);
  assert.equal(s.tempLower, 0);
  assert.equal(s.tempCombiner, 0);
  assert.equal(s.warningLetter, 'N');
  assert.equal(s.alarmLetter, 'N');
});

test('parseStatus rejects a non-numeric field with its name', () => {
  const bad = Buffer.from(GUIDE_CSV.replace('0000', 'abcd'), 'latin1');
  assert.equal(bad.length, STATUS_LENGTH);
  assert.throws(() => parseStatus(bad), /invalid status field output power/);
});

test('band codes map both ways (guide endpoints, observed 00..11 list)', () => {
  assert.equal(speBandMetres('00'), 160);
  assert.equal(speBandMetres('05'), 20);
  assert.equal(speBandMetres('10'), 6);
  assert.equal(speBandMetres('11'), 4);
  assert.equal(speBandMetres('99'), null);
  assert.equal(speBandCode(20), '05');
  assert.equal(speBandCode(4), '11');
  assert.equal(speBandCode(2), null);
});

test('toGenericState turns the protocol status into the generic state', () => {
  const sim = new SpeSimulator({ mode: 'O', bandIndex: 5 });
  Object.assign(sim.amp, {
    tx: 'T', input: 2, antenna: 3, atuChar: 'b', rxAntenna: '2r', level: 'H', watts: 1200,
    swrAtu: 1.1, swrAntenna: 1.25, volts: 48, amps: 25, tempUpper: 45, tempLower: 41, tempCombiner: 39,
    warning: 'O', alarm: 'S',
  });
  const state = toGenericState(parseStatus(formatStatusPayload(sim.amp)));
  assert.equal(state.model, '2K-FA');
  assert.equal(state.mode, MODE.OPERATE);
  assert.equal(state.transmitting, true);
  assert.equal(state.bandMetres, 20);
  assert.equal(state.antenna, 3);
  assert.equal(state.atu, 'bypass');
  assert.equal(state.rxAntenna, '2r');
  assert.equal(state.input, 2);
  assert.equal(state.powerLevel, 'HIGH');
  assert.equal(state.outputWatts, 1200);
  assert.equal(state.swrAtu, 1.1);
  assert.equal(state.swrAntenna, 1.25);
  assert.equal(state.supplyVolts, 48);
  assert.equal(state.supplyAmps, 25);
  assert.deepEqual(state.temperatures, { upperC: 45, lowerC: 41, combinerC: 39 });
  assert.deepEqual(state.warnings, [WARNINGS.OVERHEATING]);
  assert.deepEqual(state.alarms, [ALARMS.SWR_LIMIT]);
});

test('toGenericState handles standby, 1.3K-FA, unknown ids and letters and every ATU char', () => {
  const sim = new SpeSimulator({ id: '13K' });
  sim.amp.antenna = 2;
  sim.amp.atuChar = 't';
  sim.amp.rxAntenna = '0r';
  let state = toGenericState(parseStatus(formatStatusPayload(sim.amp)));
  assert.equal(state.model, '1.3K-FA');
  assert.equal(state.mode, MODE.STANDBY);
  assert.equal(state.transmitting, false);
  assert.equal(state.atu, 'tunable');
  assert.equal(state.rxAntenna, null);
  assert.deepEqual(state.warnings, []);
  assert.deepEqual(state.alarms, []);

  const status = parseStatus(formatStatusPayload(sim.amp));
  status.id = '99X';
  status.bandCode = '99';
  status.modeLetter = '?';
  status.atuChar = '?';
  status.powerLevelLetter = '?';
  status.warningLetter = 'Z';
  status.alarmLetter = 'Q';
  status.antennaPort = 0;
  state = toGenericState(status);
  assert.equal(state.model, '99X');
  assert.equal(state.mode, MODE.UNKNOWN);
  assert.equal(state.bandMetres, null);
  assert.equal(state.atu, null);
  assert.equal(state.powerLevel, null);
  assert.equal(state.antenna, null);
  assert.deepEqual(state.warnings, []);
  assert.deepEqual(state.alarms, []);
});

// Real 2K-FA over USB, captured with tools/probe/spe-probe.ps1 on the station PC (COM3, 115200 8N1,
// 2026-12-19, status key 0x90). The payload is `,20K,S,R,x,1,07,1a,0r,M,0000, 0.00, 0.00, 0.0, 0.0, 28, 28,
// 26,N,N,` (leading and trailing comma), then the two checksum bytes, then `2C 0D 0A`.
test('a real 2K-FA status frame from the station PC decodes (USB, 2026-12-19)', () => {
  const hex = fs.readFileSync(path.join(__dirname, 'fixtures', 'spe-2kfa-status-frame.hex'), 'utf8').trim();
  const frame = Buffer.from(hex, 'hex');
  assert.equal(frame.length, 76);
  const frames = new AmpFrameDecoder().push(frame);
  assert.equal(frames.length, 1);
  assert.equal(frames[0].type, 'status');
  const status = parseStatus(frames[0].payload);
  assert.equal(status.id, '20K');
  assert.equal(status.modeLetter, 'S');
  assert.equal(status.bandCode, '07');
  assert.equal(status.powerLevelLetter, 'M');
  assert.deepEqual([status.tempUpper, status.tempLower, status.tempCombiner], [28, 28, 26]);
  const state = toGenericState(status);
  assert.equal(state.model, '2K-FA');
  assert.equal(state.mode, MODE.STANDBY);
  assert.equal(state.bandMetres, 15);
  assert.equal(state.antenna, 1);
  assert.equal(state.atu, 'on');
  assert.equal(state.rxAntenna, null);
  assert.equal(state.input, 1);
  assert.equal(state.powerLevel, 'MID');
  assert.deepEqual(state.temperatures, { upperC: 28, lowerC: 28, combinerC: 26 });
  assert.deepEqual(state.warnings, []);
  assert.deepEqual(state.alarms, []);
});
