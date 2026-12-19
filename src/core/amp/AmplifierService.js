'use strict';

const { EventEmitter } = require('node:events');
const { OUTCOME, result } = require('../model/outcomes');
const { supports } = require('../model/capabilities');
const { LINK, emptyState, copyState } = require('../model/state');

/**
 * Owns one amplifier: last known state, link status and the command queue.
 *
 * Driver port (injected; the SPE Expert driver of phase 3 implements it):
 *   { id: string,
 *     capabilities: Capabilities,
 *     on(event, listener),              // 'state' (generic state object), 'link' (LINK.*)
 *     execute(command) -> Promise<{phase, reason?}> }   // command from parseCommand()
 *
 * Events of the service: 'state' with a snapshot `{ amplifierId, link, updatedAt, state }`,
 * 'link' with the LINK value. Commands are serialised: one in flight per amplifier, the next waits.
 */
class AmplifierService extends EventEmitter {
  /**
   * @param {{id: string, driver: object, clock?: () => string, log?: Function}} options
   */
  constructor({ id, driver, clock = () => new Date().toISOString(), log = () => {} }) {
    super();
    this.id = id;
    this.driver = driver;
    this.clock = clock;
    this.log = log;
    this.state = emptyState();
    this.link = LINK.DISCONNECTED;
    this.updatedAt = null;
    this.chain = Promise.resolve();
    this.driver.on('state', (state) => this.updateState(state));
    this.driver.on('link', (link) => this.updateLink(link));
  }

  /** Capabilities of the connected amplifier family. */
  get capabilities() {
    return this.driver.capabilities;
  }

  /** Last known state, a copy the caller may keep. */
  snapshot() {
    return { amplifierId: this.id, link: this.link, updatedAt: this.updatedAt, state: copyState(this.state) };
  }

  /**
   * Sends one validated generic command. Answers NOT_SUPPORTED without touching the driver when the
   * amplifier family cannot do it.
   * @param {object} command  output of parseCommand()
   * @param {{onAccepted?: Function}} [options]  onAccepted runs when the command leaves the queue and the
   *   driver starts on it, BEFORE the driver confirms. Exposed protocols reply early to their client then
   *   (user decision 2026-12-19: the PGXL client gets its reply at once so it does not run into a timeout;
   *   an `unknown`/`failed` outcome that arrives later is reported to the client afterwards).
   * @returns {Promise<{phase: string, reason?: string}>}
   */
  execute(command, { onAccepted = null } = {}) {
    if (!supports(this.capabilities, command)) {
      return Promise.resolve(result(OUTCOME.NOT_SUPPORTED, { reason: `${this.id} does not support ${command.type}` }));
    }
    const run = this.chain.then(() => {
      if (onAccepted) {
        try {
          onAccepted(command);
        } catch (e) {
          this.log(`amplifier ${this.id}: onAccepted failed: ${e.message}`);
        }
      }
      return this.send(command);
    });
    this.chain = run.catch(() => {});
    return run;
  }

  async send(command) {
    try {
      return await this.driver.execute(command);
    } catch (e) {
      this.log(`amplifier ${this.id}: ${command.type} failed: ${e.message}`);
      return result(OUTCOME.FAILED, { reason: e.message });
    }
  }

  /**
   * Driver reported a new state (partial objects are merged over the empty state).
   * An unchanged state only moves the timestamp: no event, so the 2/s status poll does not flood
   * the event stream (SSE) when nothing happened.
   */
  updateState(state) {
    const next = copyState({ ...emptyState(), ...state });
    this.updatedAt = this.clock();
    if (JSON.stringify(next) === JSON.stringify(this.state)) return;
    this.state = next;
    this.emit('state', this.snapshot());
  }

  /** Driver reported the link status. */
  updateLink(link) {
    if (link !== LINK.CONNECTED && link !== LINK.DISCONNECTED) {
      this.log(`amplifier ${this.id}: ignored unknown link value ${link}`);
      return;
    }
    this.link = link;
    this.updatedAt = this.clock();
    this.emit('link', link);
    this.emit('state', this.snapshot());
  }
}

module.exports = { AmplifierService };
