'use strict';

const { EventEmitter } = require('node:events');
const { OUTCOME, result } = require('../model/outcomes');
const { supports } = require('../model/capabilities');
const { MODE, LINK, emptyState, copyState } = require('../model/state');

const SUCCESS_PHASES = Object.freeze([OUTCOME.CONFIRMED, OUTCOME.ACCEPTED]);

/**
 * Combined outcome of several amplifiers: CONFIRMED when every member confirmed (ACCEPTED when only
 * accepted), otherwise the first non-success phase with the reasons joined.
 */
function combineResults(results) {
  const bad = results.find((res) => !SUCCESS_PHASES.includes(res.phase));
  if (bad) {
    const reason = results
      .map((res, i) => (res.reason ? `${i + 1}: ${res.reason}` : null))
      .filter(Boolean)
      .join('; ');
    return result(bad.phase, reason ? { reason } : {});
  }
  return result(results.some((res) => res.phase === OUTCOME.CONFIRMED) ? OUTCOME.CONFIRMED : OUTCOME.ACCEPTED);
}

/**
 * Aggregated state of a combiner group: power and current summed, temperatures / voltage / SWR as the
 * highest (worst) reading, warnings and alarms joined, operate only when every member operates, links
 * connected only when every member is connected.
 */
function aggregateStates(states) {
  const first = (getter) => {
    const value = states.map(getter).find((v) => v != null);
    return value === undefined ? null : value;
  };
  const max = (getter) => {
    const values = states.map(getter).filter((v) => v != null);
    return values.length ? Math.max(...values) : null;
  };
  const sum = (getter) => (states.some((s) => getter(s) != null)
    ? states.reduce((acc, s) => acc + (getter(s) || 0), 0)
    : null);
  const allOperate = states.every((s) => s.mode === MODE.OPERATE);
  const allStandby = states.every((s) => s.mode === MODE.STANDBY);
  const allOff = states.every((s) => s.mode === MODE.OFF);
  const mode = allOperate ? MODE.OPERATE : allStandby ? MODE.STANDBY : allOff ? MODE.OFF : MODE.UNKNOWN;
  return copyState({
    ...emptyState(),
    ...states[0],
    mode,
    transmitting: states.some((s) => s.transmitting),
    bandMetres: first((s) => s.bandMetres),
    antenna: first((s) => s.antenna),
    atu: first((s) => s.atu),
    rxAntenna: first((s) => s.rxAntenna),
    input: first((s) => s.input),
    powerLevel: first((s) => s.powerLevel),
    outputWatts: sum((s) => s.outputWatts),
    swrAtu: max((s) => s.swrAtu),
    swrAntenna: max((s) => s.swrAntenna),
    supplyVolts: max((s) => s.supplyVolts),
    supplyAmps: sum((s) => s.supplyAmps),
    temperatures: {
      upperC: max((s) => s.temperatures && s.temperatures.upperC),
      lowerC: max((s) => s.temperatures && s.temperatures.lowerC),
      combinerC: max((s) => s.temperatures && s.temperatures.combinerC),
    },
    warnings: [...new Set(states.flatMap((s) => s.warnings || []))],
    alarms: [...new Set(states.flatMap((s) => s.alarms || []))],
  });
}

/**
 * One target made of several amplifiers operated together (e.g. two 2K-FAs on one combiner, OpsLog's
 * "Amplificateurs commandes ensemble"). Same interface as AmplifierService, so router, HTTP API, UI and
 * the PGXL endpoint do not know the difference (id, capabilities, snapshot, execute, events 'state').
 */
class GroupAmplifierService extends EventEmitter {
  /**
   * @param {{id?: string, members: object[], log?: Function}} options  members: AmplifierService instances
   */
  constructor({ id = 'combined', members, log = () => {} } = {}) {
    super();
    if (!Array.isArray(members) || members.length === 0) throw new Error('a group needs at least one amplifier');
    this.id = id;
    this.members = members;
    this.log = log;
    for (const member of members) member.on('state', () => this.emit('state', this.snapshot()));
  }

  /** Capabilities every member shares (bands / power levels as intersection, counts as minimum). */
  get capabilities() {
    const caps = this.members.map((m) => m.capabilities);
    const shared = (values) => values[0].filter((v) => values.every((list) => list.includes(v)));
    const all = (name) => caps.every((c) => Boolean(c[name]));
    return {
      operate: all('operate'),
      bands: shared(caps.map((c) => c.bands)),
      antennas: Math.min(...caps.map((c) => c.antennas)),
      inputs: Math.min(...caps.map((c) => c.inputs)),
      powerLevels: shared(caps.map((c) => c.powerLevels)),
      tune: all('tune'),
      manualTune: all('manualTune'),
      panelKeys: shared(caps.map((c) => c.panelKeys || [])),
      powerOff: all('powerOff'),
      powerOn: all('powerOn'),
      backlight: all('backlight'),
      errorReset: all('errorReset'),
    };
  }

  /** Aggregated snapshot of every member. */
  snapshot() {
    const snaps = this.members.map((m) => m.snapshot());
    const link = snaps.every((s) => s.link === LINK.CONNECTED) ? LINK.CONNECTED : LINK.DISCONNECTED;
    const updatedAt = snaps.map((s) => s.updatedAt).filter(Boolean).sort().pop() || null;
    return { amplifierId: this.id, link, updatedAt, state: aggregateStates(snaps.map((s) => s.state)) };
  }

  /**
   * Sends the command to every member (their own queues run in parallel); onAccepted fires once when the
   * group starts on it.
   */
  async execute(command, { onAccepted = null } = {}) {
    if (!supports(this.capabilities, command)) {
      return result(OUTCOME.NOT_SUPPORTED, { reason: `${this.id} does not support ${command.type}` });
    }
    if (onAccepted) {
      try {
        onAccepted(command);
      } catch (e) {
        this.log(`group ${this.id}: onAccepted failed: ${e.message}`);
      }
    }
    const results = await Promise.all(this.members.map((member) => member.execute(command)));
    return combineResults(results);
  }
}

module.exports = { GroupAmplifierService, combineResults, aggregateStates };
