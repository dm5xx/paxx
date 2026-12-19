'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { TestClient, startEndpoint, waitState } = require('./pgxl-helpers');

/**
 * Commands of a recorded OpsLog session (probe log): `RX <ms> [:<port>] C<seq>|<command>`.
 * The first capture came from the single-client probe, so the `:<port>` part is optional.
 */
function commandsOf(file) {
  const text = fs.readFileSync(path.join(__dirname, 'fixtures', file), 'utf8');
  const commands = [];
  for (const line of text.split(/\r?\n/)) {
    const m = /^RX\s+\d+ms\s+(?::\d+\s+)?C(\d+)\|(.*)$/.exec(line);
    if (m) commands.push({ seq: Number(m[1]), command: m[2] });
  }
  return commands;
}

// The recorded OpsLog sessions (tools/probe/pgxl-probe.ps1 on the station PC) replayed against the real
// endpoint with the simulated SPE: every captured command must get "R<seq>|0|..." and the final operate
// state has to match the last operate command of the session.
test('the captured OpsLog sessions replay against the PGXL endpoint with OK replies', async () => {
  for (const file of ['opslog-pgxl-idle.log', 'opslog-pgxl-operate-ok.log', 'opslog-pgxl-operate.log']) {
    const commands = commandsOf(file);
    assert.ok(commands.length > 0, `${file}: no commands`);
    const { app, base, pgxlPort } = await startEndpoint();
    const client = await TestClient.connect(pgxlPort);
    try {
      await client.waitLine((l) => l.startsWith('V'));
      let lastOperate = null;
      for (const { seq, command } of commands) {
        const reply = await client.request(seq, command);
        const m = /^R(\d+)\|0\|(.*)$/.exec(reply);
        assert.ok(m, `${file}: unexpected reply ${reply} for '${command}'`);
        assert.equal(Number(m[1]), seq);
        if (command === 'status') assert.match(m[2], /^state=/);
        if (command.startsWith('operate=')) lastOperate = command;
      }
      if (lastOperate) {
        const want = lastOperate === 'operate=1' ? 'operate' : 'standby';
        await waitState(base, (b) => b.state.mode === want);
        const status = await client.request(999, 'status');
        const state = want === 'operate' ? 'IDLE' : 'STANDBY';
        assert.match(status, new RegExp(`^R999\\|0\\|state=${state} `));
      }
    } finally {
      client.close();
      await app.close();
    }
  }
});
