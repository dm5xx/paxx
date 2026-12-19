# PowerGenius XL client expectations (OpsLog capture)

What a real client sends and expects, captured with `tools/probe/pgxl-probe.ps1` on the station PC
(127.0.0.1:9008). Raw logs live in `test/fixtures/` (`opslog-pgxl-idle.log`).

## Capture 1: idle (2026-12-19, `test/fixtures/opslog-pgxl-idle.log`)

- OpsLog (amplifier configured as **PowerGenius XL**, address 127.0.0.1, port 9008, no password) connected and
  accepted the probe's banner `V3.9.9\r\n`.
- It then sends **only `status`**, one request every **~235-250 ms** (about 4 per second), sequence numbers
  starting at `C1` and counting up (`C1|status` ... `C19|status`). The line terminator is LF.
- It accepted the replies `R<n>|0|state=STANDBY bandA=20 ... ants=0` (the probe's placeholder key=value line)
  without an error reply or a reconnect and kept polling.
- No other command appeared while nothing was operated on the OpsLog amplifier card: no `setup read`, no
  operate, no fan mode, no interlock, no meter creation. So the command syntax for those is still unknown -
  capture 2 with interaction is needed.
- The capture ends after 19 polls (about 5 s) without `DISCONNECT`/`# done` lines: the probe was stopped early
  (Ctrl+C leaves no footer).

## Capture 2 attempt: OpsLog said "not connected" (2026-12-19)

OpsLog showed the amplifier as **not connected** with the error
`read tcp 127.0.0.1:50950 -> 127.0.0.1:9008 i/o timeout`, so the amplifier card could not be operated.

The capture log of that attempt holds one connection only (`127.0.0.1:50855`, polled `status` 19 times, all
answered), and it ended after ~5 s without a footer. The error names a **different source port (50950)**: so
OpsLog either opened a second connection that the single-client probe never accepted (it sat in the backlog
and timed out), or it reconnected after the first connection / the probe was gone.

The probe was changed to **serve several connections at once** (each with its own banner and line buffer;
log lines now name the client port as `RX <ms> :<port> <line>`). Capture 3 with that version has to show
whether there is a second connection and what OpsLog sends on it (or expects - possibly an unsolicited
`S<n>|...` status stream).

## Reference client: AetherSDR (GPL-3.0, facts only)

Source: `aethersdr/AetherSDR` `src/core/PgxlConnection.cpp` / `.h`, `tests/pgxl_direct_protocol_test.cpp`,
`docs/pgxl-telemetry-source-evidence.md` (read 2026-12-19). A working PGXL client next to OpsLog - same
protocol, more of it visible than in the API document.

- **Handshake**: TCP connect, then **wait for the version line** `V<x.y.z>` (or `V<x.y.z> AUTH` when the
  device asks for authorization). Only after it: send `info`, `setup read` (its sequence number is
  remembered), `status` - then the client counts as connected and starts polling.
- **Polling**: `status` every **250 ms** while receiving, **100 ms** while transmitting; the `state` field of
  the status answers switches the rate. Reconnect attempt every 5 s.
- **Frames**:
  - `R<seq>|<code>|<body>` - `code` `0` = OK; any other code is a refusal with an **empty body**. Codes seen
    on real amplifiers: `50000013` = bad parameter (a `setup` line with a value the amplifier will not take),
    `50000015` = unknown command. An empty body with code `0` is a valid OK without data.
  - `R<seq>|0|info` reply: `serial=10-200/24-0203  version=3.8.9 protocol=1.0 mains=240`.
  - `setup read` reply (same shape as status, matched by its sequence number):
    `ledintens=141 txdelay=16 inactivity-timeout=0` (+ `nickname`).
  - `setup` **write** carries the whole group in one line: `setup fanmode=CONTEST`,
    `setup nickname=PowerGeniusXL meffa=OFF` - that is how a fan mode is set (`STANDARD` / `CONTEST` /
    `BROADCAST`; `meffa` `OFF` / `AUTO` / `STANDBY`). Reply `R<seq>|0|`.
  - `S<n>|...` unsolicited status push, firmware-dependent shape: `S0|state=IDLE fanmode=CONTEST meffa=OFF`,
    `S0|TRANSMIT_A id=39 vac=241 vdd=51.9 state=TRANSMIT_A`, even `S0|state state=TRANSMIT_B ...` (a prefix
    word before the first `key=value`). Clients tolerate it, they poll `status` anyway.
  - `M|<text>` alert (empty text = clear), broadcast to every connected client. Never captured on a PGXL,
    inferred from the same vendor's tuner protocol.
  - **Auth** (WAN, or a greeting with `AUTH`): firmware 3.9.1 expects `code=<authcode>` as command and answers
    `R1|0|Authorized`.
- Telemetry note (FW 3.9.8 capture): the PGXL meter yields about 10 distinct values per second however fast
  it is polled; `fwd`, `swr`, `id`, `temp`, `hltemp`, `vdd`, `vac`, `fanmode`, `meffa` all arrive in the
  `status` reply.

The probe answers `info`, `setup read`, `setup <group>` (fanmode/nickname change its state), `status` and the
configuration reads now; unknown commands still get `R<seq>|0|` (tolerant, a real PGXL would say `50000015`).

## Open (capture 2)

- Operate/standby from the OpsLog amplifier card -> the reply/policy for that command.
- Fan mode selector (Standard / Contest / Broadcast) -> the command and its reply.
- Anything else the card offers and what OpsLog shows from the status fields (which keys does it read, which
  values does it expect for fault display?).
