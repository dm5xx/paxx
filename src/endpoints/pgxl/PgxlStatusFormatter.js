'use strict';

/**
 * Turns the generic state of an amplifier (core/model/state.js snapshot) into the key=value status line a
 * PowerGenius XL sends in its reply to `status` (docs/protocol/pgxl-client-expectations.md).
 *
 * Mapped from the generic state:
 *   state       STANDBY | IDLE (operate, not transmitting) | TRANSMIT_A (transmitting)
 *   bandA/B     band in metres (0 when unknown)
 *   fwd/peakfwd forward power in dBm; 30 (meter minimum) when there is no RF, as on a real PGXL
 *   swr         return loss in dB, negative; -60 when there is no RF / no SWR
 *   id/peakid   supply current in A
 *   vdd         supply voltage in V
 *   temp        PA temperature in degrees C (SPE upper heatsink)
 *   hltemp      harmonic load temperature in degrees C: the SPE combiner sensor is the closest reading
 *   unkey       1 when the amplifier reports an alarm (protection), else 0
 * Constants, because the SPE status carries no such value (documented, see the expectations doc):
 *   vac=230 (mains), fanmode=STANDARD, meffa=OFF, antA=0, ants=0 (no antenna switch), peak = current value
 * (no peak memory). `bsrc*`, `flex*`, `cntfreq`, `cat*freq`, `bias*` are left out.
 */
const NO_RF_DBM = 30;
const NO_RF_RETURN_LOSS = -60;
const MAINS_VOLTS = 230;

function round1(value) {
  return Math.round(value * 10) / 10;
}

/** Forward power in dBm from watts; 30 dBm (the PGXL meter minimum) when there is no RF. */
function wattsToDbm(watts) {
  if (!(watts > 0)) return NO_RF_DBM;
  return round1(10 * Math.log10(watts * 1000));
}

/** Return loss in dB (negative) from a VSWR; -60 when there is no RF / no VSWR. */
function swrToReturnLoss(swr) {
  if (!(swr > 1)) return NO_RF_RETURN_LOSS;
  return round1(-20 * Math.log10(swr));
}

/** PGXL state name from the generic state (null = unknown, reported as STANDBY). */
function stateName(state) {
  if (!state) return 'STANDBY';
  if (state.transmitting) return 'TRANSMIT_A';
  if (state.mode === 'operate') return 'IDLE';
  return 'STANDBY';
}

/**
 * @param {{amplifierId: string, link: string, state: object|null}} snapshot  AmplifierService snapshot
 * @returns {string} key=value pairs, space separated
 */
function statusLine(snapshot) {
  const s = (snapshot && snapshot.state) || {};
  const temps = s.temperatures || {};
  const band = s.bandMetres || 0;
  const amps = round1(s.supplyAmps || 0);
  const pairs = [
    ['state', stateName(snapshot && snapshot.state)],
    ['bandA', band],
    ['bandB', band],
    ['fwd', wattsToDbm(s.outputWatts)],
    ['peakfwd', wattsToDbm(s.outputWatts)],
    ['swr', swrToReturnLoss(s.swrAntenna)],
    ['id', amps],
    ['peakid', amps],
    ['vdd', round1(s.supplyVolts || 0)],
    ['vac', MAINS_VOLTS],
    ['temp', Math.round(temps.upperC || 0)],
    ['hltemp', Math.round(temps.combinerC || 0)],
    ['fanmode', 'STANDARD'],
    ['meffa', 'OFF'],
    ['unkey', s.alarms && s.alarms.length ? 1 : 0],
    ['antA', 0],
    ['ants', 0],
  ];
  return pairs.map(([key, value]) => `${key}=${value}`).join(' ');
}

module.exports = {
  statusLine, stateName, wattsToDbm, swrToReturnLoss,
  NO_RF_DBM, NO_RF_RETURN_LOSS, MAINS_VOLTS,
};
