'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const P = require('../src/drivers/rfkit/RfkitProtocol');

test('parseInfo reads the device identity; requires a device field', () => {
  const info = P.parseInfo(JSON.stringify({
    device: 'RF2K-S', custom_device_name: 'Shack amp', software_version: { GUI: 200, controller: 201 },
  }));
  assert.deepEqual(info, { device: 'RF2K-S', customName: 'Shack amp', guiVersion: 200, controllerVersion: 201 });
  assert.deepEqual(P.parseInfo('{"device":"RF2K-S"}'), { device: 'RF2K-S', customName: '', guiVersion: null, controllerVersion: null });
  assert.equal(P.parseInfo('{"device": 5}'), null);
  assert.equal(P.parseInfo('not json'), null);
  assert.equal(P.parseInfo(''), null);
  assert.equal(P.parseInfo('[]'), null);
  assert.equal(P.parseInfo(null), null);
});

test('parsePower reads the six readings with units; a partial document is refused', () => {
  const body = JSON.stringify({
    temperature: { value: 31.5, unit: '\u00b0C' },
    voltage: { value: 48.2, unit: 'V' },
    current: { value: 21.4, unit: 'A' },
    forward: { value: 850, max_value: 1600, unit: 'W' },
    reflected: { value: 12, unit: 'W' },
    swr: { value: 1.2, max_value: 5, unit: '' },
  });
  const power = P.parsePower(body);
  assert.equal(power.temperature.value, 31.5);
  assert.equal(power.forward.value, 850);
  assert.equal(power.forward.maxValue, 1600);
  assert.equal('maxValue' in power.reflected, false);
  assert.equal(power.swr.unit, '');
  assert.equal(P.parsePower('{}'), null);
  assert.equal(P.parsePower(JSON.stringify({ temperature: { value: 'warm' } })), null);
  assert.equal(P.parsePower('[1]'), null);
});

test('parseData reads band, frequency and the free-text status', () => {
  const data = P.parseData(JSON.stringify({
    band: { value: 20, unit: 'm' }, frequency: { value: 14200000, unit: 'Hz' }, status: 'High SWR',
  }));
  assert.deepEqual(data, { band: { value: 20, unit: 'm' }, frequency: { value: 14200000, unit: 'Hz' }, status: 'High SWR' });
  const idle = P.parseData(JSON.stringify({ band: { value: 20, unit: 'm' }, frequency: { value: 14.2, unit: 'MHz' } }));
  assert.equal(idle.status, '');
  assert.equal(P.parseData('{"band":{}}'), null);
});

test('parseTuner knows the modes; unknown control values are refused', () => {
  const tuner = P.parseTuner(JSON.stringify({
    mode: 'AUTO', setup: 'CL', L: { value: 12, unit: '' }, C: { value: 140, unit: '' },
    tuned_frequency: { value: 14200000, unit: 'Hz' },
  }));
  assert.equal(tuner.mode, 'AUTO');
  assert.equal(tuner.setup, 'CL');
  assert.equal(tuner.l.value, 12);
  assert.equal(tuner.tunedFrequency.value, 14200000);
  assert.equal(P.parseTuner('{"mode":"AUTO_TUNING_FROM_AUTO"}').mode, 'TUNING');
  assert.equal(P.parseTuner('{"mode":false}').mode, 'OFF'); // the document's generator artifact
  assert.equal(P.parseTuner('{"mode":"OFF"}').mode, 'OFF');
  assert.equal(P.parseTuner('{"mode":true}'), null);
  assert.equal(P.parseTuner('{"mode":"SLEEP"}'), null);
  assert.equal(P.parseTuner('{"setup":"CL"}'), null);
  assert.equal(P.parseTuner('{"mode":"MANUAL","setup":"WEIRD"}').setup, null);
});

test('parseOperateMode, parseInterface, parseError and the request builders', () => {
  assert.equal(P.parseOperateMode('{"operate_mode":"OPERATE"}'), 'OPERATE');
  assert.equal(P.parseOperateMode('{"operate_mode":"STANDBY"}'), 'STANDBY');
  assert.equal(P.parseOperateMode('{"operate_mode":"TURBO"}'), null);
  assert.equal(P.parseOperateMode('x'), null);
  assert.deepEqual(P.parseInterface('{"operational_interface":"CAT","error":""}'), { active: 'CAT', error: '' });
  assert.deepEqual(P.parseInterface('{"operational_interface":"TCI","error":"no link"}'), { active: 'TCI', error: 'no link' });
  assert.equal(P.parseInterface('{"operational_interface":"USB"}'), null);
  assert.deepEqual(P.parseError('{"status":"error","reason":"antenna is disabled"}'), {
    status: 'error', reason: 'antenna is disabled',
  });
  assert.equal(P.parseError('nope'), null);
  assert.equal(P.buildOperateBody(true), '{"operate_mode":"OPERATE"}');
  assert.equal(P.buildOperateBody(false), '{"operate_mode":"STANDBY"}');
  assert.equal(P.buildAntennaBody(2), '{"type":"INTERNAL","number":2}');
  assert.equal(P.buildAntennaBody(0), null);
  assert.equal(P.buildAntennaBody(5), null);
  assert.equal(P.buildAntennaBody('2'), null);
  assert.equal(P.buildTunerStartBody(), '{"tuner_mode":"START"}');
});

test('parseAntennas accepts the bare array and the wrapped object; malformed entries are skipped', () => {
  const list = P.parseAntennas(JSON.stringify([
    { type: 'INTERNAL', number: 1, state: 'ACTIVE' },
    { type: 'INTERNAL', number: 2, state: 'AVAILABLE' },
    { type: 'INTERNAL', number: 9, state: 'AVAILABLE' }, // out of range: skipped
    { type: 'EXTERNAL', number: 16, state: 'AVAILABLE' },
    { type: 'EXTERNAL', state: 'DISABLED' },
    { type: 'INTERNAL', number: 3, state: 'BROKEN' }, // unknown state: skipped
    'nonsense',
  ]));
  assert.deepEqual(list.map((a) => [a.type, a.number, a.state, a.externalPort]), [
    ['INTERNAL', 1, 'ACTIVE', null],
    ['INTERNAL', 2, 'AVAILABLE', null],
    ['EXTERNAL', 0, 'AVAILABLE', 16],
    ['EXTERNAL', 0, 'DISABLED', null],
  ]);
  const wrapped = P.parseAntennas(JSON.stringify({ antennas: [{ type: 'INTERNAL', number: 4, state: 'ACTIVE' }] }));
  assert.deepEqual(wrapped, [{ type: 'INTERNAL', number: 4, externalPort: null, state: 'ACTIVE' }]);
  assert.equal(P.parseAntennas('{"list":[]}'), null);
  assert.equal(P.parseAntennas(''), null);
  assert.equal(P.parseAntennas('{"antennas": 5}'), null);
});

test('presentation helpers: temperature, frequency, band, ATU state, active antenna', () => {
  assert.equal(P.toCelsius({ value: 31.5, unit: '\u00b0C' }), 31.5);
  assert.equal(P.toCelsius({ value: 100, unit: '\u00b0F' }), 37.8);
  assert.equal(P.toCelsius({ value: 100, unit: 'F' }), 37.8);
  assert.equal(P.toCelsius(null), null);
  assert.equal(P.toHz({ value: 14200000, unit: 'Hz' }), 14200000);
  assert.equal(P.toHz({ value: 14200, unit: 'kHz' }), 14200000);
  assert.ok(Math.abs(P.toHz({ value: 14.2, unit: 'MHz' }) - 14200000) < 1e-3);
  assert.equal(P.toHz({ value: 14, unit: '' }), 14);
  assert.equal(P.toHz({ value: 14, unit: 'furlong' }), null);
  assert.equal(P.toHz(null), null);
  assert.equal(P.bandMetres({ value: 20, unit: 'm' }), 20);
  assert.equal(P.bandMetres({ value: 20, unit: 'MHz' }), null);
  assert.equal(P.bandMetres(null), null);
  assert.equal(P.atuState({ mode: 'AUTO' }), 'on');
  assert.equal(P.atuState({ mode: 'TUNING' }), 'on');
  assert.equal(P.atuState({ mode: 'MANUAL', setup: 'CL' }), 'on');
  assert.equal(P.atuState({ mode: 'MANUAL', setup: 'BYPASS' }), 'bypass');
  assert.equal(P.atuState({ mode: 'BYPASS' }), 'bypass');
  assert.equal(P.atuState({ mode: 'OFF' }), null);
  assert.equal(P.atuState(null), null);
  assert.deepEqual(P.activeAntenna([{ type: 'INTERNAL', number: 2, state: 'ACTIVE' }]), { number: 2 });
  assert.equal(P.activeAntenna([{ type: 'EXTERNAL', number: 0, state: 'ACTIVE' }]), null);
  assert.equal(P.activeAntenna([]), null);
  assert.equal(P.activeAntenna(null), null);
});
