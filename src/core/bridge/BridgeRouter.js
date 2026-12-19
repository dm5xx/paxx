'use strict';

const { EventEmitter } = require('node:events');
const { parseCommand } = require('../model/commands');
const { OUTCOME, result } = require('../model/outcomes');

/**
 * Connects command sources to amplifier targets.
 *  - sources are names: 'ui', 'http', 'pgxl', ... (one per exposed interface / the UI)
 *  - addAmplifier(service, { isDefault }) registers an AmplifierService; the first one becomes the default
 *  - bind(source, amplifierId) lets one source talk to a specific amplifier instead of the default
 *  - send(source, rawCommand) validates the command, finds the target and delegates to the service
 *  - every state of every amplifier is re-emitted as 'state' (the service's snapshot)
 * Later phases add several amplifiers and several endpoints without changing this class.
 */
class BridgeRouter extends EventEmitter {
  constructor({ log = () => {} } = {}) {
    super();
    this.amplifiers = new Map();
    this.bindings = new Map();
    this.defaultTarget = null;
    this.log = log;
  }

  /**
   * @param {object} service  AmplifierService
   * @param {{isDefault?: boolean}} [options]
   */
  addAmplifier(service, { isDefault = false } = {}) {
    if (this.amplifiers.has(service.id)) throw new Error(`amplifier already added: ${service.id}`);
    this.amplifiers.set(service.id, service);
    if (isDefault || !this.defaultTarget) this.defaultTarget = service.id;
    service.on('state', (snapshot) => this.emit('state', snapshot));
    this.log(`bridge: amplifier ${service.id} added${this.defaultTarget === service.id ? ' (default)' : ''}`);
    return service;
  }

  /** Binds one source to one amplifier (throws for an unknown amplifier id). */
  bind(source, amplifierId) {
    if (!this.amplifiers.has(amplifierId)) throw new Error(`unknown amplifier: ${amplifierId}`);
    this.bindings.set(source, amplifierId);
  }

  /** Amplifier id a source talks to: its binding, else the default; null when none is configured. */
  targetFor(source) {
    return this.bindings.get(source) || this.defaultTarget;
  }

  /**
   * Validates and sends a raw command (object, as received from a client) for a source.
   * @param {string} source
   * @param {object} raw
   * @param {{onAccepted?: Function}} [options]  passed on to AmplifierService.execute (early reply)
   * @returns {Promise<{phase: string, reason?: string}>}
   */
  async send(source, raw, { onAccepted = null } = {}) {
    const parsed = parseCommand(raw);
    if (!parsed.ok) return result(OUTCOME.FAILED, { reason: parsed.error });
    const targetId = this.targetFor(source);
    const service = targetId ? this.amplifiers.get(targetId) : null;
    if (!service) return result(OUTCOME.FAILED, { reason: 'no amplifier configured' });
    return service.execute(parsed.command, { onAccepted });
  }

  /**
   * Validates and sends a raw command to ONE specific amplifier (per-amplifier command, e.g. the power
   * level of one amplifier of a combiner group). Unknown ids answer FAILED with the reason.
   * @param {string} amplifierId
   * @param {object} raw
   * @param {{onAccepted?: Function}} [options]
   * @returns {Promise<{phase: string, reason?: string}>}
   */
  async sendTo(amplifierId, raw, { onAccepted = null } = {}) {
    const parsed = parseCommand(raw);
    if (!parsed.ok) return result(OUTCOME.FAILED, { reason: parsed.error });
    const service = this.amplifiers.get(amplifierId);
    if (!service) return result(OUTCOME.FAILED, { reason: `unknown amplifier: ${amplifierId}` });
    return service.execute(parsed.command, { onAccepted });
  }

  /** Snapshot for a source's target (or the default target), or null when nothing is configured. */
  snapshot(source = null) {
    const id = source ? this.targetFor(source) : this.defaultTarget;
    const service = id ? this.amplifiers.get(id) : null;
    return service ? service.snapshot() : null;
  }

  /** Snapshots of every amplifier, keyed by amplifier id. */
  snapshots() {
    const out = {};
    for (const [id, service] of this.amplifiers) out[id] = service.snapshot();
    return out;
  }
}

module.exports = { BridgeRouter };
