# Progress (resume point after a session/account switch)

## Approved plan (user decisions 2026-12-19)

| Phase | Content | State |
|---|---|---|
| 0 | Knowledge: SPE Programmer's Guide + PGXL API doc in `~/knowledge` (`proto/spe-expert.md`, `proto/powergenius-xl.md`, commit 6d642c1, pushed). OpsLog capture: the user records a session on the other PC and provides the log | done except capture |
| 1 | Repo scaffold: git, package.json, CLAUDE.md, context, stack node-tool, tests green, coverage gate, gen_context, `gh repo create dm5xx/paxx --public` | done (public repo live) |
| 2 | Core: model, capabilities, generic commands, outcomes, AmplifierService, BridgeRouter + tests | done |
| 3 | SPE Expert driver: frame codec, status CSV parser, key table, key sequencer (absolute -> relative keys with read-back), link state machine, simulated SPE amplifier, remote-on (DTR/RTS, line/polarity to measure) | done (remote-on configurable, not verified on hardware) |
| 4 | Local server, HTTP API (/api/v1/state, /commands, SSE), front-panel UI (English, caesar style), Playwright tests, manual chapter + scripted screenshot | partly done (see log); open: config store + migrations, serial/TCP transport + LAN/token, Electron run, settings tab |
| 5 | PGXL LAN emulation: TCP 9008 (banner, C/R/S), command map, status formatter with units, reply policy table, OpsLog replay fixtures, node-red as second client | open |
| 6 | PGXL USB emulation - scope not fixed yet: the user collects information / logs. No USB command channel is documented for the PGXL | open |
| 7 | Extensibility proof: second driver (e.g. OM Power) + second endpoint | open |

## User answers (2026-12-19)

1. PGXL "per USB": unclear, the user will supply information/logs. Start with LAN (9008) only.
2. Emulated PGXL is for clients over 9008 (no FlexRadio client registration planned now).
3. No 2K-FA on this PC; the user has hardware elsewhere (logs/info can be provided).
5. v1 scope: to be confirmed with the front-panel reference (photos/manual figure).
7. Repo `C:\Users\gamer\Documents\PlatformIO\Projects\paxx`, GitHub dm5xx/paxx public, MIT, product name Paxx.
9. OpsLog is not installed on this PC (other machine); the user provides a captured log.
10. OpsLog = acceptance test; HTTP API / node-red also good (not installed; document what the capture shows).
12. PGXL emulation in the LAN without AUTH; WAN login later.
13. Early reply to the PGXL client: reply as soon as the SPE command is accepted, because the SPE reports its
    status late and OpsLog would otherwise time out; if the final outcome is unknown/failed, tell the client
    afterwards that it takes longer / failed (see architecture.md "Early reply"). Implemented as `onAccepted`
    in AmplifierService/BridgeRouter; the reply policy table of the PGXL endpoint (phase 5) uses it.
14. "Send OK first, with an adjustable time": the early OK is sent after a configurable delay
    (`EarlyReplyGate` in core/bridge/EarlyReply.js, `delayMs`; phase 5 config key `earlyReplyDelayMs`).
    A real result that arrives within the delay is answered directly (no fake OK); a late non-success
    after the early OK is reported afterwards.
15. Direct operation and bridging mode run in parallel, no mode switch (asked 2026-12-19): sources `ui`/`http`
    and the PGXL bridge are equal endpoints of the router, all on the same amplifier and state
    (`test/parallel-sources.test.js`). The HTTP API layer (phase 4) binds source name `http` (or `ui` for the
    browser UI), the PGXL endpoint binds `pgxl`.

## Own choices (revert on request)

- Node >= 22, Electron 45, electron-builder 26 + electron-updater 6 (same as superstationautomation2, see
  `~/knowledge/platform/electron-app.md`).
- No UI framework (plain HTML/CSS/JS served from `public/`).
- SSE for live state (instead of WebSocket).
- License MIT (allows reading MIT references: FtlC-ian/expert-amp-server, vu2cpl/macexpert-spe; GPL-3.0 repos
  skurk/ExpertRemote, m0vse/SPEExpertControl are read only).
- No CI; all checks locally before push.
- `serialport` planned for phase 3 (Electron native module rebuild to be checked then).

## Open questions for the user (from the plan)

- Front-panel reference (photos of the 2K-FA front / manual figure) for the UI.
- Remote-on line/polarity of the 2K-FA (DTR/RTS, level or pulse) - measure or SPE manual page.
- v1 scope: operating level only, or SETUP menus too? LCD mirroring (0x6A RCU frames) in v1 or later?
- HTTP API: localhost only or LAN with token?

## Log

- 2026-12-19: phase 0 (knowledge entries, commit 6d642c1), phase 1 scaffold (repo public, 12 tests),
  phase 2 core (model/commands/capabilities/state/conditions, AmplifierService, BridgeRouter, 31 tests, 100 % lines).
  Band code mapping (00=160m .. 11=4m) added to the knowledge entry from FtlC-ian/expert-amp-server (MIT, observed).
  Next: phase 3 SPE Expert driver - frame codec, status CSV parser, key table, key sequencer, simulated amplifier.
- 2026-12-19: phase 3 SPE Expert driver done: keys.js, frames.js (encoder, AmpFrameDecoder with ACK/STATUS/DISPLAY
  and resync, HostFrameDecoder), status.js (67-byte CSV, both layouts, band codes, warnings/alarms), SpeExpertDriver
  (poll, link, echo wait, absolute commands as key sequences with status read-back, tune standby rule, power.off,
  remote-on pulse), SpeSimulator (byte-level). 66 tests, drivers 99 % lines / 92 % branches. Gotcha found: a
  property named `off` on an EventEmitter shadows EventEmitter#off - the simulator flag is `poweredOff`.
- 2026-12-19: user: find PA photos on the net, make an abstraction, UI/UX like caesar, free hand.
  Front panel reference: SPE 2K-FA product photo (spetlc.com/images/clipart/Expert2K-FA-Small.jpg, viewed in
  four crops); other brands' sites refused (404/429), their control sets come from the OpsLog wiki (ACOM,
  Elecraft KPA, OM Power, RF2K-S, PGXL). Abstraction: public/panel.js specs per model (2K-FA, 1.3K-FA, generic);
  keys bound to generic commands or disabled with the reason; LCD with the real cells IN/BAND/ANT/CAT/OUT/SWR/TEMP.
- 2026-12-19: driver/device story on this PC (2K-FA USB = FTDI FT232R, VID_0403 PID_6001): the FTDI VCP
  driver is already installed (ftdibus.inf/ftdiport.inf 2.12.28.0, Provider FTDI; ftdichip.com gives 403 from
  this network, no download needed). "Unbekanntes USB-Gerät (Fehler beim Anfordern einer Gerätebeschreibung)"
  = USB\VID_0000&PID_0002, hardware id USB\DEVICE_DESCRIPTOR_FAILURE -> the device does not even enumerate, no
  driver can match. The FTDI `USB Serial Converter` was stuck in CM_PROB_FAILED_START (code 10); an elevated
  `pnputil /restart-device` did not help, `pnputil /remove-device` + `pnputil /scan-devices` (UAC via
  Start-Process -Verb RunAs, script in %TEMP%) brought COM7 back (Status OK). App then configured itself:
  config.json %APPDATA%\Paxx\data with spe1 COM7 (user clicked Scan + Save; scan API meanwhile raced and
  returned empty because the user's scan held the port). Live round trip OK: operate.set -> accepted, state
  standby/operate/standby, link connected. ~20 s later the FTDI dropped again ("Ein an das System
  angeschlossenes Gerät funktioniert nicht" -> then "access denied" for every open, PnP still OK) - hardware
  side (cable/port/USB board), needs replug; driver now reconnects on its own. Also note: an installed Paxx
  exists at %LOCALAPPDATA%\Programs\paxx (user ran it once, electron-updater active). Driver change: quick
  re-poll after a missed status (missRetryMs 150), "status not answered" only at FAIL_LIMIT.
- 2026-12-19: user replugged the USB cable: Windows shows `USB Serial Converter` in status Error, problem
  code 10 (CM_PROB_FAILED_START), no COM port -> the app was started with `npm run app` (Electron window,
  UI 127.0.0.1, PGXL 9008 listening, zero amplifiers, link disconnected). Change: a first start that finds
  no amplifier writes no config (normalizeConfig only), so the next start scans again; test added; the
  first-start test tolerates a busy 9008 (running Paxx); .gitignore += dist.log, app.log.
- 2026-12-19: user: "Operate gives unknown, the Expert is on COM7 here, test directly". Root cause found on
  real hardware: the Node `serialport` addon (11/12/13, node 24/26, Electron) delivers FTDI answers late and
  split on Windows (status frame only at the next write/on close, or only its 14-byte tail), so echo/status
  waiters timed out -> UNKNOWN; the PowerShell/.NET probe on the same port is clean (30-110 ms). Also the link
  itself is lossy: PS probe lost frame heads in ~1/10 requests and once said "device not functioning", at
  19200 the frames came in 2 chunks. Built: `tools/serial-helper/SerialHelper.cs` -> `resources/SerialHelper.exe`
  (.NET SerialPort, stdin/stdout line protocol TX/DTR/RTS/Q <-> OPENED/RX/ERR/CLOSED, reads by BytesToRead
  polling), `src/adapters/SerialHelperTransport.js` (same port as SerialPortTransport, asarUnpack in
  package.json), App `makeTransport` (helper in real runs, injected SerialPort class in tests), SpeScanner
  rewritten to `probeTransport` + parallel `scanSpePorts({makeTransport, list})`, driver robustness:
  ensureStatus (2 tries, statusTimeout 1000), pressAndRead verify + extra read, poll single-flight, reconnect
  after transport close (reconnectMs 2000), SpeSimulator latencyMs + App simulatorLatencyMs. Verified live on
  COM7: status `,20K,S,...`, OPERATE key echo `AA AA AA 01 0D 0D`, status switches to `O` and back; tests
  129 node + 6 UI green; temporary tools removed.
- 2026-12-19: user: even outside the bridge (direct operation / a future endpoint presenting Paxx as an
  SPE Expert) the answer must come directly as a "fake ready" to be fast; the test is the PGXL -> SPE bridge
  with OpsLog. Built: HTTP `POST /api/v1/commands` early reply - waits at most `runtime.earlyReplyMs`
  (150 ms), then `{ phase: 'accepted', id }`, final outcome as SSE `command` event `{ id, phase, reason }`
  (hub, eventsHandler listens; also sent on the fast path); UI activity chip matches by server id and
  flips accepted -> confirmed/failed; test api.test (earlyReplyMs: 0) + id in responses. Rule for the future
  SPE-facing endpoint recorded in architecture.md. 120 node tests + 6 UI tests green.
- 2026-12-19: user: app must start on the station PC with nothing else to install -> config store + first-run
  auto scan + live settings + two-amplifier (combined) support built:
  ConfigStore (schemaVersion 1, normalize/migrate) + JsonFileStore/MemoryStore; SpeScanner (probePort,
  scanSpePorts); GroupAmplifierService (parallel execute, combined outcomes, aggregated snapshot);
  App normal start = config mode (first run scans COM ports, writes data/config.json, combined when >1,
  PGXL 9008), port open retry every 5 s, runtime.applyConfig live rebuild, hub keeps SSE; ApiRoutes runtime
  based + GET/PUT /api/v1/config + POST /api/v1/scan + amplifiers list in state; SpeExpertDriver.start
  startable again after failed open; electron/index env only as overrides; serve.js explicit simulator;
  UI Settings tab (amp rows, scan, add/remove, combined, PGXL enable/port/host, save & apply).
  Tests: config, scanner, group-amplifier, app-config (first-run scan + config API + retry) -> 119 node tests
  + 6 UI tests green; coverage gates ok. EXE rebuilt with all of it (see above).
- 2026-12-19: user: "is the code Python? make a Qt app exe for Windows, caesar UI/UX". Answer: no - Paxx is
  Node.js + Electron (the web UI / caesar style is already there); the Windows exe comes from
  electron-builder. Built it: `npm run dist` -> dist/Paxx-Setup-0.1.0.exe (123 MB, NSIS, serialport rebuilt
  for Electron 45.8.2 via @electron/rebuild), copied to E:\paxx with latest.yml. electron/main.js now reads
  the same env as src/index.js (PAXX_AMPLIFIER, PAXX_SERIAL_PORT, PAXX_PGXL_PORT default 9008,
  PAXX_PGXL_HOST). Default in the packaged app without env: simulator + PGXL port 9008.
- 2026-12-19: photos of OpsLog's amplifier settings (E:\paxx\paxx-probe\WhatsApp ...jpeg): **two SPE 2K-FA**
  (SPE 2K-FA-1 on COM4, SPE 2K-FA-2 on COM3, 19200 baud, OpsLog says OPERATE toggle + live status only; band/
  power/antenna by the transceiver CAT) and **"Amplificateurs commandes ensemble"** ticked for both (share a
  combiner: ON/OFF/OPERATE act on both, one power bar). Facts in knowledge spe-expert.md. Open: Paxx has one
  amplifier ('spe') today -> needs two-amplifier support (asked the user how: pair/combiner vs two panels vs
  both like OpsLog).
- 2026-12-19: PGXL capture 4 (probe switching state IDLE): 30 s, 120 status, ONE operate=1, no repeats, status
  IDLE right after (fixture opslog-pgxl-operate-ok.log). OpsLog is satisfied with one command + state=IDLE.
- 2026-12-19: **phase 5 built**: endpoints/pgxl/PgxlServer.js + PgxlStatusFormatter.js, App options pgxlPort/
  pgxlHost/pgxlEarlyReplyMs, index env PAXX_PGXL_PORT (default 9008, off) / PAXX_PGXL_HOST, serve.js off.
  Reply rules: status at once; operate=1|0 -> operate.set via EarlyReplyGate (early R|0|, M| alert on late
  or missing confirmation, 50000015 when not supported); info/setup read/ping/config reads; setup writes ->
  50000013; unknown -> 50000015. Tests: pgxl-endpoint, pgxl-endpoint-outcomes, pgxl-replay (3 captured
  sessions replayed against the endpoint). 104 node tests + 5 UI tests green; endpoints coverage 99.2 % lines.
- 2026-12-19: PGXL capture 3 with the multi-connection probe (60 s, one connection :51221, 240 status, 56
  operate=1, 6 operate=0 -> fixture test/fixtures/opslog-pgxl-operate.log). **OpsLog switches with a bare
  `C<seq>|operate=1` / `operate=0`**; R<seq>|0| empty body accepted. OpsLog takes operate from the status
  `state` field (IDLE = operate, STANDBY = standby) and polls status ~150 ms after operate -> probe answered
  STANDBY forever, so the chip stayed orange (user clicked many times). Handshake = banner + status only (no
  info, no setup read). Fan mode selector is NOT on the OpsLog card; no setup command seen. Probe now
  switches state IDLE/STANDBY on operate=1/0 (verified locally); zip copied to E:\paxx and extracted.
  Reply policy for phase 5 written into docs/protocol/pgxl-client-expectations.md.
- 2026-12-19: user: look at AetherSDR (github) for how a PGXL client connects. Read aethersdr/AetherSDR
  PgxlConnection.cpp/.h, tests/pgxl_direct_protocol_test.cpp, docs/pgxl-telemetry-source-evidence.md (GPL-3.0,
  facts only): handshake = wait for V<x.y.z>[ AUTH], then info + setup read + status; poll status 250 ms RX /
  100 ms TX; R<seq>|code|body with 0 = OK, refusal codes 50000013 (bad parameter) / 50000015 (unknown command)
  with empty body; info reply example; setup write carries the whole group (fanmode=CONTEST); S<n>| pushes
  with optional prefix word; M|<text> alert; auth command code=<authcode> -> R1|0|Authorized. Recorded in
  docs/protocol/pgxl-client-expectations.md + knowledge powergenius-xl.md. pgxl-probe now answers info,
  setup read, setup writes (fanmode/nickname state) and status in those formats; verified locally.
- 2026-12-19: PGXL capture 2 attempt: OpsLog amp card said "not connected" with `read tcp 127.0.0.1:50950 ->
  127.0.0.1:9008 i/o timeout`; the log has only the first connection (:50855) -> second connection from
  another source port was never accepted by the single-client probe. pgxl-probe.ps1 rewritten for several
  concurrent connections (per-client banner/buffer, log lines with `:<port>`, 5 ms loop; NC = no delay).
  Verified locally with two concurrent node clients (both got banner + own replies, disconnects logged,
  `# done` footer). README + expectations doc updated; zip repacked. Next: capture 3 with the new probe.
- 2026-12-19: PGXL capture 1 (idle) from E:\paxx\paxx-probe\pgxl-probe.log -> test/fixtures/opslog-pgxl-idle.log,
  findings in docs/protocol/pgxl-client-expectations.md: OpsLog connects to 127.0.0.1:9008, accepts banner
  V3.9.9, polls `C<seq>|status\n` every ~250 ms (19 polls, seq 1..19), accepts our R<seq>|0|key=value replies.
  Nothing else sent in idle -> capture 2 with operate/standby and fan mode interaction is needed.
- 2026-12-19: SPE probe log from the station PC (E:\paxx\paxx-probe\spe-probe.log, COM3): **communication
  works** - 20/20 status frames, checksum ok. Real frame 76 bytes (`AA AA AA 43` + `,20K,S,R,x,1,07,1a,0r,M,
  0000, 0.00, 0.00, 0.0, 0.0, 28, 28, 26,N,N,` + chkLo chkHi + `2C 0D 0A`), latency ~90 ms. Our decoder and
  parser decode it without changes (band 15 m, antenna 1 ATU on, MID, temps 28/28/26, standby). Fixture +
  regression test added; knowledge entry spe-expert.md updated with the verified facts. Next: step 2, PGXL
  capture (pgxl-probe) on the station PC; a write test against the real amp (operate etc.) only on the
  user's go.
- 2026-12-19: user: OpsLog currently drives the Expert over a COM port (so that port is busy while OpsLog
  runs; for the SPE probe disconnect the amp in OpsLog or switch OpsLog's amp to PGXL). Built the portable
  PGXL capture probe: `tools/probe/pgxl-probe.ps1/.cmd` - listens on TCP 9008, banner `V3.9.9\r\n`, parses
  `C<seq>|<cmd>\n` (bare LF, per the node-red client), replies `R<seq>|0|<message>` with placeholder status /
  setup / ifconf / catradio / flexradio data, empty message for unknown commands; logs CONNECT/RX/TX/DISCONNECT
  with ms and writes the log file live. Verified locally with a node TCP client (banner, status, setup read,
  unknown command, disconnect). README section with the OpsLog steps; zip repacked.
- 2026-12-19: user can only carry software to the other PC and send a log back (the SPE is not on this PC).
  Built the portable probe kit: `tools/probe/spe-probe.ps1` + `spe-probe.cmd` (PowerShell, no install, DTR/RTS
  low, STATUS key only, RX hex lines; `-List` shows the COM ports), `tools/probe/README.md`, and
  `tools/spe-replay.js` (RX hex log -> AmpFrameDecoder -> parseStatus/toGenericState; 4 tests). Next: the user
  runs the probe on the station PC and sends spe-probe.log; feed it through spe-replay and fix parser details
  if the real 2K-FA differs (field widths, band codes, warnings).
- 2026-12-19: user: the SPE Expert also hangs on the PC via USB (no COM port was visible when checked:
  `SerialPort.list()` = [] and no PnP ports). Built the serial path anyway: serialport 13, SerialPortTransport
  (8N1 115200, DTR/RTS low on open, setLine for remote-on), App kind 'serial' + serialPath/serialPortClass,
  env PAXX_AMPLIFIER/PAXX_SERIAL_PORT, tools/spe-probe.js (read-only status probe). Tests: fake SerialPort
  incl. driver over the transport to the simulator + App serial wiring. remoteOn stays unconfigured
  (line/polarity of the 2K-FA still not measured -> ON key disabled).
- 2026-12-19: phase 4 part 1: HttpServer body + SSE plumbing, ApiRoutes state/commands/events, App wiring with the
  simulator ('simulator' | 'none'), state dedupe in AmplifierService, public UI (index.html, style.css, app.js,
  panel.js), Playwright ui tests (5) + manual screenshot, docs/manual/index.md. Gotcha: `.key:hover` has higher
  specificity than `.key.is-active` - the active look needs `.is-active:hover` too.
- 2026-12-19: user asked to rebuild; E: (USB stick) was mounted -> fresh 0.3.0 installer
  (dist/Paxx-Setup-0.3.0.exe, 122,986,124 bytes, 20:22:09) copied to E:\paxx\Paxx-Setup-0.3.0.exe
  (+ latest.yml) and Downloads.
- 2026-12-19: user: "everything double except choosing low/mid/high" + new global "Auto operate" button:
  monitor output power; RF seen while the amplifiers are not operating -> wait until the power is gone ->
  switch the amplifier(s) on [operate]. Built: per-amplifier commands (combined members registered in the
  router, BridgeRouter.sendTo, POST /api/v1/commands?amplifier=spe1; Power level tile = one LOW/MID/HIGH row
  per amplifier in Combined mode, tile value shows LOW / HIGH when they differ); core/automation/
  AutoOperate.js (threshold 1 W, holdMs 2000 ms, never during RF, operate.set via the router so Combined
  switches both, status {enabled, armed}); PUT /api/v1/auto-operate, state.autoOperate; UI button
  #btn-auto-operate (green on, orange armed) + status line under the panel; runtime-only switch (survives
  reconfigure via autoOperateWanted, off after restart). Tests: auto-operate (arming, SSB pause, already
  operate, disable), router sendTo, API (?amplifier=, auto-operate), app-config (per-amp power level split
  LOW/HIGH), UI 9 tests. 139 node + 9 UI green. Version 0.3.0.
- 2026-12-19: user: "low/mid/high counts for both amplifiers, the rest then probably per amplifier".
  Confirmed and made visible: member chips now show per-amplifier readings (mode, band, power level,
  output watts, temp); commands still go to both members (a combiner needs identical settings), readings
  come from each amplifier's own status. Manual text updated; version 0.2.2 built
  (dist/Paxx-Setup-0.2.2.exe, 122,983,413 bytes, 19:34:51; Downloads copy, 0.2.1 copy removed; E: still not
  mounted; commit 65ee623).
- 2026-12-19: installer 0.2.1 built after the combined-members change (dist/Paxx-Setup-0.2.1.exe, 122,983,270
  bytes, 19:32; copy in Downloads, 0.2.0 copy removed). Commit 29153fa pushed. E: not mounted.
- 2026-12-19: user: with 2 experts found, should Paxx show both, one PGXL in OpsLog or two? Decision: one
  PGXL = the combined group (matches OpsLog's "Amplificateurs commandes ensemble"; two PGXL entries would be
  two independent amps with diverging states). Paxx now shows both: state payload gets `members` details,
  UI strip `#amp-members` under the panel (chip per amp: name, connected/offline red, mode, temp);
  GroupAmplifierService.capabilities gains manualTune + panelKeys (intersection) so tuner/menu keys stay
  enabled when combined. Tests: app-config (members of two simulated amps), group capabilities, api
  (members null). 132 node + 8 UI green.
- 2026-12-19: version 0.2.0 built for the station PC (user takes the installer by USB): `npm run dist` ->
  `dist/Paxx-Setup-0.2.0.exe` (122,982,762 bytes, 19:20), copy in `%USERPROFILE%\Downloads`; contains the
  serial helper (app.asar.unpacked/resources/SerialHelper.exe), all keys (tuner.step/key.press), the power
  level tile (level-btn), first start without config on an empty scan. E: drive was not mounted at build
  time. Commit 49c980c (version 0.2.0) pushed. Station note: old config with COM3 -> remove that amplifier
  in Settings or delete %APPDATA%\Paxx\data\config.json for a fresh scan.
- 2026-12-19: user needs LOW/MID/HIGH on the Expert (combiner setup); PGXL has no power level; decided:
  keeping it in Paxx is enough (no SPE-over-TCP bridge for now). UI: the "Power level" tile now has direct
  LOW/MID/HIGH buttons (powerlevel.set, current level amber/active, disabled when offline or not in
  capabilities.powerLevels); the panel POWER key still cycles (powerlevel.next). Combined group sends
  powerlevel.set to all members. UI test 8 (level tile sets HIGH/LOW, chip confirmed); manual + docs updated.
- 2026-12-19: user: "bind all keys in the remote-control interface". The SPE protocol keys that had no
  command are now bound: new generic commands `tuner.step {part: l|c, direction: up|down}` (TUNE_L/C_DOWN/UP
  0x05..0x08), `key.press {key: display|cat|left|right|set}` (DISPLAY 0x0C, CAT 0x0E, LEFT 0x0F, RIGHT 0x10,
  SET 0x11); capabilities `manualTune: true`, `panelKeys: [...]` (both models); driver `pressEcho(key,
  reason)` answers ACCEPTED on echo (also used by backlight/powerOff now), UNKNOWN on missing echo; panel.js
  binds all 9 previously disabled keys (only ON stays disabled without remoteOn); commandText for the new
  types; tests: model, capabilities, driver (every key + echo order + no-echo), ui spec 7 tests. 132 node
  tests green. Live the amp was off/unplugged at the end (no FTDI device, COM7 gone since 18:02), so the new
  keys were only exercised in the simulator; SET and L/C were not pressed on the real amp (they change menu /
  stored tuner values).
- 2026-12-19: real 2K-FA on COM7 with a short cable (the 5 m cable was the culprit: descriptor/address
  failure, "device not functioning", COM7 code 10): connected, operate.set confirmed in 84-115 ms (standby <->
  operate), powerlevel.set confirmed, PGXL C1|status -> R1|0|state=IDLE bandA=30 ... vdd=30.7 vac=230
  temp=27. band.step / band.set and antenna.set do nothing: raw test shows the amp ACKs BAND+/BAND- (0x03/
  0x02) but keeps bandCode 04 (30 m) in operate and standby, fast polled; front-panel keys do the same (user
  confirmed) -> the 2K-FA follows the transceiver via CAT / frequency counter (manual ch. 4); Paxx reports
  "unknown - band did not change". Also: installed Paxx in %LOCALAPPDATA%\Programs\paxx (user's own run);
  SPE Term_2K package (Term_2k_USB, CDM20600, ftd2xx.dll) extracted to %USERPROFILE%\spe-term; D2XX test
  while the VCP port was broken: FT_CreateDeviceInfoList = 1, FT_Open = DEVICE_NOT_OPENED (the port driver
  holds the device); pnputil /restart-device on FTDIBUS\...\0000 restored COM7.
- 2026-12-19: user answers on the UI redesign (multi-amplifier): (1+2) the Combiner mode switch keeps
  OPERATE/STANDBY and the power mode in step; (3) yes - the clicked/stepped level wins, in combiner mode
  only; (4) boxes stacked vertically, each headed by model and COM port; (5) one PGXL endpoint for the group
  while combiner mode is on, otherwise one endpoint per amplifier (one port each); (6) conditions/activity
  format ok; (7) `combined` out of the config, one PGXL port per amplifier; prepare for 3-4 amplifiers and
  add RF-KIT (control interface researched, oriented on AetherSDR). Implemented:
  config schemaVersion 2 (migration v1->v2: old pgxl.port to the first amplifier, then +1 each; `combined`
  dropped; kind rfkit-rest with host/httpPort/modifiedServer; pgxlPort per amplifier, 0 = any free port,
  unique check); CombinerSync (core/amp/CombinerSync.js: operate.set + powerlevel.set on every supporting
  amplifier, powerlevel.next = step then absolute set of the resulting level - from the read-back state or
  the capability list - on the others; members without the capability are skipped); runtime switches
  `combiner` and `autoOperate` (both survive a reconfigure, off after restart); PUT /api/v1/combiner;
  /api/v1/state now: default amplifier top-level (unchanged) + `amplifiers` full snapshot each (id, name,
  detail, link, updatedAt, capabilities, state) + `combiner`; `members` gone; PGXL endpoints rebuilt on
  every combiner toggle (one on the first amplifier's port for the group target `combined`, or one per
  amplifier with own source `pgxl-<id>` bound to it; PgxlServer got a `source` option); generic model:
  `error.reset` command, `errorReset` capability, state `faultText` + `frequencyHz`.
  RF-KIT RF2K-S: vendor REST API (RFKIT API 0.9.0, HTTP/JSON 8080, no login; reading = AetherSDR
  src/core/RfkitProtocol.cpp + docs/architecture/rfkit-amplifier-design.md): GET /info,/power,/data,/tuner,
  /antennas,/operate-mode,/operational-interface; PUT /operate-mode, PUT /antennas/active, PUT /tuner
  {tuner_mode:START} (community-modified server only, opt-in `modifiedServer` -> capability tune),
  POST /error/reset. Files: adapters/HttpRestClient.js (plain http, body cap 64 KiB, timeout, no redirects),
  drivers/rfkit/RfkitProtocol.js (codec + helpers), RfkitDriver.js (GET /info handshake, 3 transport
  failures = link down + readings dropped, retry every 2 s, 250 ms poll of /power + /data + one rotating
  control endpoint, one serialized queue, read-back on every write, HTTP errors do not drop the link),
  RfkitSimulator.js (in-memory device + request port for tests/UI). createApp: kinds `rfkit-simulator`,
  option `rfkitClient` for tests. UI rewritten: one view box per amplifier (head = model + port/host, panel,
  hint, own meters incl. LOW/MID/HIGH), Global settings card (Auto operate + Combiner mode) replaces the
  Meters card, Conditions and Activity per amplifier (name prefix), RF-KIT panel spec (ANT 1-4, OPERATE,
  RESET, TUNE opt-in; cells BAND/FREQ/ANT/ATU/OUT/SWR/TEMP), Settings: type select, host/HTTP port/modified
  server checkbox, PGXL port per amplifier, no combined checkbox. Tests: 174 node tests (new:
  combiner-sync, rfkit-protocol, rfkit-driver, rest-client; config/api/app-config/pgxl-endpoint updated),
  9 + 5 Playwright UI tests (new project `multi` with web-tests/serve-multi.js: 2 SPE + 1 RF-KIT), manual
  + screenshot panel-3-amplifiers.png. Own choice (revert on request): with combiner mode on the single
  PGXL endpoint uses the FIRST amplifier's pgxlPort; combiner mode is runtime-only (like auto operate).
- 2026-12-19: version 0.4.0; 
pm test 174/174 green (coverage gates ok, code-index ok), Playwright 16/16 green (ui 9, multi 5, manual 2); installer built (dist/Paxx-Setup-0.4.0.exe, 123,154,736 bytes) and copied to E:\\paxx (with latest.yml) and %USERPROFILE%\\Downloads.

- 2026-12-19: user question/decision after 0.4.0: Combiner mode shall be saved like the other settings (on
  again after the next open), and with it on Paxx shall listen on only ONE PGXL port - answer: the port of
  the FIRST amplifier row (9008 with 9008/9009), the other ports are closed while it is on. Implemented:
  config v2 gained `combiner` (normalize default false; STEPS[1] sets combiner:false - the old `combined`
  synced much more); `runtime.setCombiner` saves the config at once (config mode only, errors logged),
  `start()`/`applyConfig()` read `combiner` back into `combinerWanted`; tests: config defaults/migration,
  app-config (saved, on again after restart, group PGXL endpoint on the FIRST amplifier port with fixed
  free ports 9008/9009-style, second port closed and back after switching off); manual/architecture updated.
  Version 0.4.1.
- 2026-12-19: 0.4.1 built after the combiner-persistence change: 
pm test 176/176 green (one flaky spe-driver timing failure in a parallel run, standalone 3/3 green), Playwright 16/16 green; installer dist/Paxx-Setup-0.4.1.exe (123,154,664 bytes) copied to E:\\paxx (with latest.yml) and %USERPROFILE%\\Downloads. Note: Set-Content -Encoding UTF8 had added a BOM to package.json (electron-builder JSON.parse failed); rewritten without BOM.

- 2026-12-19: README rewritten as a full English manual (what Paxx can do, supported amplifiers, install, first start, app walkthrough per panel, Global settings, settings tab, config.json reference, HTTP API + commands, PGXL bridge, development/code map, troubleshooting, limits, license); both screenshots embedded. Repo checked via GitHub API: dm5xx/paxx is public (MIT, main).

- 2026-12-19: 12 screenshots for README and docs/manual/index.md, all scripted by 
pm run manual (manual project now 9 tests, web-tests/manual.spec.js): panel.png, panel-3-amplifiers.png, spe-panel.png, rfkit-panel.png, rfkit-panel-fault.png, settings-tab.png, settings-tab-combiner.png, activity.png, combiner-mode-on.png, global-settings.png, auto-operate-armed.png, conditions-fault.png. New demo server web-tests/serve-demo.js (ports 3104 clean, 3105 DEMO=fault,rf; own PGXL ports 19008-19010 / 19018-19020): sets the RF-KIT fault text and 60 W forward in standby on the first SPE for the fault and Auto-operate-armed pictures. README + manual embed the images; stale duplicate Meters section in docs/manual/index.md removed. Playwright total 23/23 green.

- 2026-12-19: user asked why an amplifier switched off cannot be switched on again via UI. Cause: SPE has no power-ON command (only 0x0A SWITCH OFF); ON is a remote-on pulse on DTR/RTS, the driver already had it (remoteOn {line, activeLevel, pulseMs}) but config/Settings had no field -> powerOn capability false -> ON greyed out; and the UI disabled every key of an offline box, so ON would have been dead after OFF too. Fix: config field amplifiers[].remoteOn for spe-serial (normalizeRemoteOn; line dtr|rts, activeLevel boolean, pulseMs 10..10000 default 500, null = off; schema stays v2); App.createDriver passes it to SpeExpertDriver; panel ON key has allowOffline (app.js keeps it enabled while offline, onKey allows it, hint 'pulse wakes it'); Settings SPE row: Remote ON checkbox + Line + Active + Pulse ms; demo/multi test servers wire FakeSerialPort.set to the simulator's setLine (spe1 has remoteOn there). Tests: config remote-on validation, app-config power.off -> power.on wake-up (178 node tests green, gates ok), ui-multi test 6 (ON enabled only where configured, stays usable offline, wakes the amp, activity 'Switch on' confirmed; 24 Playwright green); screenshots regenerated (ON active in spe-panel.png, Remote ON fields in settings-tab.png); README/manual/architecture updated; version 0.4.2.
- 2026-12-19: user asked why an amplifier switched off cannot be switched on again via the UI. Cause: the
  SPE protocol has no power-ON command (only 0x0A SWITCH OFF); ON is a remote-on pulse on DTR/RTS. The
  driver already had it (remoteOn {line, activeLevel, pulseMs}) but config/Settings had no field ->
  powerOn capability false -> ON greyed out; and the UI disabled every key of an offline box, so ON would
  have been dead after OFF too. Fix: config field amplifiers[].remoteOn for spe-serial (normalizeRemoteOn;
  line dtr|rts, activeLevel boolean, pulseMs 10..10000 default 500, null = off; schema stays v2);
  App.createDriver passes it to SpeExpertDriver; panel ON key has allowOffline (app.js keeps it enabled
  while offline, onKey allows it, hint "pulse wakes it"); Settings SPE row: Remote ON checkbox + Line +
  Active + Pulse ms; demo/multi test servers wire FakeSerialPort.set to the simulator setLine (spe1 has
  remoteOn). Tests: config remote-on validation, app-config power.off -> power.on wake-up (178 node tests
  green, gates ok), ui-multi test 6 (ON enabled only where configured, stays usable offline, wakes the
  amplifier, activity "Switch on" confirmed; 24 Playwright green); screenshots regenerated (ON active in
  spe-panel.png, Remote ON fields in settings-tab.png); README/manual/architecture updated; version 0.4.2.
- 2026-12-19: installer dist/Paxx-Setup-0.4.2.exe (123,615,128 bytes; includes docs/manual/img screenshots via build files) copied to %USERPROFILE%\\Downloads; E:\\paxx was not mounted at that moment (drive E: not found) - copy E:\\paxx\\Paxx-Setup-0.4.2.exe + latest.yml when it is back.

- 2026-12-19: USB stick back: E:\\paxx\\Paxx-Setup-0.4.2.exe + latest.yml copied from dist and verified (sha512 and size match dist and latest.yml; version 0.4.2). Paxx-Setup-0.4.1.exe is still on the stick (left in place).

- 2026-12-19: user tried 0.4.2 with the amplifiers off: ON greyed out, box "unknown", expects ON to work when
  amplifiers are in Settings and OPERATE to wake an off amplifier and then switch to operate. Found the
  exact SPE power-on sequence in AetherSDR's spe-expert-amplifier-design.md (§4, carried verbatim from a
  field-proven reference app, bench-checked there on a real 1.5K-FA): DTR on 100 ms, DTR off + RTS on
  1000 ms, DTR on + RTS off (RTS carries the 1 s power pulse; DTR-high idle is harmless) - the 0.4.2
  single-line configurable pulse was a guess and wrong. Implemented: remoteOn is now a boolean per SPE amp,
  default true (0.4.2 null/object configs become true), false hides ON; SpeExpertDriver.powerOn sends the
  standard sequence (powerOnLeadMs 100 / powerOnPulseMs 1000, overridable in tests); setOperate wakes a
  silent amplifier with powerOn() first, then switches to operate (so UI OPERATE, HTTP operate.set and the
  PGXL bridge's operate=1 wake an off amp); SpeSimulator wakes when RTS falls with DTR high and remoteOn
  true; panel OPERATE key allowOffline predicate (c) => c.powerOn, allowOffline supports flag or predicate;
  Settings SPE row: only the Remote ON checkbox (line/level/pulse fields removed); explicit simulator run
  has remoteOn true. Tests: spe-driver-power (+ operate wake-up, no-remote-on reason; sequence end lines),
  app-config (wake after OFF, remoteOn false -> not-supported), config (boolean rules), api (powerOn true;
  unsupported example now band.set 4 m), serial-transport (final DTR high/RTS low), ui.spec ON enabled,
  ui-multi test 6 extended (OPERATE wakes). 180 node tests, 24 Playwright green; screenshots regenerated.
  README/manual/architecture updated. Version 0.4.3.
- 2026-12-19: installer dist/Paxx-Setup-0.4.3.exe (123,607,553 bytes) copied to %USERPROFILE%\\Downloads; E:\\paxx was not mounted at build time (stick not present) - copy E:\\paxx\\Paxx-Setup-0.4.3.exe + latest.yml when it is back.

- 2026-12-19: USB stick back: E:\\paxx\\Paxx-Setup-0.4.3.exe + latest.yml copied and verified (sha512 and size match dist and latest.yml; version 0.4.3). Old 0.4.1/0.4.2 installers still on the stick (not touched).

- 2026-12-19: user: with combiner mode on, ON on one amplifier must switch the second on too (and the
  functionality must all be reachable via HTTP API; build an extensive README with screenshots). Done:
  CombinerSync SYNCED_TYPES now also contains power.on and power.off (capabilities respected: RF-KIT has no
  power switch, an SPE with remoteOn false is skipped for power.on); tests: combiner-sync (power.off/on
  reach supporting amplifiers, addressed non-supporting target gets its own refusal), app-config (combiner
  on: power.off on spe1 switches both simulators off, power.on on spe1 wakes both - standard sequence on
  both line sets). Answered the API question: every UI action maps to an endpoint (state/events, commands,
  auto-operate, combiner, config GET/PUT, scan); README got a Table of contents, a Combiner 'power on/off
  together' bullet and a new section 'Everything the UI does is in the API' (mapping table), test counts
  updated (182 node, 24 Playwright); screenshots regenerated (12 files). Version 0.4.4.
- 2026-12-19: installer dist/Paxx-Setup-0.4.4.exe (123,609,001 bytes) copied to %USERPROFILE%\\Downloads; E:\\paxx was not mounted at build time (stick pulled) - copy E:\\paxx\\Paxx-Setup-0.4.4.exe + latest.yml when it is back.

- 2026-12-19: user asked whether the manual screenshots are meaningful ("aussagekraeftig"). The existing 12
  all showed standby / zero meters. Added an operating demo scenario and three live screenshots:
  web-tests/serve-demo.js DEMO=operating puts both SPE simulators (COM3/COM4) in operate, transmitting on 20 m
  at HIGH power level (tx 'T', watts 850/820, swrAtu 1.12/1.18, swrAntenna 1.25/1.30, volts 48.2/48.0,
  amps 21.4/21.0, temps 41/38/35 and 42/39/36) and the RF-KIT state in OPERATE transmitting (forward 600,
  reflected 24, swr 1.3, 38.5 C, 48.2 V, 21.4 A, 20 m, 14.2 MHz); config combiner true, so the page shows
  Combiner mode on. New manual server 3106 (playwright.config.js, PGXL base 19028); manual.spec test 10
  asserts Transmit in the SPE LCD, 850 W / 1.25 / 820 W / 600 W, TX LED on, combiner active, and writes
  panel-3-amplifiers-operating.png (full page), spe-panel-operating.png, rfkit-panel-operating.png
  (15 screenshots total). README + docs/manual/index.md embed the three live shots (Using the app, SPE box,
  RF-KIT box) and list them in the screenshot tables. 182 node tests and 25 Playwright tests green (single 9,
  multi 6, manual 10), gates ok. Version 0.4.5; installer dist/Paxx-Setup-0.4.5.exe (123,971,113 bytes, sha512
  verified against latest.yml) copied to %USERPROFILE%\\Downloads; E: was not mounted - copy to E:\\paxx later.
  Gotcha: a background `start-process cmd /c` build dies when the calling tool call hits its 30 s timeout;
  keep the sleep in one call at <= 22 s.


