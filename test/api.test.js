'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../src/app/App');
const { OUTCOME } = require('../src/core/model/outcomes');

async function startApp(options = {}) {
  const app = createApp({ log: () => {}, amplifier: 'simulator', ...options });
  const info = await app.start({ port: 0 });
  return { app, base: info.url };
}

async function waitForState(base, predicate, timeoutMs = 4000) {
  const start = Date.now();
  for (;;) {
    const res = await fetch(`${base}/api/v1/state`);
    const body = await res.json();
    if (predicate(body)) return body;
    if (Date.now() - start > timeoutMs) throw new Error('state timeout');
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

function postCommand(base, command) {
  return fetch(`${base}/api/v1/commands`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: typeof command === 'string' ? command : JSON.stringify(command),
  });
}

function parseEvent(raw) {
  if (raw.startsWith(':')) return { event: 'comment', text: raw };
  const lines = raw.split('\n');
  const type = lines.find((l) => l.startsWith('event: '));
  const data = lines.find((l) => l.startsWith('data: '));
  if (!type || !data) return null;
  return { event: type.slice(7), data: JSON.parse(data.slice(6)) };
}

/** Opens the SSE stream and collects parsed events. */
async function openEvents(base) {
  const controller = new AbortController();
  const res = await fetch(`${base}/api/v1/events`, { signal: controller.signal });
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  const events = [];
  let buffer = '';
  const pump = (async () => {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let index = buffer.indexOf('\n\n');
      while (index >= 0) {
        const raw = buffer.slice(0, index);
        buffer = buffer.slice(index + 2);
        const event = parseEvent(raw);
        if (event) events.push(event);
        index = buffer.indexOf('\n\n');
      }
    }
  })().catch(() => {});
  return { res, events, pump, close: () => controller.abort() };
}

async function waitForEvent(events, predicate, timeoutMs = 4000) {
  const start = Date.now();
  for (;;) {
    const found = events.find(predicate);
    if (found) return found;
    if (Date.now() - start > timeoutMs) throw new Error('event timeout');
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

test('GET /api/v1/state reports the simulated amplifier with capabilities', async () => {
  const { app, base } = await startApp();
  try {
    const body = await waitForState(base, (b) => b.link === 'connected');
    assert.equal(body.amplifierId, 'spe');
    assert.equal(body.state.model, '2K-FA');
    assert.equal(body.state.mode, 'standby');
    assert.equal(body.state.bandMetres, 160);
    assert.ok(body.capabilities.bands.includes(20));
    assert.equal(body.capabilities.powerOn, true); // remote-on line on by default (standard SPE power-on pulse)
    // every amplifier is listed with a full snapshot for its view box
    assert.equal(body.amplifiers.length, 1);
    assert.equal(body.amplifiers[0].id, 'spe');
    assert.equal(body.amplifiers[0].name, 'Simulator');
    assert.equal(body.amplifiers[0].detail, 'simulator');
    assert.equal(body.amplifiers[0].link, 'connected');
    assert.equal(body.amplifiers[0].state.model, '2K-FA');
    assert.ok(body.amplifiers[0].capabilities.bands.includes(20));
    assert.deepEqual(body.combiner, { enabled: false });
  } finally {
    await app.close();
  }
});

test('PUT /api/v1/combiner needs two amplifiers and rejects a bad body', async () => {
  const { app, base } = await startApp();
  try {
    await waitForState(base, (b) => b.link === 'connected');
    const put = (body) => fetch(`${base}/api/v1/combiner`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    });
    // one amplifier: nothing to combine, the switch stays off and says so
    let res = await put({ enabled: true });
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { combiner: { enabled: false } });
    assert.equal((await (await fetch(`${base}/api/v1/state`)).json()).combiner.enabled, false);
    assert.equal((await put({ enabled: 'yes' })).status, 400);
    assert.equal((await put('{bad')).status, 400);
  } finally {
    await app.close();
  }
});

test('POST /api/v1/commands drives the amplifier and answers the outcome', async () => {
  const { app, base } = await startApp();
  try {
    await waitForState(base, (b) => b.link === 'connected');
    let res = await postCommand(base, { type: 'operate.set', operate: true });
    assert.equal(res.status, 200);
    const fast = await res.json();
    assert.equal(fast.phase, OUTCOME.CONFIRMED);
    assert.match(fast.id, /^c\d+$/);
    let body = await waitForState(base, (b) => b.state.mode === 'operate');
    assert.equal(body.state.mode, 'operate');

    res = await postCommand(base, { type: 'band.set', metres: 20 });
    assert.equal(res.status, 200);
    assert.equal((await res.json()).phase, OUTCOME.CONFIRMED);
    body = await waitForState(base, (b) => b.state.bandMetres === 20);
    assert.equal(body.state.bandMetres, 20);

    res = await postCommand(base, { type: 'band.set', metres: 4 }); // the 2K-FA has no 4 m band
    assert.equal(res.status, 200);
    const unsupported = await res.json();
    assert.equal(unsupported.phase, OUTCOME.NOT_SUPPORTED);
    assert.match(unsupported.reason, /does not support band\.set/);

    res = await postCommand(base, { type: 'no.such.command' });
    assert.equal(res.status, 200);
    assert.equal((await res.json()).phase, OUTCOME.FAILED);
  } finally {
    await app.close();
  }
});

test('a slow command answers accepted at once and the outcome follows as an SSE command event', async () => {
  const { app, base } = await startApp({ earlyReplyMs: 0, simulatorLatencyMs: 40 });
  const events = await openEvents(base);
  try {
    await waitForState(base, (b) => b.link === 'connected');
    const res = await postCommand(base, { type: 'operate.set', operate: true });
    assert.equal(res.status, 200);
    const early = await res.json();
    assert.equal(early.phase, OUTCOME.ACCEPTED);
    assert.match(early.id, /^c\d+$/);
    const event = await waitForEvent(events.events, (e) => e.event === 'command' && e.data.id === early.id);
    assert.equal(event.data.phase, OUTCOME.CONFIRMED);
    await waitForState(base, (b) => b.state.mode === 'operate');
  } finally {
    events.close();
    await app.close();
  }
});

test('PUT /api/v1/auto-operate toggles the helper and the state reports it', async () => {
  const { app, base } = await startApp();
  try {
    await waitForState(base, (b) => b.link === 'connected');
    const put = (body) => fetch(`${base}/api/v1/auto-operate`, {
      method: 'PUT', headers: { 'content-type': 'application/json' }, body: typeof body === 'string' ? body : JSON.stringify(body),
    });
    let res = await put({ enabled: true });
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { autoOperate: { enabled: true, armed: false } });
    let state = await waitForState(base, (b) => b.autoOperate.enabled === true);
    assert.equal(state.autoOperate.armed, false);
    res = await put({ enabled: false });
    assert.deepEqual(await res.json(), { autoOperate: { enabled: false, armed: false } });
    await waitForState(base, (b) => b.autoOperate.enabled === false);
    assert.equal((await put({ enabled: 'yes' })).status, 400);
    assert.equal((await put('{bad')).status, 400);
  } finally {
    await app.close();
  }
});

test('POST /api/v1/commands?amplifier= addresses one amplifier; unknown ids fail honestly', async () => {
  const { app, base } = await startApp();
  try {
    await waitForState(base, (b) => b.link === 'connected');
    const post = (query, command) => fetch(`${base}/api/v1/commands${query}`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(command),
    });
    const ok = await post('?amplifier=spe', { type: 'powerlevel.set', level: 'HIGH' });
    const outcome = await ok.json();
    assert.equal(outcome.phase, OUTCOME.CONFIRMED);
    const state = await waitForState(base, (b) => b.state.powerLevel === 'HIGH');
    assert.equal(state.state.powerLevel, 'HIGH');
    const unknown = await (await post('?amplifier=nope', { type: 'operate.set', operate: true })).json();
    assert.equal(unknown.phase, OUTCOME.FAILED);
    assert.match(unknown.reason, /unknown amplifier: nope/);
  } finally {
    await app.close();
  }
});

test('POST /api/v1/commands rejects bad and oversized bodies', async () => {
  const { app, base } = await startApp();
  try {
    const bad = await postCommand(base, '{not json');
    assert.equal(bad.status, 400);
    assert.deepEqual(await bad.json(), { error: 'invalid_json' });
    const huge = await postCommand(base, 'x'.repeat(70000));
    assert.equal(huge.status, 413);
    assert.deepEqual(await huge.json(), { error: 'payload_too_large' });
  } finally {
    await app.close();
  }
});

test('GET /api/v1/events streams the initial state and every change', async () => {
  const { app, base } = await startApp();
  const stream = await openEvents(base);
  try {
    assert.match(stream.res.headers.get('content-type'), /text\/event-stream/);
    const first = await waitForEvent(stream.events, (e) => e.event === 'state' && e.data.link === 'connected');
    assert.equal(first.data.amplifierId, 'spe');
    await postCommand(base, { type: 'operate.set', operate: true });
    const changed = await waitForEvent(stream.events, (e) => e.event === 'state' && e.data.state.mode === 'operate');
    assert.equal(changed.data.state.mode, 'operate');
  } finally {
    stream.close();
    await app.close();
  }
});

test('closing the app ends an open event stream', async () => {
  const { app, base } = await startApp();
  const stream = await openEvents(base);
  await waitForEvent(stream.events, (e) => e.event === 'state');
  await app.close();
  await stream.pump;
});

test('without an amplifier the state is empty and commands fail honestly', async () => {
  const { app, base } = await startApp({ amplifier: 'none' });
  try {
    const res = await fetch(`${base}/api/v1/state`);
    assert.deepEqual(await res.json(), {
      amplifierId: null, link: 'disconnected', updatedAt: null, capabilities: null, state: null, amplifiers: [],
      autoOperate: { enabled: false, armed: false }, combiner: { enabled: false },
    });
    const cmd = await postCommand(base, { type: 'operate.set', operate: true });
    assert.equal(cmd.status, 200);
    const noAmp = await cmd.json();
    assert.equal(noAmp.phase, OUTCOME.FAILED);
    assert.equal(noAmp.reason, 'no amplifier configured');
    assert.throws(() => createApp({ amplifier: 'martian' }), /unknown amplifier kind: martian/);
  } finally {
    await app.close();
  }
});
