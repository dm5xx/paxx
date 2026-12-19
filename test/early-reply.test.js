'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EarlyReplyGate, OK_PHASES } = require('../src/core/bridge/EarlyReply');
const { OUTCOME, result } = require('../src/core/model/outcomes');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function makeGate(delayMs, extra = {}) {
  const calls = [];
  const gate = new EarlyReplyGate({
    delayMs,
    onEarlyOk: () => calls.push(['early-ok']),
    onFinal: (res) => calls.push(['final', res.phase]),
    onLate: (res) => calls.push(['late', res.phase]),
    ...extra,
  });
  return { gate, calls };
}

test('a result within the delay is answered with the real outcome, no early OK', async () => {
  const { gate, calls } = makeGate(40);
  gate.accepted();
  gate.settled(result(OUTCOME.CONFIRMED));
  assert.deepEqual(calls, [['final', OUTCOME.CONFIRMED]]);
  await sleep(60);
  assert.deepEqual(calls, [['final', OUTCOME.CONFIRMED]]); // the timer was cleared
});

test('a slow confirmation sends the early OK first and no late notice', async () => {
  const { gate, calls } = makeGate(5);
  gate.accepted();
  await sleep(20);
  assert.deepEqual(calls, [['early-ok']]);
  gate.settled(result(OUTCOME.CONFIRMED));
  assert.deepEqual(calls, [['early-ok']]);
});

test('a slow failure sends the early OK and then the late notice', async () => {
  const { gate, calls } = makeGate(5);
  gate.accepted();
  await sleep(20);
  gate.settled(result(OUTCOME.FAILED, { reason: 'mode is standby, not operate' }));
  assert.deepEqual(calls, [['early-ok'], ['late', OUTCOME.FAILED]]);
});

test('accepted (key echoed, nothing to confirm) counts as success and needs no late notice', async () => {
  const { gate, calls } = makeGate(5);
  gate.accepted();
  await sleep(20);
  gate.settled(result(OUTCOME.ACCEPTED));
  assert.deepEqual(calls, [['early-ok']]);
  assert.ok(OK_PHASES.includes(OUTCOME.CONFIRMED) && OK_PHASES.includes(OUTCOME.ACCEPTED));
});

test('a command that was never accepted is answered by onFinal with its outcome', () => {
  const { gate, calls } = makeGate(5);
  gate.settled(result(OUTCOME.NOT_SUPPORTED));
  gate.settled(result(OUTCOME.FAILED)); // second call is ignored
  assert.deepEqual(calls, [['final', OUTCOME.NOT_SUPPORTED]]);
});

test('a delay of 0 fires the early OK on the next tick; repeated accepted() and settled() are ignored', async () => {
  const { gate, calls } = makeGate(0);
  gate.accepted();
  gate.accepted();
  await sleep(5);
  gate.accepted();
  gate.settled(result(OUTCOME.UNKNOWN));
  gate.settled(result(OUTCOME.CONFIRMED));
  assert.deepEqual(calls, [['early-ok'], ['late', OUTCOME.UNKNOWN]]);
});

test('the constructor rejects a negative or non-numeric delay; default callbacks are harmless', () => {
  assert.throws(() => new EarlyReplyGate({ delayMs: -1 }), /early reply delay must be a number >= 0, got -1/);
  assert.throws(() => new EarlyReplyGate({ delayMs: '100' }), /early reply delay/);
  assert.throws(() => new EarlyReplyGate({ delayMs: Number.NaN }), /early reply delay/);
  const gate = new EarlyReplyGate();
  gate.accepted();
  gate.settled(result(OUTCOME.CONFIRMED));
  assert.equal(gate.delayMs, 0);
});
