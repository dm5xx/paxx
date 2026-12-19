// Panel abstraction for the amplifier UI (browser module, served as /panel.js).
//
// The layout follows photos of real front panels - the SPE Expert 2K-FA front photo (left: INPUT, ANT,
// L-/L+, BAND-/BAND+, C-/C+, TUNE; centre: LCD with IN/BAND/ANT/CAT/OUT/SWR/TEMP; right: DISPLAY, arrows,
// ON, POWER, CAT, SET, OFF, OPERATE and the ON/OP/TX LEDs) plus the control sets of other amplifiers
// (ACOM, Elecraft KPA, OM Power, RF-KIT RF2K-S, PowerGenius XL: operate/standby, band, antenna, power
// level, meters, tune) - an abstraction, not a pixel copy.
//
// A panel spec describes the display cells, key clusters and LEDs of one amplifier family. Every key is
// either bound to a generic Paxx command (core/model/commands.js) or shown disabled with the reason.
// All keys of the SPE protocol are bound (2026-12-19): manual tuner L/C (tuner.step), DISPLAY / CAT /
// LEFT / RIGHT / SET (key.press); only ON stays disabled while no remote-on line is configured.

export const PHASE_TEXT = Object.freeze({
  sending: 'sending',
  accepted: 'accepted',
  confirmed: 'confirmed',
  unknown: 'unknown outcome',
  failed: 'failed',
  'not-supported': 'not supported',
});

/** Neutral warning ids (core/model/conditions.js) in the amplifier's own words (guide p. 10). */
export const WARNING_TEXT = Object.freeze({
  'amplifier-alarm': 'Amplifier alarm',
  'no-antenna': 'No selected antenna',
  'swr-antenna': 'SWR at the antenna',
  'no-valid-band': 'No valid band',
  'power-limit': 'Power limit exceeded',
  overheating: 'Overheating',
  'atu-not-available': 'ATU not available',
  'tuning-no-power': 'Tuning with no power',
  'atu-bypassed': 'ATU bypassed',
  'power-held-by-remote': 'Power switch held by remote',
  'combiner-overheating': 'Combiner overheating',
  'combiner-fault': 'Combiner fault',
});

export const ALARM_TEXT = Object.freeze({
  'swr-limit': 'SWR exceeding limits',
  'amplifier-protection': 'Amplifier protection',
  'input-overdrive': 'Input overdriving',
  overheating: 'Excess overheating',
  'combiner-fault': 'Combiner fault',
});

const num = (value, suffix = '') => (value == null ? '-' : `${value}${suffix}`);
/** True when the amplifier's capabilities list this panel / menu key (key.press). */
const hasKey = (caps, key) => Array.isArray(caps.panelKeys) && caps.panelKeys.includes(key);

/** Activity text of the panel / menu keys (key.press). */
const KEY_PRESS_TEXT = Object.freeze({
  display: 'Display',
  cat: 'CAT setting',
  left: 'Menu left',
  right: 'Menu right',
  set: 'Menu SET',
});

/** One-line text of a generic command, for the activity list. */
export function commandText(command) {
  switch (command.type) {
    case 'operate.set':
      return command.operate ? 'Operate' : 'Standby';
    case 'band.step':
      return command.direction === 'up' ? 'Band up' : 'Band down';
    case 'antenna.next':
      return 'Antenna next';
    case 'input.next':
      return 'Input next';
    case 'powerlevel.next':
      return 'Power level next';
    case 'tune.start':
      return 'Tune';
    case 'tuner.step':
      return `Tune ${String(command.part).toUpperCase()} ${command.direction === 'up' ? 'up' : 'down'}`;
    case 'key.press':
      return KEY_PRESS_TEXT[command.key] || `${command.key} key`;
    case 'power.off':
      return 'Switch off';
    case 'power.on':
      return 'Switch on';
    default:
      return command.type;
  }
}

/** Mode line of the LCD. */
export function modeText(state) {
  if (!state) return 'Unknown';
  if (state.transmitting) return 'Transmit';
  if (state.mode === 'operate') return 'Operate';
  if (state.mode === 'standby') return 'Standby';
  if (state.mode === 'off') return 'Off';
  return 'Unknown';
}

function spePanel(model) {
  return {
    id: `spe-${model}`,
    brand: 'SPE',
    model: `EXPERT ${model}`,
    subtitle: 'Solid State / Fully Automatic',
    cells: [
      { label: 'IN', value: (s) => num(s.input) },
      { label: 'BAND', value: (s) => (s.bandMetres ? `${s.bandMetres} m` : '-') },
      { label: 'ANT', value: (s) => num(s.antenna) },
      { label: 'CAT', value: () => '-' },
      { label: 'OUT', value: (s) => num(s.outputWatts, ' W') },
      { label: 'SWR', value: (s) => (s.swrAntenna == null ? '-' : s.swrAntenna.toFixed(2)) },
      { label: 'TEMP', value: (s) => (s.temperatures && s.temperatures.upperC != null ? `${s.temperatures.upperC}\u00b0C` : '-') },
    ],
    clusters: [
      {
        title: 'Fully automatic',
        tone: 'blue',
        keys: [
          { id: 'input', label: 'INPUT', hint: 'Next input port', command: { type: 'input.next' }, needs: (c) => c.inputs > 1 },
          { id: 'ant', label: 'ANT', hint: 'Next antenna port', command: { type: 'antenna.next' }, needs: (c) => c.antennas > 1 },
          { id: 'l-down', label: 'L \u25c4', hint: 'Manual tuner: L down', command: { type: 'tuner.step', part: 'l', direction: 'down' }, needs: (c) => Boolean(c.manualTune) },
          { id: 'l-up', label: 'L \u25ba', hint: 'Manual tuner: L up', command: { type: 'tuner.step', part: 'l', direction: 'up' }, needs: (c) => Boolean(c.manualTune) },
          { id: 'band-down', label: '\u25c4 BAND', hint: 'Lower band', command: { type: 'band.step', direction: 'down' }, needs: (c) => c.bands.length > 0 },
          { id: 'band-up', label: 'BAND \u25ba', hint: 'Higher band', command: { type: 'band.step', direction: 'up' }, needs: (c) => c.bands.length > 0 },
          { id: 'c-down', label: 'C \u25c4', hint: 'Manual tuner: C down', command: { type: 'tuner.step', part: 'c', direction: 'down' }, needs: (c) => Boolean(c.manualTune) },
          { id: 'c-up', label: 'C \u25ba', hint: 'Manual tuner: C up', command: { type: 'tuner.step', part: 'c', direction: 'up' }, needs: (c) => Boolean(c.manualTune) },
          { id: 'tune', label: 'TUNE', hint: 'Start tuning (needs standby; click twice)', command: { type: 'tune.start' }, needs: (c) => c.tune, confirm: true, row: 'bottom' },
        ],
      },
      {
        title: 'Linear amplifier',
        tone: 'amber',
        keys: [
          { id: 'display', label: 'DISPLAY', hint: 'Display key', command: { type: 'key.press', key: 'display' }, needs: (c) => hasKey(c, 'display') },
          { id: 'left', label: '\u25c4', hint: 'Menu left', command: { type: 'key.press', key: 'left' }, needs: (c) => hasKey(c, 'left') },
          { id: 'right', label: '\u25ba', hint: 'Menu right', command: { type: 'key.press', key: 'right' }, needs: (c) => hasKey(c, 'right') },
          { id: 'on', label: 'ON', hint: 'Switch on (remote-on pulse)', command: { type: 'power.on' }, needs: (c) => c.powerOn },
          { id: 'power', label: 'POWER', hint: 'Next power level', command: { type: 'powerlevel.next' }, needs: (c) => c.powerLevels.length > 1 },
          { id: 'cat', label: 'CAT', hint: 'CAT key (shows the CAT setting on the display)', command: { type: 'key.press', key: 'cat' }, needs: (c) => hasKey(c, 'cat') },
          { id: 'set', label: 'SET', hint: 'Menu SET', command: { type: 'key.press', key: 'set' }, needs: (c) => hasKey(c, 'set') },
          { id: 'off', label: 'OFF', hint: 'Switch the amplifier off', command: { type: 'power.off' }, needs: (c) => c.powerOff },
          {
            id: 'operate',
            label: 'OPERATE',
            hint: 'Toggle standby / operate',
            command: (state) => ({ type: 'operate.set', operate: state.mode !== 'operate' }),
            needs: (c) => c.operate,
            active: (state) => state.mode === 'operate',
            wide: true,
            row: 'bottom',
          },
        ],
        leds: [
          { id: 'on', label: 'ON', on: (snap) => snap.link === 'connected' },
          { id: 'op', label: 'OP', on: (snap) => Boolean(snap.state && snap.state.mode === 'operate') },
          { id: 'tx', label: 'TX', on: (snap) => Boolean(snap.state && snap.state.transmitting) },
        ],
      },
    ],
  };
}

/** Fallback for amplifiers without their own panel spec (e.g. OM Power, ACOM, Elecraft KPA, PGXL). */
const genericPanel = {
  id: 'generic',
  brand: 'PA',
  model: 'Amplifier',
  subtitle: 'Operate / Standby / Metering',
  cells: [
    { label: 'BAND', value: (s) => (s.bandMetres ? `${s.bandMetres} m` : '-') },
    { label: 'ANT', value: (s) => num(s.antenna) },
    { label: 'IN', value: (s) => num(s.input) },
    { label: 'OUT', value: (s) => num(s.outputWatts, ' W') },
    { label: 'SWR', value: (s) => (s.swrAntenna == null ? '-' : s.swrAntenna.toFixed(2)) },
    { label: 'TEMP', value: (s) => (s.temperatures && s.temperatures.upperC != null ? `${s.temperatures.upperC}\u00b0C` : '-') },
  ],
  clusters: [
    {
      title: 'Controls',
      tone: 'blue',
      keys: [
        { id: 'band-down', label: '\u25c4 BAND', hint: 'Lower band', command: { type: 'band.step', direction: 'down' }, needs: (c) => c.bands.length > 0 },
        { id: 'band-up', label: 'BAND \u25ba', hint: 'Higher band', command: { type: 'band.step', direction: 'up' }, needs: (c) => c.bands.length > 0 },
        { id: 'ant', label: 'ANT', hint: 'Next antenna port', command: { type: 'antenna.next' }, needs: (c) => c.antennas > 1 },
        { id: 'input', label: 'INPUT', hint: 'Next input port', command: { type: 'input.next' }, needs: (c) => c.inputs > 1 },
        { id: 'power', label: 'POWER', hint: 'Next power level', command: { type: 'powerlevel.next' }, needs: (c) => c.powerLevels.length > 1 },
        { id: 'tune', label: 'TUNE', hint: 'Start tuning (click twice)', command: { type: 'tune.start' }, needs: (c) => c.tune, confirm: true },
        { id: 'on', label: 'ON', hint: 'Switch on', command: { type: 'power.on' }, needs: (c) => c.powerOn },
        { id: 'off', label: 'OFF', hint: 'Switch off', command: { type: 'power.off' }, needs: (c) => c.powerOff },
      ],
      leds: [
        { id: 'on', label: 'ON', on: (snap) => snap.link === 'connected' },
        { id: 'op', label: 'OP', on: (snap) => Boolean(snap.state && snap.state.mode === 'operate') },
        { id: 'tx', label: 'TX', on: (snap) => Boolean(snap.state && snap.state.transmitting) },
      ],
    },
  ],
};

export const PANEL_SPECS = Object.freeze({
  '2K-FA': spePanel('2K-FA'),
  '1.3K-FA': spePanel('1.3K-FA'),
  generic: genericPanel,
});

/** Panel spec for a model reported by the amplifier (fallback: generic). */
export function panelFor(model) {
  return PANEL_SPECS[model] || PANEL_SPECS.generic;
}

