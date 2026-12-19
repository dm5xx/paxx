'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { spawn } = require('node:child_process');
const { SerialHelperTransport, resolveHelperPath } = require('../src/adapters/SerialHelperTransport');
const { SpeExpertDriver } = require('../src/drivers/spe-expert/SpeExpertDriver');
const { scanSpePorts } = require('../src/drivers/spe-expert/SpeScanner');
const { encodeKey } = require('../src/drivers/spe-expert/frames');
const { KEYS } = require('../src/drivers/spe-expert/keys');
const { LINK } = require('../src/core/model/state');
const { OUTCOME } = require('../src/core/model/outcomes');
const { FAST, waitFor } = require('./spe-helpers');

const FAKE_HELPER = path.join(__dirname, 'fake-serial-helper.js');

/** A SerialHelperTransport whose "exe" is test/fake-serial-helper.js run by node. */
function fakeTransport(mode, { id = '20K', ...options } = {}) {
  const logFile = path.join(os.tmpdir(), `paxx-helper-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}.log`);
  const transport = new SerialHelperTransport({
    path: 'COM7',
    helperPath: FAKE_HELPER,
    log: () => {},
    spawnImpl: (helper, args, opts) => spawn(process.execPath, [helper, ...args], {
      ...opts,
      env: { ...process.env, FAKE_HELPER_MODE: mode, FAKE_HELPER_ID: id, FAKE_HELPER_LOG: logFile },
    }),
    ...options,
  });
  return { transport, logFile };
}

function readLog(file) {
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8').trim().split('\n') : [];
}

test('the helper transport opens, writes, drives the control lines, receives and closes', async () => {
  const { transport, logFile } = fakeTransport('simulator');
  const data = [];
  let closes = 0;
  transport.on('data', (chunk) => data.push(chunk));
  transport.on('close', () => {
    closes += 1;
  });
  await transport.open();
  await transport.write(encodeKey(KEYS.STATUS));
  await waitFor(() => data.length > 0);
  assert.deepEqual([...data[0].slice(0, 4)], [0xaa, 0xaa, 0xaa, 0x43]);
  await transport.setLine('dtr', false);
  await transport.setLine('rts', true);
  await transport.close();
  assert.equal(closes, 0);
  await assert.rejects(() => transport.write(Buffer.from([0x01])), /serial port is not open/);
  await assert.rejects(() => transport.setLine('dtr', true), /serial port is not open/);
  const lines = readLog(logFile);
  assert.equal(lines[0], 'ARGS COM7 115200');
  assert.ok(lines.includes('TX 555555019090'));
  assert.ok(lines.includes('DTR 0'));
  assert.ok(lines.includes('RTS 1'));
  assert.ok(lines.includes('Q'));
});

test('an SPE driver works end to end over the helper transport', async () => {
  const { transport } = fakeTransport('simulator');
  const driver = new SpeExpertDriver({ transport, ...FAST, log: () => {} });
  try {
    await driver.start();
    await waitFor(() => driver.link === LINK.CONNECTED);
    assert.equal(await driver.execute({ type: 'operate.set', operate: true }).then((r) => r.phase), OUTCOME.CONFIRMED);
    assert.equal(driver.state.mode, 'operate');
  } finally {
    await driver.stop();
  }
});

test('the scanner finds an amplifier through the helper transport', async () => {
  const found = await scanSpePorts({
    makeTransport: () => {
      const { transport } = fakeTransport('simulator', { id: '13K' });
      return transport;
    },
    list: async () => [{ path: 'COM7' }],
    timeoutMs: 1000,
  });
  assert.equal(found.length, 1);
  assert.equal(found[0].path, 'COM7');
  assert.equal(found[0].model, '1.3K-FA');
});

test('helper open failures: ERR text, early exit, missing exe, start error and a silent helper', async () => {
  const failing = fakeTransport('fail').transport;
  await assert.rejects(() => failing.open(), /access denied/);

  const early = fakeTransport('exit-early').transport;
  await assert.rejects(() => early.open(), /exited before opening COM7/);

  const missing = new SerialHelperTransport({ path: 'COM7', helperPath: path.join(os.tmpdir(), 'no-such-helper.exe') });
  await assert.rejects(() => missing.open(), /serial helper failed/);

  const throwing = new SerialHelperTransport({
    path: 'COM7', helperPath: FAKE_HELPER, spawnImpl: () => {
      throw new Error('spawn exploded');
    },
  });
  await assert.rejects(() => throwing.open(), /failed to start: spawn exploded/);

  const silent = fakeTransport('no-open', { openTimeoutMs: 120 }).transport;
  await assert.rejects(() => silent.open(), /did not open COM7/);

  const noPath = resolveHelperPath();
  assert.ok(noPath.endsWith(path.join('resources', 'SerialHelper.exe')));
  assert.ok(fs.existsSync(noPath));
  assert.equal(resolveHelperPath('C:\\elsewhere\\helper.exe'), 'C:\\elsewhere\\helper.exe');
  const previous = process.resourcesPath;
  try {
    process.resourcesPath = path.join(os.tmpdir(), 'paxx-no-such-resources');
    assert.equal(resolveHelperPath(), noPath);
  } finally {
    process.resourcesPath = previous;
  }
  assert.throws(() => new SerialHelperTransport({}), /serial path is required/);
});

test('an ERR line after open is an error event; an unexpected exit is a close event', async () => {
  const { transport } = fakeTransport('error-after-open');
  const errors = [];
  let closes = 0;
  transport.on('error', (e) => errors.push(e.message));
  transport.on('close', () => {
    closes += 1;
  });
  await transport.open();
  await waitFor(() => closes === 1);
  assert.deepEqual(errors, ['read broken']);
});

test('close kills a helper that ignores the quit command', async () => {
  const { transport } = fakeTransport('no-quit', { closeTimeoutMs: 100 });
  await transport.open();
  const started = Date.now();
  await transport.close();
  assert.ok(Date.now() - started >= 80);
  await transport.close(); // second close is a no-op
});
