'use strict';

const { parseCommand, TYPES } = require('../model/commands');
const { supports } = require('../model/capabilities');
const { OUTCOME, result } = require('../model/outcomes');

/**
 * Commands the combiner mode keeps in step on every amplifier (user decisions 2026-12-19): operate /
 * standby, switch on / off (the remote-on pulse reaches the other amplifiers too) and the power level.
 */
const SYNCED_TYPES = Object.freeze([
  TYPES.OPERATE_SET, TYPES.POWER_ON, TYPES.POWER_OFF, TYPES.POWERLEVEL_SET, TYPES.POWERLEVEL_NEXT,
]);
const SUCCESS_PHASES = Object.freeze([OUTCOME.CONFIRMED, OUTCOME.ACCEPTED]);

/**
 * Combined outcome of a synchronized command: CONFIRMED when every amplifier confirmed (ACCEPTED when
 * only accepted), else the first other phase with the reasons labelled by amplifier id.
 */
function combineOutcomes(results, ids) {
  if (results.length === 1) return results[0];
  const bad = results.findIndex((res) => !SUCCESS_PHASES.includes(res.phase));
  if (bad >= 0) {
    const reason = results
      .map((res, i) => (res.reason ? `${ids[i]}: ${res.reason}` : null))
      .filter(Boolean)
      .join('; ');
    return result(results[bad].phase, reason ? { reason } : {});
  }
  return result(results.some((res) => res.phase === OUTCOME.CONFIRMED) ? OUTCOME.CONFIRMED : OUTCOME.ACCEPTED);
}

/**
 * Combiner mode (user decisions 2026-12-19): a runtime switch for several amplifiers that feed one
 * antenna through a combiner (saved in config.json by the app, see ConfigStore). While it is on:
 *  - `operate.set` on one amplifier switches every amplifier that supports it;
 *  - `power.on` / `power.off` switches every amplifier that supports it (ON wakes all of them);
 *  - `powerlevel.set` sets the same level on every amplifier that supports it;
 *  - `powerlevel.next` steps the addressed amplifier, then sets the other amplifiers to the level it
 *    ended up at (the clicked/stepped level wins).
 * Everything else (band, antenna, input, tune, keys) is left alone: each amplifier keeps its own.
 * Amplifiers that cannot take the command (e.g. an RF-KIT without power levels or power switch, an SPE
 * without remote-on line for power.on) are skipped, not treated as failures. With fewer than two
 * amplifiers or with the switch off, every command goes to the addressed target only.
 */
class CombinerSync {
  /**
   * @param {{router: object, amplifierIds: string[], log?: Function, onChange?: Function}} options
   */
  constructor({
    router, amplifierIds, log = () => {}, onChange = null,
  } = {}) {
    if (!router) throw new Error('router is required');
    this.router = router;
    this.amplifierIds = [...amplifierIds];
    this.log = log;
    this.onChange = onChange;
    this.enabled = false;
  }

  /** { enabled } for the API / UI. */
  get status() {
    return { enabled: this.enabled };
  }

  /** On or off; needs at least two amplifiers to be on. Returns the new status. */
  setEnabled(enabled) {
    const next = Boolean(enabled) && this.amplifierIds.length > 1;
    if (next === this.enabled) return this.status;
    this.enabled = next;
    if (this.onChange) {
      try {
        this.onChange(this.status);
      } catch (e) {
        this.log(`combiner: onChange failed: ${e.message}`);
      }
    }
    return this.status;
  }

  /** Amplifier id a command is addressed to (explicit id, or the router's default amplifier). */
  targetId(amplifierId) {
    return amplifierId || this.router.targetFor('combiner');
  }

  /** Amplifier ids among the participants that can take this command. */
  supporting(command) {
    return this.amplifierIds.filter((id) => {
      const service = this.router.amplifiers.get(id);
      return Boolean(service) && supports(service.capabilities, command);
    });
  }

  /**
   * Runs a raw command from any source (UI, HTTP API, PGXL endpoint, auto operate): synced across
   * the amplifiers while combiner mode is on, a plain per-target command otherwise.
   * @param {string|null} amplifierId  target amplifier id, null = default amplifier
   * @param {object} raw  command object as received from a client
   * @param {{onAccepted?: Function}} [options]
   * @returns {Promise<{phase: string, reason?: string}>}
   */
  async execute(amplifierId, raw, { onAccepted = null } = {}) {
    const targetId = this.targetId(amplifierId);
    if (!targetId) return this.router.send('combiner', raw, { onAccepted }); // 'no amplifier configured'
    const service = this.router.amplifiers.get(targetId);
    const parsed = parseCommand(raw);
    if (!service || !parsed.ok || !this.enabled || !SYNCED_TYPES.includes(parsed.command.type)) {
      return this.router.sendTo(targetId, raw, { onAccepted });
    }
    const command = parsed.command;
    const members = this.supporting(command);
    if (!members.includes(targetId)) {
      // the addressed amplifier cannot take this command: its own honest refusal, nothing to sync
      return this.router.sendTo(targetId, raw, { onAccepted });
    }
    if (command.type === TYPES.POWERLEVEL_NEXT) return this.stepPowerLevel(targetId, command, members, onAccepted);
    const results = await Promise.all(members.map((id) => this.router.amplifiers
      .get(id).execute(command, { onAccepted: id === targetId ? onAccepted : null })));
    return combineOutcomes(results, members);
  }

  /** powerlevel.next on the target, then absolute powerlevel.set of the resulting level on the others. */
  async stepPowerLevel(targetId, command, members, onAccepted) {
    const target = this.router.amplifiers.get(targetId);
    const before = (target.snapshot().state || {}).powerLevel || null;
    const step = await target.execute(command, { onAccepted });
    if (!SUCCESS_PHASES.includes(step.phase)) return step;
    const next = this.levelAfterStep(target, before);
    if (!next) {
      this.log(`combiner: power level of ${targetId} is unknown after powerlevel.next - other amplifiers not changed`);
      return step;
    }
    const others = members.filter((id) => id !== targetId && this.currentLevel(id) !== next);
    if (others.length === 0) return step;
    const results = await Promise.all(others.map((id) => this.router.amplifiers
      .get(id).execute({ type: TYPES.POWERLEVEL_SET, level: next })));
    return combineOutcomes([step, ...results], [targetId, ...others]);
  }

  /** Power level reported by the amplifier after the step; falls back to the next level in its list. */
  levelAfterStep(service, before) {
    const levels = (service.capabilities && service.capabilities.powerLevels) || [];
    const snap = service.snapshot();
    const now = snap && snap.state ? snap.state.powerLevel : null;
    if (now && levels.includes(now) && now !== before) return now;
    if (before && levels.includes(before)) return levels[(levels.indexOf(before) + 1) % levels.length];
    return null;
  }

  currentLevel(id) {
    const snap = this.router.amplifiers.get(id).snapshot();
    return snap && snap.state ? snap.state.powerLevel : null;
  }
}

module.exports = { CombinerSync, combineOutcomes, SYNCED_TYPES };
