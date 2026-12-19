// Paxx UI logic (browser module, served as /app.js).
// Speaks to /api/v1/state, /api/v1/events (SSE) and /api/v1/commands. One view box per amplifier found
// (its front panel from public/panel.js plus its meters), the global switches (Auto operate, Combiner
// mode), conditions and activity per amplifier, and the Settings tab (config.json).
import {
  panelFor, modeText, commandText, WARNING_TEXT, ALARM_TEXT, PHASE_TEXT,
} from './panel.js';

const byId = (id) => document.getElementById(id);

let snapshot = null; // last state payload { amplifiers: [...], autoOperate, combiner, ... }
const boxes = new Map(); // amplifier id -> view box context (DOM + per-amplifier state)
let pendingConfirm = null; // { ampId, keyId, timer } for keys that need a second click (TUNE, RESET)
let activitySeq = 0;
const activity = []; // newest first: { id, serverId, time, text, phase, reason }

/** Tiles of an amplifier box: the same for every family, values show '-' when unknown. */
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

/** Power levels the level tile offers as direct buttons (capabilities.powerLevels filters them). */
const POWER_LEVEL_CHOICES = Object.freeze(['LOW', 'MID', 'HIGH']);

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
  source.addEventListener('command', (event) => applyCommandEvent(JSON.parse(event.data)));
}

/** Late outcome of a command that was answered early with `accepted` (see the HTTP API). */
function applyCommandEvent(data) {
  const entry = activity.find((e) => e.serverId === data.id);
  if (!entry) return;
  entry.phase = data.phase;
  entry.reason = data.reason || '';
  renderActivity();
}

/** One amplifier of the last snapshot (by id), or null. */
function ampById(id) {
  if (!snapshot || !Array.isArray(snapshot.amplifiers) || !id) return null;
  return snapshot.amplifiers.find((a) => a.id === id) || null;
}

/** Applies a state payload: one view box per amplifier, global switches, conditions. */
function applySnapshot(payload) {
  snapshot = payload || { amplifiers: [] };
  const amps = Array.isArray(snapshot.amplifiers) ? snapshot.amplifiers : [];
  const container = byId('amp-boxes');
  const seen = new Set();
  for (const amp of amps) {
    seen.add(amp.id);
    let box = boxes.get(amp.id);
    if (!box) {
      box = createBox(amp);
      boxes.set(amp.id, box);
      container.append(box.root);
    }
    // keep the DOM order of the payload (config order)
    if (box.root.previousElementSibling !== (container.children[container.children.length - 1] || null)
      && container.lastElementChild !== box.root) {
      container.append(box.root);
    }
    box.snapshot = amp;
    updateBox(box);
  }
  for (const [id, box] of [...boxes]) {
    if (!seen.has(id)) {
      box.root.remove();
      boxes.delete(id);
      if (pendingConfirm && pendingConfirm.ampId === id) clearPendingConfirm();
    }
  }
  updateHeader();
  updateAutoOperate();
  updateCombiner();
  updateConditions();
}

/** Top bar: the one amplifier by its model, several as a count; sub line names what is connected. */
function updateHeader() {
  const amps = (snapshot && snapshot.amplifiers) || [];
  const nameEl = byId('device-name');
  const subEl = byId('device-sub');
  if (amps.length === 1) {
    const box = boxes.get(amps[0].id);
    nameEl.textContent = box ? `${box.spec.brand} ${box.spec.model}` : (amps[0].name || 'Amplifier');
    subEl.textContent = amps[0].link === 'connected' ? `connected \u00b7 ${amps[0].name}` : 'offline';
    return;
  }
  if (amps.length > 1) {
    const connected = amps.filter((a) => a.link === 'connected').length;
    nameEl.textContent = `${amps.length} amplifiers`;
    subEl.textContent = `${connected} of ${amps.length} connected`;
    return;
  }
  nameEl.textContent = 'Amplifier';
  subEl.textContent = snapshot && snapshot.link === 'connected' ? 'connected' : 'offline';
}

// --- global settings card (the two switches act on every amplifier) --------------------------------

function updateAutoOperate() {
  const button = byId('btn-auto-operate');
  const status = byId('auto-operate-status');
  if (!button) return;
  const info = (snapshot && snapshot.autoOperate) || { enabled: false, armed: false };
  button.classList.toggle('is-active', Boolean(info.enabled));
  button.classList.toggle('is-armed', Boolean(info.enabled && info.armed));
  button.setAttribute('aria-pressed', info.enabled ? 'true' : 'false');
  if (status) {
    status.textContent = !info.enabled
      ? 'off'
      : info.armed
        ? 'RF seen while not operating - waiting for the power to end'
        : 'on - watches for RF in standby, then switches to operate';
  }
}

async function toggleAutoOperate() {
  const info = (snapshot && snapshot.autoOperate) || { enabled: false };
  try {
    const res = await fetch('/api/v1/auto-operate', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ enabled: !info.enabled }),
    });
    const body = await res.json();
    if (snapshot && body && body.autoOperate) snapshot.autoOperate = body.autoOperate;
  } catch {
    // the next SSE state carries the truth
  }
  updateAutoOperate();
}

function updateCombiner() {
  const button = byId('btn-combiner');
  const status = byId('combiner-status');
  if (!button) return;
  const info = (snapshot && snapshot.combiner) || { enabled: false };
  const amps = (snapshot && snapshot.amplifiers) || [];
  const usable = amps.length > 1;
  button.classList.toggle('is-active', Boolean(info.enabled));
  button.setAttribute('aria-pressed', info.enabled ? 'true' : 'false');
  button.disabled = !usable;
  button.title = usable
    ? 'Combiner mode: operate/standby and power level act on every amplifier; one PGXL endpoint for all'
    : 'Combiner mode needs at least two amplifiers';
  if (status) {
    if (!usable) status.textContent = 'off - needs at least two amplifiers';
    else if (info.enabled) status.textContent = 'on - operate/standby and power level act on all amplifiers; one PGXL endpoint';
    else status.textContent = 'off - each amplifier on its own (own PGXL endpoint)';
  }
}

async function toggleCombiner() {
  const info = (snapshot && snapshot.combiner) || { enabled: false };
  try {
    const res = await fetch('/api/v1/combiner', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ enabled: !info.enabled }),
    });
    const body = await res.json();
    if (snapshot && body && body.combiner) snapshot.combiner = body.combiner;
  } catch {
    // the next SSE state carries the truth
  }
  updateCombiner();
}

// --- conditions (one line per amplifier) ----------------------------------------------------------

function updateConditions() {
  const box = byId('conditions');
  if (!box) return;
  box.textContent = '';
  const amps = (snapshot && snapshot.amplifiers) || [];
  if (amps.length === 0) {
    box.append(el('div', 'muted', 'No amplifier configured.'));
  }
  let latest = null;
  for (const amp of amps) {
    const state = amp.state || {};
    const warnings = state.warnings || [];
    const alarms = state.alarms || [];
    const row = el('div', `cond-row${amp.link === 'connected' ? '' : ' is-offline'}`);
    row.dataset.amp = amp.id;
    // name and port / host, unless the name already says it (the default names contain the port / host)
    const nameText = String(amp.name).toLowerCase();
    const hostText = amp.detail ? String(amp.detail).split(':')[0].toLowerCase() : '';
    const withDetail = amp.detail && !nameText.includes(String(amp.detail).toLowerCase())
      && !(hostText && nameText.includes(hostText))
      ? `${amp.name} (${amp.detail})`
      : amp.name;
    const name = el('span', 'cond-amp', withDetail);
    row.append(name, el('span', 'cond-sep', ' \u00b7 '));
    const chips = el('span', 'chips');
    if (state.faultText) chips.append(el('span', 'chip chip-alarm', state.faultText));
    for (const id of alarms) chips.append(el('span', 'chip chip-alarm', `Alarm: ${ALARM_TEXT[id] || id}`));
    for (const id of warnings) chips.append(el('span', 'chip chip-warn', `Warning: ${WARNING_TEXT[id] || id}`));
    if (!state.faultText && !warnings.length && !alarms.length) {
      chips.append(el('span', 'cond-ok', 'no warnings, no alarms'));
    }
    row.append(chips);
    box.append(row);
    if (amp.updatedAt && (!latest || amp.updatedAt > latest)) latest = amp.updatedAt;
  }
  const meta = byId('conditions-meta');
  if (meta) {
    meta.textContent = snapshot && snapshot.amplifiers
      ? `${amps.length} amplifier${amps.length === 1 ? '' : 's'}${latest ? ` \u00b7 updated ${new Date(latest).toLocaleTimeString()}` : ''}`
      : 'no state';
  }
}

// --- per-amplifier view box: front panel + hint + meters -----------------------------------------

/** Creates the card of one amplifier: head (model, port / host), panel, hint and its own meters. */
function createBox(amp) {
  const root = el('section', 'card amp-box');
  root.dataset.amp = amp.id;
  const head = el('div', 'card-head');
  const titleRow = el('div', 'card-title-row');
  const chevron = el('span', 'chevron');
  chevron.setAttribute('aria-hidden', 'true');
  chevron.textContent = '\u25be';
  const title = el('h2', 'card-title', '');
  titleRow.append(chevron, title);
  const meta = el('span', 'card-meta', '');
  head.append(titleRow, meta);
  const body = el('div', 'card-body');
  const panelBody = el('div');
  const hint = el('div', 'hint');
  hint.setAttribute('role', 'status');
  const tiles = el('div', 'tiles');
  body.append(panelBody, hint, tiles);
  root.append(head, body);
  const box = {
    id: amp.id,
    name: '',
    detail: null,
    root,
    titleEl: title,
    metaEl: meta,
    panelBody,
    hintEl: hint,
    tilesEl: tiles,
    spec: null,
    specId: null,
    modeEl: null,
    keyEls: new Map(), // key id -> { button, key }
    cellEls: new Map(), // cell label -> value element
    ledEls: new Map(), // led id -> { item, led }
    meterEls: new Map(), // meter id -> value element
    levelButtons: [], // { button, level }
    snapshot: amp,
  };
  buildMeters(box);
  return box;
}

function buildMeters(box) {
  box.tilesEl.textContent = '';
  box.meterEls.clear();
  box.levelButtons.length = 0;
  for (const meter of METERS) {
    const tile = el('div', `tile tone-${meter.tone}`);
    tile.dataset.meter = meter.id;
    tile.append(el('div', 'tile-title', meter.title));
    const value = el('div', 'tile-value', '-');
    tile.append(value);
    if (meter.id === 'level') {
      const choices = el('div', 'level-choices');
      tile.append(choices);
      for (const level of POWER_LEVEL_CHOICES) {
        const button = el('button', 'level-btn', level);
        button.type = 'button';
        button.dataset.level = level;
        button.addEventListener('click', () => send({ type: 'powerlevel.set', level }, box.id));
        choices.append(button);
        box.levelButtons.push({ button, level });
      }
    }
    box.tilesEl.append(tile);
    box.meterEls.set(meter.id, value);
  }
}

/** Applies one amplifier payload to its box: head, panel spec, keys, LEDs, meters. */
function updateBox(box) {
  const amp = box.snapshot;
  const spec = panelFor(amp.state && amp.state.model);
  box.name = amp.name;
  box.detail = amp.detail || null;
  if (spec.id !== box.specId) {
    box.spec = spec;
    box.specId = spec.id;
    buildPanel(box);
  } else {
    box.spec = spec;
  }
  box.titleEl.textContent = `${spec.brand} ${spec.model}`;
  box.metaEl.textContent = amp.detail || amp.name;
  box.metaEl.title = amp.name;
  updatePanel(box);
  updateMeters(box);
}

// --- front panel of one box -----------------------------------------------------------------------

function buildPanel(box) {
  box.panelBody.textContent = '';
  box.keyEls.clear();
  box.cellEls.clear();
  box.ledEls.clear();
  box.modeEl = null;
  box.hintEl.textContent = '';
  if (pendingConfirm && pendingConfirm.ampId === box.id) clearPendingConfirm();
  const spec = box.spec;
  const stage = el('div', 'panel');
  stage.append(renderCluster(box, spec.clusters[0]));
  stage.append(renderLcd(box));
  if (spec.clusters[1]) stage.append(renderCluster(box, spec.clusters[1]));
  else stage.classList.add('single');
  box.panelBody.append(stage);
}

function renderCluster(box, cluster) {
  const node = el('div', `cluster tone-${cluster.tone || 'blue'}`);
  node.append(el('div', 'cluster-title', cluster.title));
  const keys = el('div', 'keys');
  for (const key of cluster.keys) {
    const button = el('button', 'key');
    button.type = 'button';
    button.dataset.key = key.id;
    if (key.wide) button.classList.add('wide');
    button.append(el('span', 'key-label', key.label));
    button.addEventListener('click', () => onKey(box, key));
    keys.append(button);
    box.keyEls.set(key.id, { button, key });
  }
  node.append(keys);
  if (cluster.leds) {
    const leds = el('div', 'leds');
    for (const led of cluster.leds) {
      const item = el('span', 'led');
      item.dataset.led = led.id;
      item.append(el('span', 'led-dot'), el('span', 'led-label', led.label));
      leds.append(item);
      box.ledEls.set(led.id, { item, led });
    }
    node.append(leds);
  }
  return node;
}

function renderLcd(box) {
  const spec = box.spec;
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
  box.modeEl = el('span', 'lcd-mode-text', '...');
  mode.append(el('span', 'lcd-rule'), box.modeEl, el('span', 'lcd-rule'));
  lcd.append(mode);
  const cells = el('div', 'lcd-cells');
  if (spec.lcdColumns) cells.style.gridTemplateColumns = spec.lcdColumns;
  for (const cell of spec.cells) {
    const cellBox = el('div', 'lcd-cell');
    cellBox.dataset.cell = cell.label;
    cellBox.append(el('div', 'lcd-cell-label', cell.label));
    const value = el('div', 'lcd-cell-value', '-');
    cellBox.append(value);
    cells.append(cellBox);
    box.cellEls.set(cell.label, value);
  }
  lcd.append(cells);
  return lcd;
}

function updatePanel(box) {
  const amp = box.snapshot;
  if (!box.spec || !amp) return;
  const state = amp.state;
  const caps = amp.capabilities;
  const online = amp.link === 'connected';
  if (box.modeEl) box.modeEl.textContent = modeText(state);
  for (const cell of box.spec.cells) {
    const node = box.cellEls.get(cell.label);
    if (node) node.textContent = state ? cell.value(state) : '-';
  }
  for (const { button, key } of box.keyEls.values()) {
    const available = Boolean(caps) && !key.disabled && (key.needs ? key.needs(caps) : true);
    // a key that also works while the amplifier is off (power.on: the remote-on pulse wakes it)
    const worksOffline = Boolean(key.allowOffline);
    button.disabled = !available || (!online && !worksOffline);
    let hint = key.hint;
    if (key.disabled) hint = key.hint;
    else if (!available) hint = `${key.hint} (not supported by this amplifier)`;
    else if (!online && worksOffline) hint = `${key.hint} (amplifier offline - the pulse wakes it)`;
    else if (!online) hint = `${key.hint} (amplifier offline)`;
    button.title = hint;
    button.classList.toggle('is-active', Boolean(key.active && state && key.active(state)));
  }
  for (const { item, led } of box.ledEls.values()) {
    item.classList.toggle('is-on', Boolean(led.on(amp)));
  }
}

function updateMeters(box) {
  const amp = box.snapshot;
  const state = amp && amp.state;
  for (const meter of METERS) {
    const node = box.meterEls.get(meter.id);
    if (node) node.textContent = state ? meter.value(state) : '-';
  }
  const caps = amp && amp.capabilities;
  const online = Boolean(amp && amp.link === 'connected');
  const supportedLevels = caps && Array.isArray(caps.powerLevels) ? caps.powerLevels : [];
  for (const { button, level } of box.levelButtons) {
    const supported = supportedLevels.includes(level);
    button.disabled = !online || !supported;
    button.title = supported
      ? `Set power level ${level}`
      : `Power level ${level} is not supported by this amplifier`;
    button.classList.toggle('is-active', Boolean(state && state.powerLevel === level));
  }
}

// --- keys of one box ------------------------------------------------------------------------------

function setHint(box, text) {
  box.hintEl.textContent = text;
}

function armKey(box, id, on) {
  const entry = box.keyEls.get(id);
  if (entry) entry.button.classList.toggle('is-armed', on);
}

/** Cancels a pending second click (another key clicked, timer up, amplifier removed). */
function clearPendingConfirm() {
  if (!pendingConfirm) return;
  clearTimeout(pendingConfirm.timer);
  const box = boxes.get(pendingConfirm.ampId);
  if (box) armKey(box, pendingConfirm.keyId, false);
  pendingConfirm = null;
}

function onKey(box, key) {
  const amp = box.snapshot;
  if (!amp || (amp.link !== 'connected' && !key.allowOffline)) return;
  const caps = amp.capabilities;
  if (key.disabled || !caps || (key.needs && !key.needs(caps))) return;
  if (key.confirm) {
    if (pendingConfirm && pendingConfirm.ampId === box.id && pendingConfirm.keyId === key.id) {
      clearPendingConfirm();
      setHint(box, '');
      runKey(box, key);
    } else {
      clearPendingConfirm();
      const mine = { ampId: box.id, keyId: key.id, timer: null };
      mine.timer = setTimeout(() => {
        if (pendingConfirm !== mine) return;
        pendingConfirm = null;
        armKey(box, key.id, false);
        setHint(box, '');
      }, 3000);
      pendingConfirm = mine;
      armKey(box, key.id, true);
      setHint(box, `${key.label}: click again within 3 seconds to confirm.`);
    }
    return;
  }
  runKey(box, key);
}

function runKey(box, key) {
  const state = (box.snapshot && box.snapshot.state) || {};
  const command = typeof key.command === 'function' ? key.command(state) : key.command;
  send(command, box.id);
}

// --- activity and commands ------------------------------------------------------------------------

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

/** Sends a command for one amplifier (its id) or the default amplifier; one activity line each. */
async function send(command, amplifierId = null) {
  const amp = ampById(amplifierId) || ampById(snapshot && snapshot.amplifierId);
  const label = amp ? amp.name : (amplifierId || 'amplifier');
  const entry = addActivityEntry(`${label} \u00b7 ${commandText(command)}`);
  const url = amplifierId
    ? `/api/v1/commands?amplifier=${encodeURIComponent(amplifierId)}`
    : '/api/v1/commands';
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(command),
    });
    const body = await res.json();
    entry.serverId = body.id || '';
    entry.phase = body.phase || (res.ok ? 'unknown' : 'failed');
    entry.reason = body.reason || body.error || '';
  } catch (e) {
    entry.phase = 'failed';
    entry.reason = String(e && e.message ? e.message : e);
  }
  renderActivity();
}

// --- settings view --------------------------------------------------------------------------------

let settingsDraft = null; // working copy of the config while the settings tab is open
let settingsInfo = { editable: false, ports: [], pgxl: [], pgxlError: null };

const AMP_KIND_LABELS = Object.freeze({
  'spe-serial': 'SPE Expert (serial, COM port)',
  'rfkit-rest': 'RF-KIT (REST API, network)',
});

function showView(name) {
  const settingsOpen = name === 'settings';
  byId('view-panel').hidden = settingsOpen;
  byId('view-settings').hidden = !settingsOpen;
  byId('tab-panel').classList.toggle('is-active', !settingsOpen);
  byId('tab-settings').classList.toggle('is-active', settingsOpen);
  if (settingsOpen) loadSettings();
}

async function loadSettings() {
  try {
    const res = await fetch('/api/v1/config');
    settingsInfo = await res.json();
  } catch (e) {
    byId('settings-msg').textContent = `cannot load settings: ${e.message}`;
    return;
  }
  const fallback = { schemaVersion: 2, amplifiers: [], pgxl: { enabled: false, host: '127.0.0.1' } };
  settingsDraft = JSON.parse(JSON.stringify(settingsInfo.config || fallback));
  if (!settingsDraft.pgxl) settingsDraft.pgxl = { enabled: false, host: '127.0.0.1' };
  renderSettings();
}

/** Fields of one amplifier after the type select changed: defaults of the newly chosen kind. */
function convertAmp(amp, kind) {
  const base = { id: amp.id, name: amp.name, pgxlPort: amp.pgxlPort };
  if (kind === 'rfkit-rest') {
    return { ...base, kind, host: amp.host || '', httpPort: amp.httpPort || 8080, modifiedServer: Boolean(amp.modifiedServer) };
  }
  return { ...base, kind: 'spe-serial', path: amp.path || '', model: amp.model || '2K-FA', remoteOn: amp.remoteOn || null };
}

function renderAmpRow(amp, index) {
  const row = el('div', 'amp-row');
  row.dataset.amp = amp.id;
  const name = el('input', 'name');
  name.type = 'text';
  name.value = amp.name;
  name.placeholder = 'Name';
  name.addEventListener('input', () => { amp.name = name.value; });
  row.append(el('span', 'row-label', 'Name'), name);

  const kind = el('select');
  kind.dataset.role = 'kind';
  for (const [value, label] of Object.entries(AMP_KIND_LABELS)) {
    const option = el('option', null, label);
    option.value = value;
    if (value === amp.kind) option.selected = true;
    kind.append(option);
  }
  kind.addEventListener('change', () => {
    settingsDraft.amplifiers[index] = convertAmp(amp, kind.value);
    renderSettings();
  });
  row.append(el('span', 'row-label', 'Type'), kind);

  if (amp.kind === 'rfkit-rest') {
    const host = el('input', 'host');
    host.type = 'text';
    host.size = 14;
    host.value = amp.host || '';
    host.placeholder = '192.168.1.50';
    host.addEventListener('input', () => { amp.host = host.value; });
    row.append(el('span', 'row-label', 'Host'), host);
    const httpPort = el('input', 'http-port');
    httpPort.type = 'number';
    httpPort.min = 1;
    httpPort.max = 65535;
    httpPort.step = 1;
    httpPort.value = amp.httpPort || 8080;
    httpPort.addEventListener('input', () => { amp.httpPort = Number(httpPort.value); });
    row.append(el('span', 'row-label', 'HTTP port'), httpPort);
    const tune = el('input');
    tune.type = 'checkbox';
    tune.checked = Boolean(amp.modifiedServer);
    tune.addEventListener('change', () => { amp.modifiedServer = tune.checked; });
    const tuneLabel = el('label', 'check');
    tuneLabel.append(tune, el('span', null, 'modified REST server (TUNE)'));
    row.append(tuneLabel);
  } else {
    const port = el('select');
    const paths = [...new Set([...(settingsInfo.ports || []).map((p) => p.path), amp.path].filter(Boolean))];
    if (paths.length === 0) paths.push('');
    for (const p of paths) {
      const option = el('option', null, p || '(choose a port)');
      option.value = p;
      if (p === amp.path) option.selected = true;
      port.append(option);
    }
    port.addEventListener('change', () => { amp.path = port.value; });
    row.append(el('span', 'row-label', 'COM port'), port);

    const model = el('select');
    for (const m of ['2K-FA', '1.3K-FA']) {
      const option = el('option', null, m);
      option.value = m;
      if (m === amp.model) option.selected = true;
      model.append(option);
    }
    model.addEventListener('change', () => { amp.model = model.value; });
    row.append(el('span', 'row-label', 'Model'), model);

    // Remote ON: the SPE protocol has no power-ON command; the amplifier is woken by a pulse on a serial
    // control line (DTR or RTS). Line and active level are not measured on a 2K-FA yet - try the other one.
    const remote = el('input', 'remote-on');
    remote.type = 'checkbox';
    remote.checked = Boolean(amp.remoteOn);
    remote.addEventListener('change', () => {
      amp.remoteOn = remote.checked ? { line: 'dtr', activeLevel: true, pulseMs: 500 } : null;
      renderSettings();
    });
    const remoteLabel = el('label', 'check');
    remoteLabel.title = 'Switch on through a control line (DTR/RTS pulse). Line and level are not measured on a '
      + '2K-FA yet: if the pulse does not wake the amplifier, try the other line or level.';
    remoteLabel.append(remote, el('span', null, 'Remote ON'));
    row.append(remoteLabel);
    if (amp.remoteOn) {
      const line = el('select', 'remote-line');
      for (const value of ['dtr', 'rts']) {
        const option = el('option', null, value.toUpperCase());
        option.value = value;
        if (value === (amp.remoteOn.line || 'dtr')) option.selected = true;
        line.append(option);
      }
      line.addEventListener('change', () => { amp.remoteOn.line = line.value; });
      row.append(el('span', 'row-label', 'Line'), line);

      const level = el('select', 'remote-level');
      for (const [value, label] of [['high', 'high'], ['low', 'low']]) {
        const option = el('option', null, label);
        option.value = value;
        if ((value === 'high') === Boolean(amp.remoteOn.activeLevel)) option.selected = true;
        level.append(option);
      }
      level.addEventListener('change', () => { amp.remoteOn.activeLevel = level.value === 'high'; });
      row.append(el('span', 'row-label', 'Active'), level);

      const pulse = el('input', 'remote-pulse');
      pulse.type = 'number';
      pulse.min = 10;
      pulse.max = 10000;
      pulse.step = 10;
      pulse.value = amp.remoteOn.pulseMs;
      pulse.addEventListener('input', () => { amp.remoteOn.pulseMs = Number(pulse.value); });
      row.append(el('span', 'row-label', 'Pulse ms'), pulse);
    }
  }

  const pgxlPort = el('input', 'pgxl-port');
  pgxlPort.type = 'number';
  pgxlPort.min = 0;
  pgxlPort.max = 65535;
  pgxlPort.step = 1;
  pgxlPort.value = amp.pgxlPort == null ? 9008 + index : amp.pgxlPort;
  pgxlPort.addEventListener('input', () => { amp.pgxlPort = Number(pgxlPort.value); });
  row.append(el('span', 'row-label', 'PGXL port'), pgxlPort);

  const remove = el('button', 'btn danger', 'Remove');
  remove.type = 'button';
  remove.addEventListener('click', () => {
    settingsDraft.amplifiers.splice(index, 1);
    renderSettings();
  });
  row.append(remove);
  if (!settingsInfo.editable) {
    for (const control of row.querySelectorAll('input, select, button')) control.disabled = true;
  }
  return row;
}

/** Name of a PGXL endpoint target: an amplifier name, 'combiner' or 'no amplifier'. */
function endpointTargetName(target) {
  if (!target) return 'no amplifier';
  if (target === 'combined') return 'combiner';
  const amp = ((settingsDraft && settingsDraft.amplifiers) || []).find((a) => a.id === target);
  return amp ? amp.name : target;
}

function renderSettings() {
  const editable = settingsInfo.editable;
  byId('settings-meta').textContent = editable ? 'saved in config.json' : 'read-only (test run)';
  let pgxlText = 'disabled';
  const endpoints = settingsInfo.pgxl || [];
  if (endpoints.length) {
    pgxlText = endpoints.map((e) => `${e.host}:${e.port} (${endpointTargetName(e.target)})`).join(', ');
  } else if (settingsInfo.pgxlError) {
    pgxlText = `not running: ${settingsInfo.pgxlError}`;
  }
  byId('pgxl-status').textContent = pgxlText;
  const rows = byId('amp-rows');
  rows.textContent = '';
  settingsDraft.amplifiers.forEach((amp, index) => rows.append(renderAmpRow(amp, index)));
  byId('cfg-pgxl-enabled').checked = Boolean(settingsDraft.pgxl.enabled);
  byId('cfg-pgxl-host').value = settingsDraft.pgxl.host;
  for (const id of ['btn-scan', 'btn-add-amp', 'btn-save', 'cfg-pgxl-enabled', 'cfg-pgxl-host']) {
    byId(id).disabled = !editable;
  }
}

function nextAmpId(prefix = 'spe') {
  const ids = new Set(settingsDraft.amplifiers.map((a) => a.id));
  let n = settingsDraft.amplifiers.length + 1;
  while (ids.has(`${prefix}${n}`)) n += 1;
  return `${prefix}${n}`;
}

async function scanPorts() {
  byId('scan-msg').textContent = 'scanning...';
  try {
    const res = await fetch('/api/v1/scan', { method: 'POST' });
    const found = (await res.json()).found || [];
    let added = 0;
    for (const f of found) {
      if (settingsDraft.amplifiers.some((a) => a.kind === 'spe-serial' && a.path === f.path)) continue;
      const index = settingsDraft.amplifiers.length;
      settingsDraft.amplifiers.push({
        id: nextAmpId('spe'), name: `SPE ${f.model} (${f.path})`, kind: 'spe-serial', path: f.path, model: f.model,
        pgxlPort: 9008 + index,
      });
      added += 1;
    }
    byId('scan-msg').textContent = found.length === 0
      ? 'no amplifier found on the serial ports'
      : `found: ${found.map((f) => `${f.path} (${f.model})`).join(', ')} - ${added} added`;
    renderSettings();
  } catch (e) {
    byId('scan-msg').textContent = `scan failed: ${e.message}`;
  }
}

function addAmp() {
  const used = new Set(settingsDraft.amplifiers.map((a) => a.path));
  const free = (settingsInfo.ports || []).map((p) => p.path).find((p) => !used.has(p)) || '';
  const index = settingsDraft.amplifiers.length;
  settingsDraft.amplifiers.push({
    id: nextAmpId('spe'), name: `SPE 2K-FA ${index + 1}`, kind: 'spe-serial', path: free, model: '2K-FA',
    pgxlPort: 9008 + index,
  });
  renderSettings();
}

async function saveSettings() {
  settingsDraft.pgxl.enabled = byId('cfg-pgxl-enabled').checked;
  settingsDraft.pgxl.host = byId('cfg-pgxl-host').value.trim();
  byId('settings-msg').textContent = 'saving...';
  try {
    const res = await fetch('/api/v1/config', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(settingsDraft),
    });
    const body = await res.json();
    if (!res.ok) {
      byId('settings-msg').textContent = body.issues
        ? `not saved: ${body.issues.join('; ')}`
        : `not saved: ${body.error || res.status}`;
      return;
    }
    byId('settings-msg').textContent = 'saved and applied';
    if (body.state) applySnapshot(body.state);
    await loadSettings();
  } catch (e) {
    byId('settings-msg').textContent = `save failed: ${e.message}`;
  }
}

byId('tab-panel').addEventListener('click', () => showView('panel'));
byId('tab-settings').addEventListener('click', () => showView('settings'));
byId('btn-auto-operate').addEventListener('click', () => toggleAutoOperate());
byId('btn-combiner').addEventListener('click', () => toggleCombiner());
byId('btn-scan').addEventListener('click', () => scanPorts());
byId('btn-add-amp').addEventListener('click', () => addAmp());
byId('btn-save').addEventListener('click', () => saveSettings());

// --- start ----------------------------------------------------------------------------------------

renderActivity();
connect();


