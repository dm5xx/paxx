# Workflows

| Task | Command | Notes |
|---|---|---|
| Install deps | `npm install` | needs network; Electron binary is downloaded on first `npx electron` / `npm run app` |
| Run server | `npm start` | normal start: `data/config.json` (first start scans the COM ports for SPEs), PGXL on 9008, UI on a free port; `PAXX_PORT`, `PAXX_HOST`, `PAXX_DATA_DIR` |
| Demo without hardware | `PAXX_AMPLIFIER=simulator PAXX_PGXL_PORT=off npm start` | explicit mode: no config file, no scan, no PGXL port |
| Run with the real SPE | `PAXX_AMPLIFIER=serial PAXX_SERIAL_PORT=COM5 npm start` | also `PAXX_AMPLIFIER=none`; start fails when the port cannot be opened |
| PGXL endpoint | on by default in `npm start` (TCP 9008, 127.0.0.1) | `PAXX_PGXL_PORT=off` disables, `PAXX_PGXL_HOST=0.0.0.0` for LAN clients; `createApp({ pgxlPort })` in code |
| Probe the real SPE (read only) | `node tools/spe-probe.js COM7 5` | opens with DTR/RTS low via the serial helper, only sends the STATUS key (0x90), prints the decoded state |
| Raw SPE diagnostic | `node tools/spe-diag.js COM7 [operate] [baud] [gapMs]` | timestamps + hex of every byte, decoded frames; `operate` toggles the OPERATE key twice |
| Build the serial helper | `tools\serial-helper\build.cmd` | csc.exe (.NET Framework 4.x) -> `resources/SerialHelper.exe`; needed after editing `tools/serial-helper/SerialHelper.cs` |
| Probe on the station PC | `tools\probe\spe-probe.cmd -List`, then `tools\probe\spe-probe.cmd COM3 10 > spe-probe.log` | PowerShell, no install needed; writes RX hex lines; copy the folder |
| Decode a probe log | `node tools/spe-replay.js spe-probe.log` | same frame decoder and status parser as the driver |
| Capture an OpsLog PGXL session on the station PC | `tools\probe\pgxl-probe.cmd 120 9008 pgxl-probe.log` | listens on TCP 9008, pretends to be a PGXL (banner V3.9.9, replies R<seq>|0|...), logs RX/TX with ms |
| Run app | `npm run app` | Electron; data in `%APPDATA%/Paxx` |
| Unit tests | `npm test` | node --test + coverage gate + code-index check |
| Fast tests | `npm run test:fast` | no coverage, no index check |
| UI tests | `npm run test:ui` | Playwright (chromium already in %LOCALAPPDATA%\\ms-playwright), server on 3100 with simulator |
| Manual screenshot | `npm run manual` | fresh server on 3102, writes docs/manual/img/panel.png |
| Code index | `python tools/gen_context.py` | regenerate `.claude/context/code-index.md` after adding files/exports |
| Package | `npm run dist` | electron-builder NSIS -> `dist/Paxx-Setup-<ver>.exe` (+ latest.yml, blockmap); rebuilds serialport for Electron; takes ~90 s, run it in the background and poll `dist.log` (command timeout 30 s) |
| Packaged app env | `PAXX_AMPLIFIER`, `PAXX_SERIAL_PORT`, `PAXX_PGXL_PORT` (default 9008), `PAXX_PGXL_HOST` | electron/main.js reads the same variables as src/index.js; without them: simulator + PGXL 9008 |

## Gotchas

- `gh ... 2>&1 | Select-Object` in PowerShell marks stderr output as an error; check `git status -sb` instead.
- Coverage gate fails a file no test loaded at all, and every file below 60 % lines.
- Node's `fetch` cannot send a path with `..`; test path traversal with an encoded `/..%2F...` URL.
- A SpeExpertDriver that is not stopped keeps polling: a failed test that leaves `driver.start()` without
  `stop()` keeps the node test process alive forever (always wrap in try/finally).
- `serialport` 13 installs its N-API binding through a postinstall script that npm 11 blocks by default;
  the prebuilt binding still loads here (`SerialPort.list()` works). No COM ports are attached to this PC
  at the moment (checked 2026-12-19).
