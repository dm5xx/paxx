'use strict';

/** Amplifier mode as the generic model sees it. */
const MODE = Object.freeze({
  OFF: 'off',
  STANDBY: 'standby',
  OPERATE: 'operate',
  UNKNOWN: 'unknown',
});

/** Link status between Paxx and the amplifier. */
const LINK = Object.freeze({
  CONNECTED: 'connected',
  DISCONNECTED: 'disconnected',
});

/**
 * Empty generic state: everything unknown until the driver reports it.
 * @typedef {object} AmplifierState
 * @property {string|null} model            e.g. '2K-FA'
 * @property {string} mode                  MODE.*
 * @property {boolean} transmitting
 * @property {number|null} bandMetres
 * @property {number|null} frequencyHz      transmit frequency in Hz when the amplifier reports it
 * @property {number|null} antenna          TX antenna port
 * @property {string|null} atu              'on' | 'bypass' | 'tunable' | null
 * @property {string|null} rxAntenna
 * @property {number|null} input
 * @property {string|null} powerLevel       'LOW' | 'MID' | 'HIGH' | null
 * @property {number|null} outputWatts
 * @property {number|null} swrAtu
 * @property {number|null} swrAntenna
 * @property {number|null} supplyVolts
 * @property {number|null} supplyAmps
 * @property {{upperC: number|null, lowerC: number|null, combinerC: number|null}} temperatures
 * @property {string[]} warnings            ids from model/conditions WARNINGS
 * @property {string[]} alarms              ids from model/conditions ALARMS
 * @property {string|null} faultText        the amplifier's own error words when it has no neutral id
 * @returns {AmplifierState}
 */
function emptyState() {
  return {
    model: null,
    mode: MODE.UNKNOWN,
    transmitting: false,
    bandMetres: null,
    frequencyHz: null,
    antenna: null,
    atu: null,
    rxAntenna: null,
    input: null,
    powerLevel: null,
    outputWatts: null,
    swrAtu: null,
    swrAntenna: null,
    supplyVolts: null,
    supplyAmps: null,
    temperatures: { upperC: null, lowerC: null, combinerC: null },
    warnings: [],
    alarms: [],
    faultText: null,
  };
}

/** Deep-enough copy: nested temperature object and the string lists are new objects. */
function copyState(state) {
  return {
    ...state,
    temperatures: { ...state.temperatures },
    warnings: [...state.warnings],
    alarms: [...state.alarms],
  };
}

module.exports = { MODE, LINK, emptyState, copyState };
