'use strict';

const { OUTCOME } = require('../model/outcomes');
const { MODE } = require('../model/state');
const { DEFAULT_TIMERS } = require('../timers');

const DEFAULT_THRESHOLD_WATTS = 1;
const DEFAULT_HOLD_MS = 2000;

/**
 * Global "auto operate" helper (user request 2026-12-19): while enabled it watches the output power
 * of the default target (the amplifier or the combiner group).
 *
 * - RF seen while the amplifier is NOT in operate (standby / bypass): remember it ("armed").
 * - The power is gone (below the threshold for `holdMs` in a row, so SSB speech pauses do not count):
 *   switch the amplifier / the whole group to operate (`operate.set true`) - never while RF is present.
 * - An amplifier that already operates is left alone.
 *
 * The switch goes through `dispatch` (the app's CombinerSync, so with combiner mode on every amplifier
 * switches); without it, a normal router command from the `auto` source to the default target.
 */
class AutoOperate {
  /**
   * @param {{router: object, source?: string, dispatch?: Function, thresholdWatts?: number, holdMs?: number,
   *          timers?: object, log?: Function, onChange?: Function}} options
   */
  constructor({
    router, source = 'auto', dispatch = null, thresholdWatts = DEFAULT_THRESHOLD_WATTS, holdMs = DEFAULT_HOLD_MS,
    timers = DEFAULT_TIMERS, log = () => {}, onChange = null,
  } = {}) {
    if (!router) throw new Error('router is required');
    this.router = router;
    this.source = source;
    this.dispatch = typeof dispatch === 'function' ? dispatch : (command) => this.router.send(this.source, command);
    this.thresholdWatts = thresholdWatts;
    this.holdMs = holdMs;
    this.timers = timers;
    this.log = log;
    this.onChange = onChange;
    this.enabled = false;
    this.armed = false;
    this.quietTimer = null;
    this.onState = () => this.evaluate();
    this.router.on('state', this.onState);
  }

  /** { enabled, armed } for the API / UI. */
  get status() {
    return { enabled: this.enabled, armed: this.armed };
  }

  /** Turns the helper on or off; switching off forgets an armed trigger. */
  setEnabled(enabled) {
    this.enabled = Boolean(enabled);
    this.reset();
    if (this.enabled) this.evaluate();
    return this.status;
  }

  /** Forgets an armed trigger and cancels a pending quiet timer. */
  reset() {
    this.setArmed(false);
    this.clearQuietTimer();
  }

  setArmed(value) {
    if (this.armed === value) return;
    this.armed = value;
    if (this.onChange) {
      try {
        this.onChange(this.status);
      } catch (e) {
        this.log(`auto operate: onChange failed: ${e.message}`);
      }
    }
  }

  clearQuietTimer() {
    if (!this.quietTimer) return;
    this.timers.clearTimeout(this.quietTimer);
    this.quietTimer = null;
  }

  /** Current state of the default target (the combiner group when combined). */
  currentState() {
    const snap = this.router.snapshot(this.source);
    return snap && snap.state ? snap.state : null;
  }

  /** Runs on every state event: arms on RF in standby, starts the quiet timer when the power is gone. */
  evaluate() {
    if (!this.enabled) return;
    const state = this.currentState();
    if (!state) return;
    const watts = state.outputWatts || 0;
    if (state.mode === MODE.OPERATE) {
      if (this.armed) this.reset();
      return;
    }
    if (watts >= this.thresholdWatts) {
      if (!this.armed) {
        this.log(`auto operate: ${watts} W seen in ${state.mode} - waiting for the power to end`);
        this.setArmed(true);
      }
      this.clearQuietTimer();
      return;
    }
    if (this.armed && !this.quietTimer) {
      this.quietTimer = this.timers.setTimeout(() => {
        this.quietTimer = null;
        this.quietEnded();
      }, this.holdMs);
      if (this.quietTimer && typeof this.quietTimer.unref === 'function') this.quietTimer.unref();
    }
  }

  /** The power stayed away for holdMs: switch to operate (with combiner mode: every amplifier). */
  async quietEnded() {
    if (!this.enabled || !this.armed) return;
    const state = this.currentState();
    if (!state) {
      this.reset();
      return;
    }
    if ((state.outputWatts || 0) >= this.thresholdWatts) return; // RF came back: keep waiting
    if (state.mode === MODE.OPERATE) {
      this.reset();
      return;
    }
    this.reset();
    this.log('auto operate: power is gone - switching to operate');
    try {
      const res = await this.dispatch({ type: 'operate.set', operate: true });
      if (res.phase !== OUTCOME.CONFIRMED && res.phase !== OUTCOME.ACCEPTED) {
        this.log(`auto operate: operate.set answered ${res.phase}${res.reason ? `: ${res.reason}` : ''}`);
      }
    } catch (e) {
      this.log(`auto operate: operate.set failed: ${e.message}`);
    }
  }

  /** Stops listening (reconfigure / shutdown). */
  stop() {
    this.enabled = false;
    this.reset();
    this.router.off('state', this.onState);
  }
}

module.exports = { AutoOperate, DEFAULT_THRESHOLD_WATTS, DEFAULT_HOLD_MS };
