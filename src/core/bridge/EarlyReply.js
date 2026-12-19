'use strict';

const { OUTCOME } = require('../model/outcomes');
const { DEFAULT_TIMERS } = require('../timers');

/** Final phases that count as success; anything else is reported as a late notice after an early OK. */
const OK_PHASES = Object.freeze([OUTCOME.CONFIRMED, OUTCOME.ACCEPTED]);

/**
 * Timing rule of an endpoint that answers a command before the amplifier has confirmed it
 * (user decision 2026-12-19: "send OK first, with an adjustable time").
 *
 * The SPE reports its status late (key sequence + status read-back); a PGXL client (OpsLog) expects its
 * reply quickly. So the endpoint gets:
 *  - the real outcome within `delayMs` of acceptance: `onFinal(result)` and nothing else - no early OK;
 *  - no outcome within `delayMs`: `onEarlyOk()` goes out (the "fake OK", R<seq>|0); the outcome that
 *    arrives afterwards is passed to `onLate(result)`, but only when it is not a success phase
 *    (a confirmation needs no correction);
 *  - a command that was never accepted (invalid, not supported, no amplifier): `onFinal(result)`.
 *
 * `delayMs` is configuration (phase 5: the endpoint's `earlyReplyDelayMs`); 0 sends the early OK at once.
 * Usage in an endpoint:
 *   const gate = new EarlyReplyGate({ delayMs, onEarlyOk, onFinal, onLate });
 *   const final = await router.send('pgxl', raw, { onAccepted: () => gate.accepted() });
 *   gate.settled(final);
 */
class EarlyReplyGate {
  /**
   * @param {{delayMs?: number, timers?: object, onEarlyOk?: Function, onFinal?: Function, onLate?: Function}} [options]
   */
  constructor({ delayMs = 0, timers = DEFAULT_TIMERS, onEarlyOk = () => {}, onFinal = () => {}, onLate = () => {} } = {}) {
    if (typeof delayMs !== 'number' || !Number.isFinite(delayMs) || delayMs < 0) {
      throw new Error(`early reply delay must be a number >= 0, got ${delayMs}`);
    }
    this.delayMs = delayMs;
    this.timers = timers;
    this.onEarlyOk = onEarlyOk;
    this.onFinal = onFinal;
    this.onLate = onLate;
    this.timer = null;
    this.earlySent = false;
    this.finished = false;
  }

  /** The command left the queue and the driver starts on it: start the clock for the early OK. */
  accepted() {
    if (this.finished || this.timer || this.earlySent) return;
    this.timer = this.timers.setTimeout(() => {
      this.timer = null;
      this.earlySent = true;
      this.onEarlyOk();
    }, this.delayMs);
  }

  /** The final outcome of the command arrived (confirmed / accepted / unknown / failed / not-supported). */
  settled(result) {
    if (this.finished) return;
    this.finished = true;
    if (this.timer) {
      this.timers.clearTimeout(this.timer);
      this.timer = null;
    }
    if (!this.earlySent) {
      this.onFinal(result);
      return;
    }
    if (!OK_PHASES.includes(result.phase)) this.onLate(result);
  }
}

module.exports = { EarlyReplyGate, OK_PHASES };
