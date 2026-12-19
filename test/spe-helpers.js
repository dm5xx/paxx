'use strict';

const { SpeExpertDriver } = require('../src/drivers/spe-expert/SpeExpertDriver');
const { SpeSimulator } = require('../src/drivers/spe-expert/SpeSimulator');
const { sumBytes } = require('../src/drivers/spe-expert/frames');
const { LINK } = require('../src/core/model/state');

/** Short timeouts and poll interval so the tests run in milliseconds. */
const FAST = {
  pollIntervalMs: 5, echoTimeoutMs: 40, statusTimeoutMs: 40, powerOnTimeoutMs: 80, missRetryMs: 2,
  powerOnLeadMs: 3, powerOnPulseMs: 5, // the power-on pin sequence, shortened for the tests
};

/** Polls a predicate until it holds (or fails after timeoutMs). */
async function waitFor(predicate, timeoutMs = 2000) {
  const start = Date.now();
  for (;;) {
    if (predicate()) return;
    if (Date.now() - start > timeoutMs) throw new Error('waitFor timeout');
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
}

/**
 * Driver on a fresh simulator, started and connected.
 * @param {object} [simOptions]  SpeSimulator options
 * @param {object} [driverOptions]  extra SpeExpertDriver options (remoteOn, model, ...)
 */
async function setup(simOptions = {}, driverOptions = {}) {
  const sim = new SpeSimulator(simOptions);
  const logs = [];
  const driver = new SpeExpertDriver({ transport: sim, ...FAST, log: (m) => logs.push(m), ...driverOptions });
  await driver.start();
  await waitFor(() => driver.link === LINK.CONNECTED);
  return { sim, driver, logs };
}

/** A status frame around an arbitrary 67-byte payload. */
function framedStatus(payload) {
  const sum = sumBytes(payload);
  return Buffer.concat([
    Buffer.from([0xaa, 0xaa, 0xaa, 0x43]), payload, Buffer.from([sum & 0xff, (sum >> 8) & 0xff, 0x0d, 0x0a]),
  ]);
}

module.exports = { FAST, waitFor, setup, framedStatus };
