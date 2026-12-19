// Paxx UI logic (browser module, served as /app.js).
// Speaks to /api/v1/state, /api/v1/events (SSE) and /api/v1/commands; renders the panel spec of the
// amplifier reported in the state (public/panel.js).
import {
  panelFor, modeText, commandText, WARNING_TEXT, ALARM_TEXT, PHASE_TEXT,
} from './panel.js';

const byId = (id) => document.getElementById(id);

let snapshot = null; // last state payload { amplifierId, link, updatedAt, capabilities, state }
let spec = null; // panel spec of the current amplifier
let specId = null;
let modeEl = null;
let pendingConfirm = null; // { keyId, timer } for keys that need a second click (TUNE)
let activitySeq = 0;
const keyEls = new Map(); // key id -> { button, key }
const cellEls = new Map(); // cell label -> value element
const ledEls = new Map(); // led id -> { item, led }
const meterEls = new Map(); // meter id -> value element
const activity = []; // newest first: { id, time, text, phase, reason }

/** Tiles of the generic meters card: the same for every amplifier, values show '-' when unknown. */
const METERS = [
  { id: 'fwd', title: 'Forward power', tone: 'blue', value: (s) => fmt(s.outputWatts, ' W') },
  { id: 'swr', title: 'SWR antenna', tone: 'blue', value: (s) => (s.swrAntenna == null ? '-' : s.swrAntenna.toFixed(2)) },
  { id: 'swr-atu', title: 'SWR ATU', tone: 'blue', value: (s) => (s.swrAtu == null ? '-' : s.swrAtu.toFixed(2)) },
  { id: 'temp', title: 'PA temperature', tone: 'amber', value: (s) => fmt(s.temperatures && s.temperatures.upperC, '\u00b0C') },
  { id: 'temp-lower', title: 'PA temperature lower', tone: 'amber', value: (s) => fmt(s.temperatures && s.temperatures.lowerC, '\u00b0C') },
  { id: 'temp-comb', title: 'Combiner temperature', tone: 'amber', value: (s) => fmt(s.temperatures && s.temperatures.combinerC, '\u00b0C') },
  { id: 'volts', title: 'Supply voltage', tone: 'amber', value: (s) => fmt(s.supplyVolts, ' V') },
  { id: 'amps', title: 'Supply current', tone: 'amber', value: (s) => fmt(s.supplyAmps, ' A') },
  { id: 'level', title: 'Power level', tone: 'amber', value: (s) => s.powerLevel || '-' },
];

function fmt(value, suffix = '') {
  return value == null ? '-' : `${value}${suffix}`;
}

/** Small DOM helper. Text always goes through textContent, never through innerHTML with data. */
function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

function setLive(on) {
  const pill = byId('live');
  pill.textContent = on ? 'live' : 'offline';
  pill.classList.toggle('is-live', on);
}

function connect() {
  fetch('/api/v1/state')
    .then((res) => res.json())
    .then((payload) => applySnapshot(payload))
    .catch(() => {});
  const source = new EventSource('/api/v1/events');
  source.addEventListener('open', () => setLive(true));
  source.addEventListener('error', () => setLive(false));
  source.addEventListener('state', (event) => applySnapshot(JSON.parse(event.data)));
}

function applySnapshot(payload) {
  snapshot = payload;
  const model = payload.state && payload.state.model;
  const next = panelFor(model);
  byId('device-name').textContent = `${next.brand} ${next.model}`;
  byId('device-sub').textContent = payload.link === 'connected'
    ? `connected \u00b7 ${payload.amplifierId || 'amplifier'}`
    : 'offline';
  if (next.id !== specId) {
    spec = next;
    specId = next.id;
    buildPanel();
  }
  updatePanel();
  updateMeters();
  updateConditions();
}

// --- front panel ---------------------------------------------------------------------------------

function buildPanel() {
  const body = byId('panel-body');
  body.textContent = '';
  keyEls.clear();
  cellEls.clear();
  ledEls.clear();
  modeEl = null;
  pendingConfirm = null;
  byId('hint').textContent = '';
  const stage = el('div', 'panel');
  stage.append(renderCluster(spec.clusters[0]));
  stage.append(renderLcd());
  if (spec.clusters[1]) stage.append(renderCluster(spec.clusters[1]));
  else stage.classList.add('single');
  body.append(stage);
  byId('panel-model').textContent = `${spec.brand} ${spec.model}`;
}

function renderCluster(cluster) {
  const box = el('div', `cluster tone-${cluster.tone || 'blue'}`);
  box.append(el('div', 'cluster-title', cluster.title));
  const keys = el('div', 'keys');
  for (const key of cluster.keys) {
    const button = el('button', 'key');
    button.type = 'button';
    button.dataset.key = key.id;
    if (key.wide) button.classList.add('wide');
    button.append(el('span', 'key-label', key.label));
    button.addEventListener('click', () => onKey(key));
    keys.append(button);
    keyEls.set(key.id, { button, key });
  }
  box.append(keys);
  if (cluster.leds) {
    const leds = el('div', 'leds');
    for (const led of cluster.leds) {
      const item = el('span', 'led');
      item.dataset.led = led.id;
      item.append(el('span', 'led-dot'), el('span', 'led-label', led.label));
      leds.append(item);
      ledEls.set(led.id, { item, led });
    }
    box.append(leds);
  }
  return box;
}

function renderLcd() {
  const lcd = el('div', 'lcd');
  lcd.setAttribute('role', 'status');
  lcd.setAttribute('aria-live', 'polite');
  const top = el('div', 'lcd-top');
  top.append(el('div', 'lcd-brand', spec.brand));
  const model = el('div', 'lcd-model');
  model.append(el('div', 'lcd-model-name', spec.model), el('div', 'lcd-model-sub', spec.subtitle));
  top.append(model);
  lcd.append(top);
  const mode = el('div', 'lcd-mode');
  modeEl = el('span', 'lcd-mode-text', '...');
  mode.append(el('span', 'lcd-rule'), modeEl, el('span', 'lcd-rule'));
  lcd.append(mode);
  const cells = el('div', 'lcd-cells');
  for (const cell of spec.cells) {
    const box = el('div', 'lcd-cell');
    box.dataset.cell = cell.label;
    box.append(el('div', 'lcd-cell-label', cell.label));
    const value = el('div', 'lcd-cell-value', '-');
    box.append(value);
    cells.append(box);
    cellEls.set(cell.label, value);
  }
  lcd.append(cells);
  return lcd;
}

function updatePanel() {
  if (!spec || !snapshot) return;
  const state = snapshot.state;
  const caps = snapshot.capabilities;
  const online = snapshot.link === 'connected';
  if (modeEl) modeEl.textContent = modeText(state);
  for (const cell of spec.cells) {
    const node = cellEls.get(cell.label);
    if (node) node.textContent = state ? cell.value(state) : '-';
  }
  for (const { button, key } of keyEls.values()) {
    const available = Boolean(caps) && !key.disabled && (key.needs ? key.needs(caps) : true);
    button.disabled = !available || !online;
    let hint = key.hint;
    if (key.disabled) hint = key.hint;
    else if (!available) hint = `${key.hint} (not supported by this amplifier)`;
    else if (!online) hint = `${key.hint} (amplifier offline)`;
    button.title = hint;
    button.classList.toggle('is-active', Boolean(key.active && state && key.active(state)));
  }
  for (const { item, led } of ledEls.values()) {
    item.classList.toggle('is-on', Boolean(led.on(snapshot)));
  }
}

// --- meters, conditions, activity -----------------------------------------------------------------

function buildMeters() {
  const box = byId('meter-tiles');
  for (const meter of METERS) {
    const tile = el('div', `tile tone-${meter.tone}`);
    tile.dataset.meter = meter.id;
    tile.append(el('div', 'tile-title', meter.title));
    const value = el('div', 'tile-value', '-');
    tile.append(value);
    box.append(tile);
    meterEls.set(meter.id, value);
  }
}

function updateMeters() {
  const state = snapshot && snapshot.state;
  for (const meter of METERS) {
    const node = meterEls.get(meter.id);
    if (node) node.textContent = state ? meter.value(state) : '-';
  }
}

function updateConditions() {
  const box = byId('conditions');
  box.textContent = '';
  const state = snapshot && snapshot.state;
  const warnings = (state && state.warnings) || [];
  const alarms = (state && state.alarms) || [];
  if (!warnings.length && !alarms.length) box.append(el('div', 'muted', 'No warnings, no alarms.'));
  for (const id of alarms) box.append(el('span', 'chip chip-alarm', `Alarm: ${ALARM_TEXT[id] || id}`));
  for (const id of warnings) box.append(el('span', 'chip chip-warn', `Warning: ${WARNING_TEXT[id] || id}`));
  byId('conditions-meta').textContent = snapshot
    ? `${snapshot.link === 'connected' ? 'connected' : 'offline'} \u00b7 updated ${snapshot.updatedAt ? new Date(snapshot.updatedAt).toLocaleTimeString() : '-'}`
    : 'no state';
}

function addActivityEntry(text) {
  const entry = { id: ++activitySeq, time: new Date().toLocaleTimeString(), text, phase: 'sending', reason: '' };
  activity.unshift(entry);
  if (activity.length > 8) activity.pop();
  renderActivity();
  return entry;
}

function renderActivity() {
  const list = byId('activity');
  list.textContent = '';
  for (const entry of activity) {
    const row = el('li', 'activity-row');
    row.append(el('span', 'activity-time', entry.time), el('span', 'activity-text', entry.text));
    const chip = el('span', `chip phase-${entry.phase}`, PHASE_TEXT[entry.phase] || entry.phase);
    if (entry.reason) chip.title = entry.reason;
    row.append(chip);
    if (entry.reason) row.append(el('span', 'activity-reason', entry.reason));
    list.append(row);
  }
}

// --- commands -------------------------------------------------------------------------------------

async function send(command) {
  const entry = addActivityEntry(commandText(command));
  try {
    const res = await fetch('/api/v1/commands', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(command),
    });
    const body = await res.json();
    entry.phase = body.phase || (res.ok ? 'unknown' : 'failed');
    entry.reason = body.reason || body.error || '';
  } catch (e) {
    entry.phase = 'failed';
    entry.reason = String(e && e.message ? e.message : e);
  }
  renderActivity();
}

function setHint(text) {
  byId('hint').textContent = text;
}

function armKey(id, on) {
  const entry = keyEls.get(id);
  if (entry) entry.button.classList.toggle('is-armed', on);
}

function onKey(key) {
  if (!snapshot || snapshot.link !== 'connected') return;
  const caps = snapshot.capabilities;
  if (key.disabled || !caps || (key.needs && !key.needs(caps))) return;
  if (key.confirm) {
    if (pendingConfirm && pendingConfirm.keyId === key.id) {
      clearTimeout(pendingConfirm.timer);
      pendingConfirm = null;
      armKey(key.id, false);
      setHint('');
      runKey(key);
    } else {
      if (pendingConfirm) {
        clearTimeout(pendingConfirm.timer);
        armKey(pendingConfirm.keyId, false);
      }
      pendingConfirm = {
        keyId: key.id,
        timer: setTimeout(() => {
          pendingConfirm = null;
          armKey(key.id, false);
          setHint('');
        }, 3000),
      };
      armKey(key.id, true);
      setHint(`${key.label}: click again within 3 seconds to confirm.`);
    }
    return;
  }
  runKey(key);
}

function runKey(key) {
  const command = typeof key.command === 'function' ? key.command(snapshot.state || {}) : key.command;
  send(command);
}

// --- start ----------------------------------------------------------------------------------------

buildMeters();
renderActivity();
connect();


