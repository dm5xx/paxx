'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createApp } = require('../src/app/App');
const { PgxlServer, CODE_BAD_PARAMETER, CODE_UNKNOWN_COMMAND } = require('../src/endpoints/pgxl/PgxlServer');
const {
  statusLine, stateName, wattsToDbm, swrToReturnLoss,
} = require('../src/endpoints/pgxl/PgxlStatusFormatter');
const { TestClient, startEndpoint, waitState, sleep } = require('./pgxl-helpers');

test('status formatter maps the generic state to the PGXL key=value fields', () => {
  assert.equal(stateName({ mode: 'standby' }), 'STANDBY');
  assert.equal(stateName({ mode: 'operate' }), 'IDLE');
  assert.equal(stateName({ mode: 'operate', transmitting: true }), 'TRANSMIT_A');
  assert.equal(stateName(null), 'STANDBY');
  assert.equal(wattsToDbm(0), 30);
  assert.equal(wattsToDbm(1000), 60);
  assert.equal(wattsToDbm(500), 57);
  assert.equal(swrToReturnLoss(0), -60);
  assert.equal(swrToReturnLoss(1), -60);
  assert.equal(swrToReturnLoss(2), -6);
  const line = statusLine({
    amplifierId: 'spe',
    link: 'connected',
    state: {
      mode: 'operate', transmitting: false, bandMetres: 20, outputWatts: 500, swrAntenna: 1.5,
      supplyVolts: 48, supplyAmps: 12.5, temperatures: { upperC: 41, lowerC: 40, combinerC: 38 },
      alarms: ['swr-limit'], warnings: [],
    },
  });
  const kv = Object.fromEntries(line.split(' ').map((pair) => pair.split('=')));
  assert.equal(kv.state, 'IDLE');
  assert.equal(kv.bandA, '20');
  assert.equal(kv.bandB, '20');
  assert.equal(kv.fwd, '57');
  assert.equal(kv.swr, '-3.5');
  assert.equal(kv.id, '12.5');
  assert.equal(kv.vdd, '48');
  assert.equal(kv.temp, '41');
  assert.equal(kv.hltemp, '38');
  assert.equal(kv.vac, '230');
  assert.equal(kv.fanmode, 'STANDARD');
  assert.equal(kv.meffa, 'OFF');
  assert.equal(kv.unkey, '1');
  assert.match(statusLine(null), /^state=STANDBY /);
  assert.match(statusLine({ state: null }), /^state=STANDBY bandA=0 /);
});

test('banner, status and operate=1|0 drive the simulated SPE', async () => {
  const { app, base, pgxlPort } = await startEndpoint();
  const client = await TestClient.connect(pgxlPort);
  try {
    assert.equal(await client.waitLine((l) => l.startsWith('V')), 'V3.9.9');
    assert.match(await client.request(1, 'status'), /^R1\|0\|state=STANDBY bandA=160 /);
    assert.equal(await client.request(2, 'operate=1'), 'R2|0|');
    await waitState(base, (b) => b.state.mode === 'operate');
    assert.match(await client.request(3, 'status'), /^R3\|0\|state=IDLE /);
    assert.equal(await client.request(4, 'operate=0'), 'R4|0|');
    await waitState(base, (b) => b.state.mode === 'standby');
    assert.match(await client.request(5, 'status'), /^R5\|0\|state=STANDBY /);
    assert.equal(await client.request(6, 'operate=2'), `R6|${CODE_UNKNOWN_COMMAND}|`);
  } finally {
    client.close();
    await app.close();
  }
});

test('info, setup and configuration reads answer; unknown and setup writes are refused', async () => {
  const { app, pgxlPort } = await startEndpoint();
  const client = await TestClient.connect(pgxlPort);
  try {
    await client.waitLine((l) => l.startsWith('V'));
    assert.equal(await client.request(1, 'info'), 'R1|0|serial=PAXX-0000 version=3.9.9 protocol=1.0 mains=230');
    assert.match(await client.request(2, 'setup read'), /^R2\|0\|nickname=PAXX .*fanmode=STANDARD meffa=OFF$/);
    assert.equal(await client.request(3, 'ping'), 'R3|0|');
    assert.match(await client.request(4, 'ifconf read'), /^R4\|0\|address=/);
    assert.match(await client.request(5, 'catradio read=A'), /^R5\|0\|type=None /);
    assert.match(await client.request(6, 'flexradio read=B'), /^R6\|0\|serial=0000-0000-0000-0000 /);
    assert.equal(await client.request(7, 'setup fanmode=CONTEST'), `R7|${CODE_BAD_PARAMETER}|`);
    assert.equal(await client.request(8, 'no such command'), `R8|${CODE_UNKNOWN_COMMAND}|`);
    client.socket.write('a line without sequence\n');
    assert.match(await client.request(9, 'status'), /^R9\|0\|state=/);
  } finally {
    client.close();
    await app.close();
  }
});

test('several clients get their own banner and replies; lines split across chunks work', async () => {
  const { app, pgxlPort } = await startEndpoint();
  const a = await TestClient.connect(pgxlPort);
  const b = await TestClient.connect(pgxlPort);
  try {
    assert.equal(await a.waitLine((l) => l.startsWith('V')), 'V3.9.9');
    assert.equal(await b.waitLine((l) => l.startsWith('V')), 'V3.9.9');
    b.socket.write('C2|stat');
    b.socket.write('us\r\n'); // split line with CR LF
    const [ra, rb] = await Promise.all([
      a.request(1, 'status'),
      b.waitLine((l) => l.startsWith('R2|')),
    ]);
    assert.match(ra, /^R1\|0\|state=STANDBY /);
    assert.match(rb, /^R2\|0\|state=STANDBY /);
  } finally {
    a.close();
    b.close();
    await app.close();
  }
});

test('the endpoint validates its arguments and closes cleanly', async () => {
  assert.throws(() => new PgxlServer({}), /router is required/);
  assert.throws(() => createApp({ pgxlPort: 70000 }), /invalid pgxl port: 70000/);
  const app = createApp({ amplifier: 'none', pgxlPort: 0, log: () => {} });
  const info = await app.start({ port: 0 });
  const client = await TestClient.connect(info.pgxl.port);
  client.send(1, 'status');
  await app.close(); // closes the client connection too
  client.close();
  await app.close(); // harmless
});

test('several PGXL endpoints on one router: every source talks to its own amplifier', async () => {
  const { BridgeRouter } = require('../src/core/bridge/BridgeRouter');
  const { AmplifierService } = require('../src/core/amp/AmplifierService');
  const { FakeDriver } = require('./fake-driver');
  const router = new BridgeRouter({ log: () => {} });
  const drivers = {};
  for (const id of ['a1', 'a2']) {
    const driver = new FakeDriver();
    router.addAmplifier(new AmplifierService({ id, driver, log: () => {} }));
    driver.emitLink('connected');
    driver.emitState({ mode: 'operate' });
    drivers[id] = driver;
  }
  const first = new PgxlServer({ router, port: 0, source: 'pgxl-a1' });
  const second = new PgxlServer({ router, port: 0, source: 'pgxl-a2' });
  router.bind('pgxl-a1', 'a1');
  router.bind('pgxl-a2', 'a2');
  const infoA = await first.listen();
  const infoB = await second.listen();
  const clientA = await TestClient.connect(infoA.port);
  const clientB = await TestClient.connect(infoB.port);
  try {
    assert.match(await clientA.request(1, 'status'), /state=IDLE/);
    drivers.a1.emitState({ mode: 'standby' });
    drivers.a2.emitState({ mode: 'standby' });
    assert.match(await clientA.request(2, 'status'), /state=STANDBY/);
    // operate on the second endpoint changes the second amplifier only
    assert.match(await clientB.request(3, 'operate=1'), /^R3\|0\|/);
    assert.deepEqual(drivers.a2.executed, [{ type: 'operate.set', operate: true }]);
    assert.deepEqual(drivers.a1.executed, []);
  } finally {
    clientA.close();
    clientB.close();
    await first.close();
    await second.close();
  }
});

test('a client that sends an endless line is dropped; other clients go on', async () => {
  const { app, pgxlPort } = await startEndpoint();
  try {
    const good = await TestClient.connect(pgxlPort);
    const flood = await TestClient.connect(pgxlPort);
    const closed = new Promise((resolve) => flood.socket.once('close', resolve));
    flood.socket.on('error', () => {});
    const chunk = 'x'.repeat(16 * 1024); // no line end, ever
    for (let i = 0; i < 16 && !flood.socket.destroyed; i += 1) {
      flood.socket.write(chunk);
      await sleep(5);
    }
    await Promise.race([closed, sleep(2000).then(() => { throw new Error('flooding client still connected'); })]);
    assert.match(await good.request(1, 'ping'), /^R1\|0\|/);
    good.close();
  } finally {
    await app.close();
  }
});
