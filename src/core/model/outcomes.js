'use strict';

/**
 * Result of a generic command, in phases:
 *  - ACCEPTED: the target understood the command and started it
 *  - CONFIRMED: the target state was read back and shows the requested result
 *  - UNKNOWN: sent, but no proof arrived (lost echo / lost status) - never treat as success
 *  - FAILED: refused or failed, with a reason
 *  - NOT_SUPPORTED: the amplifier has no such capability
 * Exposed protocols (PGXL, HTTP) decide per command which phase triggers their protocol reply.
 */
const OUTCOME = Object.freeze({
  ACCEPTED: 'accepted',
  CONFIRMED: 'confirmed',
  UNKNOWN: 'unknown',
  FAILED: 'failed',
  NOT_SUPPORTED: 'not-supported',
});

const PHASES = Object.freeze(Object.values(OUTCOME));

/**
 * @param {string} phase  one of OUTCOME
 * @param {object} [extra]  e.g. { reason: '...' }
 * @returns {{phase: string, reason?: string}}
 */
function result(phase, extra = {}) {
  if (!PHASES.includes(phase)) throw new Error(`unknown outcome phase: ${phase}`);
  return { phase, ...extra };
}

/** True when the phase is a final answer for the caller (everything except accepted). */
function isFinal(res) {
  return res.phase !== OUTCOME.ACCEPTED;
}

module.exports = { OUTCOME, PHASES, result, isFinal };
