# Architecture (hand-written, kept current)

Plan and decisions: `progress.md` (binding, user decisions 2026-12-19). This file describes the design and what exists.

## Layers (dependency inversion)

```
public/ (panel UI)  <-REST /api/v1 + SSE->  src/server (HttpServer, Router, ApiRoutes, LiveHub)
src/app/App.js      composition root - the only place with `new Adapter`
src/core/           pure logic, no I/O: model/ (outcomes.js phases, commands.js parseCommand + generic vocabulary,
                    capabilities.js supports, state.js AmplifierState/MODE/LINK, conditions.js warning/alarm ids),
                    amp/ (AmplifierService: state cache, command queue, link state, driver event wiring),
                    bridge/ (BridgeRouter: sources -> amplifier targets, capability check)
src/drivers/        amplifier protocols behind the IAmplifierDriver port: spe-expert/ (frame codec, status CSV
                    parser, key sequencer, driver, remote-on), later om-power/, power-genius/
src/endpoints/      exposed protocols behind their own ports: pgxl/ (TCP 9008 server, command map, status
                    formatter, reply policy, UDP discovery), later others
src/adapters/       I/O: SerialPortTransport, SerialHelperTransport (+ resources/SerialHelper.exe), TcpClientTransport, JsonFileStore, clock/timer
electron/main.js    Electron shell: starts the server in the main process, window loads http://127.0.0.1:<port>
```

## Terms

- **Driver**: codec + state machine for one amplifier family, normalised to the generic model (state, capabilities,
  commands, outcomes).
- **Endpoint**: a protocol Paxx offers to other programs (HTTP API, PGXL emulation).
- **BridgeRouter**: connects command sources (UI, HTTP, each endpoint) to amplifier targets and fans state events
  out to all subscribers. Capabilities are checked before a command is sent; unsupported = an honest refusal.
- **Parallel operation, no mode switch (user decision 2026-12-19)**: direct operation (UI + HTTP API) and the
  PGXL bridge always run at the same time. The bridge is just another source/endpoint of the router next to
  `ui` and `http`; there is no "direct vs bridge" mode. Everything lands on the same amplifier and the same
  state snapshot (`test/parallel-sources.test.js` proves it with the real router, service, SPE driver and
  simulator). A later setting may enable/disable a single endpoint (e.g. the PGXL TCP port), but never one
  path at the cost of the other.
- **Outcome phases**: `accepted` -> `confirmed` (state read back from the amplifier) | `unknown` | `failed` |
  `not-supported`. Endpoints decide per command which phase triggers their protocol reply (reply policy table).
- **Early reply (user decisions 2026-12-19)**: the SPE reports its status late (key sequence + read-back), a PGXL
  client (OpsLog) must not run into its timeout. So the PGXL endpoint replies `R<seq>|0` when the command is
  `accepted` (`AmplifierService.execute(cmd, { onAccepted })` / `BridgeRouter.send(src, raw, { onAccepted })`),
  not when it is confirmed. If the final outcome is `unknown` or `failed`, that is reported to the client
  afterwards (late notice - which PGXL line/message OpsLog shows is to be confirmed from the capture).
  `not-supported` and invalid commands get the error reply at once, never an early OK.
  The timing of that first OK is adjustable: `core/bridge/EarlyReply.js` (`EarlyReplyGate`, config
  `delayMs` = the endpoint's `earlyReplyDelayMs` in phase 5). Real outcome within the delay -> only the real
  reply; no outcome within the delay -> early OK first, late notice afterwards only when it is not a success.

## Protocol facts (from ~/knowledge/proto/spe-expert.md and powergenius-xl.md)

- SPE: `55 55 55 CNT DATA CHK` host->amp, `AA AA AA ...` amp->host. Keys are relative (BAND +/-, ANTENNA next,
  OPERATE toggle, ...). ACK only echoes the key; the truth is the 67-byte CSV status (`90` request):
  ID, S/O, R/T, bank, input, band 00=160m..10=6m, TX ant, RX ant, power level L/M/H, watts, SWR ATU, SWR ANT,
  V, I, temp upper/lower/combiner, warning letter, alarm letter. No ON command: on/off uses remote-on lines.
  Real 2K-FA over USB (2026-12-19, station PC): status reply **76 bytes** = `AA AA AA 43` + CSV with a leading
  AND trailing comma + chkLo chkHi + `2C 0D 0A`; reply latency ~85-90 ms; band code 07 = 15 m, all three
  temperatures present, MID level in standby; DTR/RTS low on open changed nothing. Regression fixture:
  `test/fixtures/spe-2kfa-status-frame.hex`.
- PGXL: TCP 9008; banner `V<a.b.c>`; `C<seq>|<cmd><CR>` -> `R<seq>|<hex>|<message>` (0 = OK);
  async `S<0>|key=value ...`. Status units: fwd dBm, swr = return loss dB (negative), temp C, id A, vdd/vac V.
  OpsLog (acceptance client): PGXL brand over direct TCP, operate/standby, fault display, fan mode
  Standard/Contest/Broadcast.

## Runtime model

- Server binds 127.0.0.1 by default (`PAXX_HOST`, `PAXX_PORT` for the standalone entry).
- Electron: data dir `%APPDATA%/Paxx/data`; standalone: `PAXX_DATA_DIR` or `./data`.

## Persistence

- `config.json` with `schemaVersion` + migration steps (added in phase 4; newer schema than the software = refuse).

## Driver port (what a driver must offer)

Defined in `src/core/amp/AmplifierService.js` (JSDoc): `{ id, capabilities, on('state'|'link', listener),
execute(command) -> Promise<{phase, reason?}> }`. Commands arrive already validated (`parseCommand`).
`test/fake-driver.js` is the reference test double; `SPE_2K_FA_CAPABILITIES` there lists what the 2K-FA can do
(no 4 m, no power.on yet - the protocol has no ON command).

## What exists (phase 3)

- `src/server`: HttpServer (API + static files from `public/`), Router, ApiRoutes with only `/api/v1/health`.
- `src/core/model`: outcome phases (accepted/confirmed/unknown/failed/not-supported), generic command vocabulary
  (operate.set, band.set, band.step, antenna.set/next, input.set/next, powerlevel.set/next, tune.start,
  tuner.step {part: l|c, direction: up|down}, key.press {key: display|cat|left|right|set}, power.off/on,
  backlight.set), capabilities check (incl. manualTune, panelKeys), generic state shape, neutral warning/alarm ids.
  `key.press` and `tuner.step` cover the keys whose effect is only on the amplifier's own display; the SPE
  driver answers them ACCEPTED on echo (`pressEcho`) - never CONFIRMED.
- `src/core/automation/AutoOperate.js`: global "auto operate" helper (user request 2026-12-19). On every
  router state: RF >= thresholdWatts (1 W) while the default target is NOT in operate -> `armed`; power
  below the threshold for `holdMs` (2000 ms, longer than an SSB pause) -> `router.send('auto',
  { operate.set, true })` (combined group = every amplifier); never switches while RF is present; an
  operating amplifier is left alone; `setEnabled()`/`status {enabled, armed}`. Created per runtime in App
  (`runtime.autoOperate`), enabled survives a reconfigure (`autoOperateWanted`), stopped in stopRuntime.
- Per-amplifier commands: with `combined` the router now also registers the member services (`spe1`,
  `spe2`, ... next to the default `combined`), so `BridgeRouter.sendTo(amplifierId, raw)` reaches one
  amplifier. HTTP: `POST /api/v1/commands?amplifier=<id>` (e.g. the power level per amplifier);
  `PUT /api/v1/auto-operate` `{enabled}` toggles the helper; `/api/v1/state` carries
  `autoOperate: { enabled, armed }`. UI: the Power level tile shows one LOW/MID/HIGH row per amplifier in
  Combined mode (buttons `data-member`/`data-level`, sends `?amplifier=`), the Auto operate button under
  the panel (`#btn-auto-operate`, green = on, orange = armed, line `#auto-operate-status`).
- `src/core/amp/AmplifierService.js`: state + link + serialised command queue, NOT_SUPPORTED before the driver,
  driver exceptions -> FAILED.
- `src/core/bridge/BridgeRouter.js`: amplifiers by id, default target, per-source bindings, send(), snapshots.
- `src/drivers/spe-expert/`:
  - `keys.js` KEYS (0x01..0x11, 0x82/0x83, 0x90) + KEY_NAMES.
  - `frames.js` encodeHostFrame/encodeKey (`55 55 55 len data chk`), AmpFrameDecoder (ACK, STATUS 67+chkLo+chkHi
    [2C] CRLF, DISPLAY 0x6A 371 bytes skipped, resync), HostFrameDecoder (for the simulator/tests).
  - `status.js` parseStatus (19 CSV fields, layouts `C,...` and `,...,`), toGenericState, band code <-> metres.
  - `SpeExpertDriver.js` capabilitiesFor (2K-FA / 1.3K-FA; powerOn only with remoteOn), transport port (open/close/
    write/data/close/error/setLine), status poll ~2/s (single-flight: `pollPending`), link state (FAIL_LIMIT = 3
    misses), key echo wait, absolute commands as key sequences with status read-back (setOperate, setBand via
    BAND +/- steps, cycleTo / cycleNext for antenna, input, power level; tune needs STANDBY; backlight/powerOff on
    echo = ACCEPTED; powerOn = remote-on pulse then wait for a status). Lost echo or missing status = UNKNOWN.
    Robustness for a real link (2026-12-19): `ensureStatus()` retries a lost status answer (STATUS_TRIES = 2,
    statusTimeoutMs 1000), `pressAndRead(key, { verify })` reads once more when the state still looks like before
    the key, and a transport `close` starts `scheduleReconnect()` (reconnectMs = 2000: open the transport again,
    restart the poll, back to CONNECTED). `handleClose` during stop() does not reconnect (`stopping` flag). The
    poll is single-flight (`pollPending`); after a missed status it polls again after `missRetryMs` (150) so the
    panel does not stutter, and `status not answered` is logged only at the FAIL_LIMIT miss (link down) - single
    lost answers on the flaky FTDI link are normal.
  - `SpeSimulator.js` byte-level amplifier stand-in and transport (ACK echo, 67-byte status, POWER_OFF silence,
    ignoreKeys/stuckKeys/remoteOn/latencyMs hooks).
- `src/app/App.js`: createApp -> start/close. `src/index.js` standalone entry, `electron/main.js` shell.
- Tests: harness/model/service/router + frames/status/driver/simulator tests (66); coverage gate
  `tools/coverage-gate.js`; code index `tools/gen_context.py`.

## What exists (phase 4, part 1: HTTP API + UI)

- `src/server/HttpServer.js`: API requests read a UTF-8 body (max 64 KiB -> 413 payload_too_large); the route
  context carries `{ req, res, url, query, body, json }`; SSE routes keep the response open.
- `src/server/ApiRoutes.js`: `GET /api/v1/health`, `GET /api/v1/state` (router snapshot of the `http` source +
  capabilities, empty payload without an amplifier), `POST /api/v1/commands` (JSON body -> `router.send('http', ...)`
  -> `{ phase, reason?, id }`, 400 invalid_json; **early reply** `runtime.earlyReplyMs` = 150 ms: a real SPE
  needs a key sequence + status read-back, so if the outcome is not there within the deadline the answer is
  `{ phase: 'accepted', id }` (a "fake ready", the same rule as the PGXL EarlyReplyGate, user decision
  2026-12-19) and the final outcome follows as an SSE `command` event `{ id, phase, reason }`; a fast outcome
  is answered directly with its final phase and the event is sent too), `GET /api/v1/events` (SSE: initial
  `state` event, every router state change, `command` events from `runtime.hub`, `: ping` heartbeat every
  15 s, cleanup on request close). Source name is `http` (user decision: parallel direct operation, no mode
  switch). UI: activity chip shows `accepted` at once, `applyCommandEvent` matches the SSE event by server
  id and flips the chip to the real phase.
- `src/app/App.js`: `createApp({ dataDir, publicDir, log, amplifier: 'simulator' | 'serial' | 'none' })` builds
  router + `SpeSimulator` (or `SerialPortTransport` for 'serial', needs `serialPath`) + `SpeExpertDriver` +
  `AmplifierService` ('spe') + HttpServer; `start` starts the driver then the listener, `close` stops both.
  Unknown amplifier kind or a missing serial path throws. `serialPortClass` is a test hook.
- `src/adapters/SerialPortTransport.js`: the transport port over a serial port (serialport 13, N-API, 8N1,
  115200 default; path from `PAXX_SERIAL_PORT`). DTR/RTS are the SPE remote-on lines, so `open()` puts both
  LOW and leaves them (no pulse when opening); `setLine()` exists for an explicit `power.on` (not configured
  yet: `remoteOn` stays null, so capability powerOn is false and the ON key is disabled).
- `src/index.js`: env `PAXX_AMPLIFIER` (simulator | serial | none) and `PAXX_SERIAL_PORT`.

## Serial path on Windows: the serial helper (2026-12-19)

Measured on a real 2K-FA (COM7, FTDI FT232R, Windows): the Node `serialport` addon (11/12/13, Node 24/26 and
Electron) got the answers late and split - a status frame arrived only at the next write or on close, or only
its last 14 bytes; pressing OPERATE therefore ended in `unknown` (echo/status waiters timed out). The same
port answered the PowerShell probe cleanly (30 ms - 110 ms per status request). The link itself is lossy: even
the probe lost frame heads in about one of ten requests and once reported "device not functioning" (on 19200
the frames came in 2 Read chunks, complete until a device error).

- `tools/serial-helper/SerialHelper.cs` -> `resources/SerialHelper.exe` (built by `tools\serial-helper\build.cmd`
  with the csc.exe of the .NET Framework 4.x; 6.6 KB, committed). Owns one COM port via `System.IO.Ports.
  SerialPort` (8N1, Handshake.None, DTR/RTS low) and bridges it over stdin/stdout: helper -> host `OPENED |
  RX <hex> | ERR <text> | CLOSED`, host -> helper `TX <hex> | DTR 0|1 | RTS 0|1 | Q`. Reads by polling
  `BytesToRead` + `Read` (same pattern as the probe; a blocking Read lost bytes on this FTDI port).
- `src/adapters/SerialHelperTransport.js`: same port as SerialPortTransport (open/close/write/setLine + events
  data/close/error). `open()` spawns the helper (resolves at OPENED, rejects with the ERR text, openTimeoutMs
  8000), `close()` sends `Q` and kills the helper after closeTimeoutMs (1500) when it ignores it. Helper path:
  `resources/SerialHelper.exe` in the sources, `app.asar.unpacked/resources/SerialHelper.exe` in the packaged
  app (`asarUnpack` in package.json).
- App: `makeTransport(portPath)` = SerialPortTransport over an injected `serialPortClass` (tests) or the
  SerialHelperTransport (real runs); used for the amplifiers and for the scan.
- `src/drivers/spe-expert/SpeScanner.js`: `probeTransport(transport, timeoutMs)` (open, STATUS key, first valid
  status frame, close) and `scanSpePorts({ makeTransport, list, timeoutMs = 800 })` (ports probed in parallel,
  one transport/process per port). The timeout counts after the port is open (helper startup can be slow).
- `tools/spe-diag.js <COMx> [operate] [baud] [gapMs] [noset]`: raw-ASCII diagnostic (timestamps, hex, decoded
  frames); `operate` toggles the OPERATE key twice.
- `tools/spe-probe.js <COMx> [seconds]`: read-only probe of a real amplifier - opens the port with DTR/RTS
  low, polls only the STATUS key (0x90) and prints the decoded state; changes nothing.
- `src/core/amp/AmplifierService.js`: an unchanged state only moves `updatedAt`, no `state` event (keeps the SSE
  quiet during the 2/s poll).
- `public/`: `panel.js` (panel abstraction: PANEL_SPECS for 2K-FA, 1.3K-FA and `generic`; keys bound to generic
  commands or disabled, PHASE_TEXT/WARNING_TEXT/ALARM_TEXT, commandText, modeText, panelFor), `app.js` (EventSource
  on /api/v1/events, fetch of commands, activity list, TUNE needs a second click within 3 s), `index.html`,
  `style.css` (caesar style: dark cards, amber titles, brand + device + live pill in the top bar, tiles with
  coloured top line, green = active).
- `web-tests/`: `serve.js`, `ui.spec.js` (5 Playwright tests against the simulator), `manual.spec.js`
  (screenshot -> docs/manual/img/panel.png); `playwright.config.js` (ports 3100 ui, 3102 manual).
- `docs/manual/index.md`: first chapter (panel, meters, conditions, activity, outcomes, TUNE rule).

## What exists (phase 5: PGXL endpoint)

- Review 2026-12-23: HttpServer answers 400 for a request target that is no URL, a broken percent escape or a NUL byte
  (each ended the process before: uncaught exception) and catches everything a request throws. PgxlServer drops a
  client that sends more than 4 KiB without a line end or takes no replies (256 KiB waiting); TCP keep-alive 30 s.
- `src/endpoints/pgxl/PgxlServer.js`: TCP server (default 9008), banner `V3.9.9\r\n` per connection, line
  parser (`C<seq>|<cmd>`, LF or CR LF), source `pgxl` of the router. Commands: `status` (answered at once
  from the snapshot), `operate=1|0` -> `operate.set` through EarlyReplyGate (`earlyReplyDelayMs`): early
  `R<seq>|0|`, late/failed -> `M|PAXX: operate ... not confirmed (...)` alert, `not-supported` -> `50000015`;
  `info`, `setup read`, `ping`, `ifconf/catradio/flexradio read` answered with documented constants;
  `setup` writes refused with `50000013` (SPE driver cannot set fan mode/nickname); unknown -> `50000015`.
- `src/endpoints/pgxl/PgxlStatusFormatter.js`: generic state -> PGXL key=value line: `state`
  STANDBY/IDLE/TRANSMIT_A, bandA/B, fwd/peakfwd dBm (30 = no RF), swr = return loss dB (-60 = no RF),
  id/peakid, vdd, vac=230, temp (upper), hltemp (combiner), fanmode=STANDARD, meffa=OFF, unkey = alarm?1:0,
  antA/ants=0; bsrc*/flex*/cntfreq/cat*freq/bias* left out.
- `src/app/App.js`: options `pgxlPort` (number enables, 0 = free port, null = off, default null),
  `pgxlHost` (127.0.0.1), `pgxlEarlyReplyMs`; `start()` returns `{ ..., pgxl: { host, port } | null }`.
- `src/index.js`: `PAXX_PGXL_PORT` (default 9008, `off` disables), `PAXX_PGXL_HOST`; `web-tests/serve.js`
  sets `PAXX_PGXL_PORT=off` (two test servers must not fight over 9008).
- Tests: `pgxl-endpoint.test.js` (formatter + socket basics), `pgxl-endpoint-outcomes.test.js` (early OK,
  late alert, fast failure, unsupported, no amplifier), `pgxl-replay.test.js` (replays the three captured
  OpsLog sessions from `test/fixtures/opslog-pgxl-*.log` against the endpoint with the simulated SPE).

## Configuration and multi-amplifier setup (no env vars needed)

- `src/core/config/ConfigStore.js` (schemaVersion **2**, 2026-12-19): `{ amplifiers: [{id, name, kind,
  ...kind fields, pgxlPort}], pgxl: {enabled, host} }`; kinds `spe-serial` (`path`, `model`, `remoteOn`
  boolean default true - ON key / OPERATE wake-up by the standard SPE power-on pulse on DTR/RTS; false =
  no ON key; 0.4.2 values null/object become true) and `rfkit-rest`
  (`host`, `httpPort` (8080), `modifiedServer`); `pgxlPort` per amplifier (0 = any free port, non-zero ports
  must be unique); `combiner` (the Combiner mode switch, saved: on again after a restart, user decision
  2026-12-19) and no global `pgxl.port` (one PGXL port per amplifier: 9008, 9009, ...). `STEPS[1]` migrates
  a v1 config (old `pgxl.port` to the first amplifier, +1 each further one; port 0 -> 9008; `combined`
  dropped, `combiner: false` - the old mode synced far more than the new switch). `normalizeConfig` validates and reports all
  issues; `migrate` refuses newer schemas; ConfigStore load/save via IStore. `src/adapters/JsonFileStore.js`
  = atomic JSON file store + MemoryStore for tests.
- `src/drivers/spe-expert/SpeScanner.js`: `probeTransport` (opens 115200 8N1 DTR/RTS low, sends STATUS key,
  waits for a valid status frame) and `scanSpePorts({ makeTransport, list })` over `SerialPort.list()` (the
  helper transport in the real app, see "Serial path on Windows").
- `src/core/amp/GroupAmplifierService.js`: several AmplifierServices as one target (`combined`): same
  interface as AmplifierService; execute on all members in parallel, outcomes combined (CONFIRMED if all
  confirmed, else first non-success with joined reasons); snapshot aggregated (watts/amps summed,
  temperatures/volts/SWR max, warnings/alarms joined, operate only if all operate, link only if all
  connected); capabilities = intersection (incl. manualTune, panelKeys, errorReset). Since 2026-12-19 the
  group is only the **PGXL target while Combiner mode is on** (one endpoint on the first amplifier's port);
  it is never the router default and does not appear in `state.amplifiers`.
- `src/core/amp/CombinerSync.js` (2026-12-19): the runtime switch "Combiner mode" and the dispatcher every
  command source goes through (`runtime.dispatch`, used by `ApiRoutes`, `PgxlServer` via the group target and
  `AutoOperate`). Off (or fewer than two amplifiers): `router.sendTo(id, raw)` as before. On: `operate.set`,
  `power.on`, `power.off` and `powerlevel.set` go to every amplifier that supports them (2026-12-19 user
  decision: ON/OFF in one box reach the other amplifiers too; capabilities are respected - an RF-KIT is
  skipped for power levels, not counted as failure); `powerlevel.next` steps the addressed amplifier and then
  sets the others to the level it reports (or the next level of its capability list when the state has not
  arrived yet); everything else (band, antenna, input, tune, keys) is not synced. Outcomes: CONFIRMED if all
  confirmed, ACCEPTED if only accepted, else the first non-success with reasons labelled by amplifier id.
  Saved in `config.json` (`combiner`): `runtime.setCombiner` writes the config at once, `start()` and
  `applyConfig()` read it back into `combinerWanted` (the Settings form carries the switch); in explicit
  runs nothing is saved. Auto operate stays runtime-only.
- `src/app/App.js`: normal start (`amplifier` option absent) loads `dataDir/config.json`; if none: scans the
  serial ports, writes the config (found amps with `pgxlPort` 9008 + i; `pgxl: {enabled: true, host}`) - when
  nothing is found (amp off, cable out) **no config is written** (`normalizeConfig(initial).config` only), so
  the next start scans again - then starts runtime: router + one AmplifierService per amplifier (the first is
  the default target; `runtime.amplifierIds`, `runtime.names`, `runtime.details`), the `combined` group when
  there are two or more, the `CombinerSync` (`runtime.dispatch`, `runtime.setCombiner`), `AutoOperate`
  (dispatches through CombinerSync) and the PGXL endpoints (`applyPgxl()`/`rebuildPgxl()`, serialised on
  `runtime.pgxlChain`: combiner mode on = one endpoint `source: 'pgxl'` bound to `combined` on the first
  amplifier's port; off = one endpoint per amplifier, `source: 'pgxl-<id>'` bound to that amplifier;
  `runtime.pgxlEndpoints: [{host, port, target}]`, `runtime.pgxlInfo` = first; the explicit runs
  `'simulator'|'serial'|'rfkit-simulator'|'none'` keep `pgxl.port` and, with `none`, an unbound endpoint on
  that port). A serial port that cannot be opened is retried every `retryMs` (5 s); the RF-KIT driver
  reconnects itself every 2 s. `createDriver(amp)` picks SpeExpertDriver (transport) or RfkitDriver (request
  function from `HttpRestClient` or the test option `rfkitClient`). `runtime.applyConfig(raw)` saves and
  rebuilds the runtime live (hub keeps SSE clients); switches `autoOperateWanted`/`combinerWanted` survive it.
- `src/drivers/rfkit/` (2026-12-19): `RfkitProtocol.js` (codec of the vendor REST API "RFKIT API 0.9.0":
  parse /info, /power, /data, /tuner, /operate-mode, /antennas (bare array or `{antennas: [...]}`),
  /operational-interface, error bodies; build PUT bodies; helpers toCelsius/toHz/bandMetres/atuState/
  activeAntenna), `RfkitDriver.js` (driver port; `request({method, path, body, timeoutMs})` injected -
  `src/adapters/HttpRestClient.js` in normal operation, `RfkitSimulator.js` in tests: GET /info is the
  handshake, 3 transport failures in a row = link down + readings cleared + reconnect every 2 s, HTTP error
  statuses do not count as link loss, 250 ms poll of /power + /data plus one rotating control endpoint, one
  serialized queue with polls only when nothing else waits, every write read back (operate, antenna,
  error reset; tune.start only with `allowTune` = config `modifiedServer`), capabilities: operate, bands [],
  antennas 4, inputs 1, powerLevels [], tune opt-in, errorReset), `RfkitSimulator.js` (in-memory device with
  `offline`, `latencyMs`, `fault(text)` knobs).
- `src/server/ApiRoutes.js`: runtime-based (`runtime.router`, `runtime.hub`); routes `GET /api/v1/config`
  (config, editable, ports, `pgxl` = endpoint list, pgxlError), `PUT /api/v1/config` (400 invalid_json / 400
  invalid_config with issues / 409 config_disabled in explicit mode), `POST /api/v1/scan`,
  `PUT /api/v1/auto-operate`, `PUT /api/v1/combiner`; `/api/v1/state` = default amplifier top level
  (`amplifierId`, `link`, `updatedAt`, `capabilities`, `state` - unchanged for existing clients) +
  `amplifiers: [{id, name, detail, link, updatedAt, capabilities, state}]` + `autoOperate` + `combiner`;
  commands go through `runtime.dispatch(targetId | null, command)`.
- `electron/main.js` + `src/index.js`: normal start = config mode (data dir `%APPDATA%/Paxx/data` resp.
  `./data` or `PAXX_DATA_DIR`); env vars only as overrides (`PAXX_AMPLIFIER` etc.).
- `public/` (2026-12-19): one **view box** per amplifier (`#amp-boxes`, `.amp-box[data-amp]`: head = model +
  detail (COM port / host:port), panel spec from `panelFor(state.model)` incl. the new RF-KIT RF2K-S panel,
  hint line, its own meters incl. LOW/MID/HIGH); the **Global settings** card (Auto operate, Combiner mode)
  replaced the Meters card; Conditions = one line per amplifier; Activity entries prefixed with the
  amplifier name; settings tab: amp rows with type select (SPE serial / RF-KIT network), kind-specific
  fields (SPE: also Remote ON / line / active level / pulse ms), PGXL port per amplifier, PGXL enabled/host,
  no combined checkbox. Keys are greyed out while the box is offline - except keys with `allowOffline`
  (flag or predicate on the capabilities: the ON key always, OPERATE when `caps.powerOn` - an off amplifier
  is woken by the remote-on pulse and then switched to operate; `SpeExpertDriver.setOperate` does the wake
  in the driver, so the HTTP API and the PGXL bridge's `operate=1` wake an off amplifier too).

## Rule for the future SPE-facing endpoint (user decision 2026-12-19)

Paxx shall also be able to present itself as an SPE Expert (e.g. a virtual COM port for OpsLog's SPE
backend) even when it is not the PGXL bridge. That path follows the same early-reply rule: answer the client
directly with a fake ready (cached status / accepted key, `EarlyReplyGate`), do not make the client wait
for the real amplifier's key sequence + read-back; report a late failure afterwards. The acceptance test,
however, is the PGXL -> SPE bridge with OpsLog.

## Next

- Acceptance run on the station PC with the installer (0.4.0): start it (config v1 migrates to v2: old PGXL
  port goes to the first amplifier, the second gets the next port), check the two view boxes, Settings
  (PGXL ports per amplifier), OpsLog as PGXL on the first amplifier's port 9008; then RF-KIT on real hardware
  (host/port, `/info`, antenna select, error text) and a mixed rig with Combiner mode.
- Open points of the RF-KIT REST reading (from AetherSDR's design note §7): unit strings actually sent,
  `/data` status vocabulary, `false` vs `OFF` tuner mode, real poll latency at 250 ms; D2XX vs REST not
  investigated (the vendor REST API was chosen).
- Release procedure (git tag + gh release) when the user asks; code signing / own icon still open.
- Window look (user decision 2026-12-19): lime title bar (`titleBarOverlay`, injected draggable bar with icon, title, menu button), DC3 dark scrollbar, own taskbar icon (DC3 emblem + white letters; "PX"), `electron/titlebar.js` (same file in SSA2 and dc3-penetration-test), icon source `build/icon.svg` -> `npx electron tools/make-icon.js`.
