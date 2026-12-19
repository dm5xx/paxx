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
let levelContainer = null; // content box of the Power level tile (one set of buttons, or one row per amplifier)
let levelSig = null; // signature of the rendered level controls (rebuilt when the amplifiers change)
const levelButtons = []; // { button, member, level }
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

function applySnapshot(payload) {
  snapshot = payload;
  const model = payload.state && payload.state.model;
  const next = panelFor(model);
  byId('device-name').textContent = `${next.brand} ${next.model}`;
  const amp = (payload.amplifiers || []).find((a) => a.id === payload.amplifierId);
  byId('device-sub').textContent = payload.link === 'connected'
    ? `connected \u00b7 ${amp ? amp.name : (payload.amplifierId || 'amplifier')}`
    : 'offline';
  if (next.id !== specId) {
    spec = next;
    specId = next.id;
    buildPanel();
  }
  updatePanel();
  updateMembers();
  updateMeters();
  updateConditions();
  updateAutoOperate();
}

// --- auto operate (global switch: RF in standby -> wait for the power to end -> operate) ---------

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

/** One chip per amplifier of a combiner group (state.members): name, link, mode and PA temperature. */
function updateMembers() {
  const box = byId('amp-members');
  if (!box) return;
  const members = (snapshot && snapshot.members) || null;
  box.textContent = '';
  if (!members || members.length === 0) {
    box.hidden = true;
    return;
  }
  box.hidden = false;
  for (const member of members) {
    const chip = el('span', 'member-chip');
    if (member.link !== 'connected') chip.classList.add('is-offline');
    const parts = [member.name || member.id, member.link === 'connected' ? 'connected' : 'offline'];
    if (member.mode) parts.push(modeText({ mode: member.mode }));
    if (member.bandMetres) parts.push(`${member.bandMetres} m`);
    if (member.powerLevel) parts.push(member.powerLevel);
    if (member.outputWatts) parts.push(`${member.outputWatts} W`);
    if (member.tempC != null) parts.push(`${member.tempC}°C`);
    chip.textContent = parts.join(' · ');
    chip.title = member.id;
    box.append(chip);
  }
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
    if (meter.id === 'level') {
      // direct LOW / MID / HIGH buttons next to the POWER key of the panel (absolute, powerlevel.set);
      // with a combiner group one row per amplifier (power level is chosen per amplifier)
      levelContainer = el('div', 'level-choices');
      tile.append(levelContainer);
    }
    box.append(tile);
    meterEls.set(meter.id, value);
  }
}

function levelButton(level, memberId) {
  const button = el('button', 'level-btn', level);
  button.type = 'button';
  button.dataset.level = level;
  if (memberId) {
    button.dataset.member = memberId;
    button.addEventListener('click', () => send({ type: 'powerlevel.set', level }, memberId));
  } else {
    button.addEventListener('click', () => send({ type: 'powerlevel.set', level }));
  }
  levelButtons.push({ button, member: memberId, level });
  return button;
}

/** (Re)builds the level controls: one button row, or one row per amplifier when combined. */
function renderLevelChoices(members) {
  const sig = members ? members.map((m) => `${m.id}:${m.name || ''}`).join('|') : '';
  if (!levelContainer || sig === levelSig) return;
  levelSig = sig;
  levelContainer.textContent = '';
  levelButtons.length = 0;
  if (members) {
    for (const member of members) {
      const row = el('div', 'level-row');
      row.dataset.member = member.id;
      row.append(el('span', 'level-name', member.name || member.id));
      const choices = el('div', 'tile-choices');
      for (const level of POWER_LEVEL_CHOICES) choices.append(levelButton(level, member.id));
      row.append(choices);
      levelContainer.append(row);
    }
  } else {
    const choices = el('div', 'tile-choices');
    for (const level of POWER_LEVEL_CHOICES) choices.append(levelButton(level, null));
    levelContainer.append(choices);
  }
}

function updateMeters() {
  const state = snapshot && snapshot.state;
  const members = (snapshot && snapshot.members) || null;
  for (const meter of METERS) {
    const node = meterEls.get(meter.id);
    if (node) node.textContent = state ? meter.value(state) : '-';
  }
  if (members) {
    const levelNode = meterEls.get('level');
    const levels = [...new Set(members.map((m) => m.powerLevel).filter(Boolean))];
    if (levelNode) levelNode.textContent = levels.length ? levels.join(' / ') : '-';
  }
  renderLevelChoices(members);
  const caps = snapshot && snapshot.capabilities;
  const online = Boolean(snapshot && snapshot.link === 'connected');
  const supportedLevels = caps && Array.isArray(caps.powerLevels) ? caps.powerLevels : [];
  for (const { button, member, level } of levelButtons) {
    const supported = supportedLevels.includes(level);
    button.disabled = !online || !supported;
    button.title = supported
      ? `Set power level ${level}${member ? ` (${member})` : ''}`
      : `Power level ${level} is not supported by this amplifier`;
    let current;
    if (member) {
      const info = (members || []).find((m) => m.id === member);
      current = info && info.powerLevel;
    } else {
      current = state && state.powerLevel;
    }
    button.classList.toggle('is-active', Boolean(current && current === level));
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

async function send(command, amplifierId = null) {
  const entry = addActivityEntry(commandText(command));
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

// --- settings view --------------------------------------------------------------------------------

let settingsDraft = null; // working copy of the config while the settings tab is open
let settingsInfo = { editable: false, ports: [], pgxl: null, pgxlError: null };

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
  const fallback = { schemaVersion: 1, amplifiers: [], combined: false, pgxl: { enabled: false, port: 9008, host: '127.0.0.1' } };
  settingsDraft = JSON.parse(JSON.stringify(settingsInfo.config || fallback));
  renderSettings();
}

function renderAmpRow(amp, index) {
  const row = el('div', 'amp-row');
  const name = el('input', 'name');
  name.type = 'text';
  name.value = amp.name;
  name.placeholder = 'Name';
  name.addEventListener('input', () => { amp.name = name.value; });
  row.append(el('span', 'row-label', 'Name'), name);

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

  const remove = el('button', 'btn danger', 'Remove');
  remove.type = 'button';
  remove.addEventListener('click', () => {
    settingsDraft.amplifiers.splice(index, 1);
    renderSettings();
  });
  row.append(remove);
  if (!settingsInfo.editable) {
    name.disabled = true;
    port.disabled = true;
    model.disabled = true;
    remove.disabled = true;
  }
  return row;
}

function renderSettings() {
  const editable = settingsInfo.editable;
  byId('settings-meta').textContent = editable ? 'saved in config.json' : 'read-only (test run)';
  let pgxlText = 'disabled';
  if (settingsInfo.pgxl) pgxlText = `listening on ${settingsInfo.pgxl.host}:${settingsInfo.pgxl.port}`;
  else if (settingsInfo.pgxlError) pgxlText = `not running: ${settingsInfo.pgxlError}`;
  byId('pgxl-status').textContent = pgxlText;
  const rows = byId('amp-rows');
  rows.textContent = '';
  settingsDraft.amplifiers.forEach((amp, index) => rows.append(renderAmpRow(amp, index)));
  byId('cfg-combined').checked = Boolean(settingsDraft.combined);
  byId('cfg-pgxl-enabled').checked = Boolean(settingsDraft.pgxl.enabled);
  byId('cfg-pgxl-port').value = settingsDraft.pgxl.port;
  byId('cfg-pgxl-host').value = settingsDraft.pgxl.host;
  for (const id of ['btn-scan', 'btn-add-amp', 'btn-save', 'cfg-combined', 'cfg-pgxl-enabled', 'cfg-pgxl-port', 'cfg-pgxl-host']) {
    byId(id).disabled = !editable;
  }
}

function nextAmpId() {
  const ids = new Set(settingsDraft.amplifiers.map((a) => a.id));
  let n = settingsDraft.amplifiers.length + 1;
  while (ids.has(`spe${n}`)) n += 1;
  return `spe${n}`;
}

async function scanPorts() {
  byId('scan-msg').textContent = 'scanning...';
  try {
    const res = await fetch('/api/v1/scan', { method: 'POST' });
    const found = (await res.json()).found || [];
    let added = 0;
    for (const f of found) {
      if (settingsDraft.amplifiers.some((a) => a.path === f.path)) continue;
      settingsDraft.amplifiers.push({
        id: nextAmpId(), name: `SPE ${f.model} (${f.path})`, kind: 'spe-serial', path: f.path, model: f.model,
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
  settingsDraft.amplifiers.push({
    id: nextAmpId(), name: `SPE 2K-FA ${settingsDraft.amplifiers.length + 1}`, kind: 'spe-serial', path: free, model: '2K-FA',
  });
  renderSettings();
}

async function saveSettings() {
  settingsDraft.combined = byId('cfg-combined').checked;
  settingsDraft.pgxl.enabled = byId('cfg-pgxl-enabled').checked;
  settingsDraft.pgxl.port = Number(byId('cfg-pgxl-port').value);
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
byId('btn-auto-operate').addEventListener('click', () => toggleAutoOperate());
byId('tab-settings').addEventListener('click', () => showView('settings'));
byId('btn-scan').addEventListener('click', () => scanPorts());
byId('btn-add-amp').addEventListener('click', () => addAmp());
byId('btn-save').addEventListener('click', () => saveSettings());


// --- start ----------------------------------------------------------------------------------------

buildMeters();
renderActivity();
connect();


