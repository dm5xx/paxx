'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { OUTCOME, result } = require('../src/core/model/outcomes');
const { BridgeRouter } = require('../src/core/bridge/BridgeRouter');
const { AmplifierService } = require('../src/core/amp/AmplifierService');
const { PgxlServer, CODE_UNKNOWN_COMMAND } = require('../src/endpoints/pgxl/PgxlServer');
const { FakeDriver, SPE_2K_FA_CAPABILITIES } = require('./fake-driver');
const { TestClient, startEndpoint, sleep } = require('./pgxl-helpers');

/** PgxlServer on a router with a fake amplifier driver. */
async function fakeRouterServer({ plan = [], capabilities = SPE_2K_FA_CAPABILITIES, earlyReplyDelayMs = 0 } = {}) {
  const router = new BridgeRouter();
  const driver = new FakeDriver({ plan, capabilities });
  router.addAmplifier(new AmplifierService({ id: 'spe', driver, log: () => {} }));
  const server = new PgxlServer({ router, port: 0, earlyReplyDelayMs, log: () => {} });
  const { port } = await server.listen();
  const client = await TestClient.connect(port);
  await client.waitLine((l) => l.startsWith('V'));
  return { server, client, driver };
}

test('without an amplifier operate=1 answers OK and sends an alert; status stays STANDBY', async () => {
  const { app, pgxlPort } = await startEndpoint({ amplifier: 'none' });
  const client = await TestClient.connect(pgxlPort);
  try {
    await client.waitLine((l) => l.startsWith('V'));
    assert.equal(await client.request(1, 'operate=1'), 'R1|0|');
    assert.match(await client.waitLine((l) => l.startsWith('M|')), /no amplifier configured/);
    assert.match(await client.request(2, 'status'), /^R2\|0\|state=STANDBY bandA=0 /);
  } finally {
    client.close();
    await app.close();
  }
});

test('a slow, unknown outcome sends the early OK and a late alert', async () => {
  const { server, client } = await fakeRouterServer({
    earlyReplyDelayMs: 5,
    plan: [async () => {
      await sleep(40);
      return result(OUTCOME.UNKNOWN, { reason: 'echo lost' });
    }],
  });
  try {
    assert.equal(await client.request(1, 'operate=1'), 'R1|0|');
    assert.match(await client.waitLine((l) => l.startsWith('M|')), /operate on not confirmed \(echo lost\)/);
  } finally {
    client.close();
    await server.close();
  }
});

test('a fast failure answers once (OK + alert) and never sends a second reply', async () => {
  const { server, client } = await fakeRouterServer({
    earlyReplyDelayMs: 100,
    plan: [result(OUTCOME.FAILED, { reason: 'STANDBY rule' })],
  });
  try {
    assert.equal(await client.request(1, 'operate=1'), 'R1|0|');
    assert.match(await client.waitLine((l) => l.startsWith('M|')), /STANDBY rule/);
    await sleep(30);
    assert.equal(client.lines.filter((l) => l.startsWith('R')).length, 0);
  } finally {
    client.close();
    await server.close();
  }
});

test('a fast confirmation answers once with OK and no alert', async () => {
  const { server, client } = await fakeRouterServer({ earlyReplyDelayMs: 100 });
  try {
    assert.equal(await client.request(1, 'operate=1'), 'R1|0|');
    await sleep(30);
    assert.equal(client.lines.filter((l) => l.startsWith('R') || l.startsWith('M|')).length, 0);
  } finally {
    client.close();
    await server.close();
  }
});

test('an amplifier that cannot operate is refused honestly with the unknown-command code', async () => {
  const { server, client } = await fakeRouterServer({
    capabilities: { ...SPE_2K_FA_CAPABILITIES, operate: false },
  });
  try {
    assert.equal(await client.request(1, 'operate=1'), `R1|${CODE_UNKNOWN_COMMAND}|`);
  } finally {
    client.close();
    await server.close();
  }
});
