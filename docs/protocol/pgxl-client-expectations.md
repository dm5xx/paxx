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

## Open (capture 2)

- Operate/standby from the OpsLog amplifier card -> the reply/policy for that command.
- Fan mode selector (Standard / Contest / Broadcast) -> the command and its reply.
- Anything else the card offers and what OpsLog shows from the status fields (which keys does it read, which
  values does it expect for fault display?).
