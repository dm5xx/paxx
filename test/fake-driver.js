'use strict';

const { EventEmitter } = require('node:events');
const { OUTCOME, result } = require('../src/core/model/outcomes');

/** Capabilities of an SPE Expert 2K-FA as the SPE driver will declare them (guide p. 7-9). */
const SPE_2K_FA_CAPABILITIES = Object.freeze({
  operate: true,
  bands: [160, 80, 60, 40, 30, 20, 17, 15, 12, 10, 6],
  antennas: 6,
  inputs: 2,
  powerLevels: ['LOW', 'MID', 'HIGH'],
  tune: true,
  manualTune: true,
  panelKeys: ['display', 'cat', 'left', 'right', 'set'],
  powerOff: true,
  powerOn: false,
  backlight: true,
});

/**
 * Test double for the amplifier driver port (see AmplifierService). `plan` is consumed per execute() call:
 * an Error is thrown, a function is called with the command, anything else is returned as the result
 * (default: CONFIRMED).
 */
class FakeDriver extends EventEmitter {
  constructor({ capabilities = SPE_2K_FA_CAPABILITIES, plan = [] } = {}) {
    super();
    this.capabilities = capabilities;
    this.plan = [...plan];
    this.executed = [];
  }

  async execute(command) {
    this.executed.push(command);
    const next = this.plan.shift();
    if (typeof next === 'function') return next(command);
    if (next instanceof Error) throw next;
    return next || result(OUTCOME.CONFIRMED);
  }

  emitState(state) {
    this.emit('state', state);
  }

  emitLink(link) {
    this.emit('link', link);
  }
}

module.exports = { FakeDriver, SPE_2K_FA_CAPABILITIES };
