# Architecture (hand-written, kept current)

Plan and decisions: `progress.md` (binding, user decisions 2026-12-19). This file describes the design and what exists.

## Layers (dependency inversion)

```
public/ (panel UI)  <-REST /api/v1 + SSE->  src/server (HttpServer, Router, ApiRoutes, LiveHub)
src/app/App.js      composition root - the only place with `new Adapter`
src/core/           pure logic, no I/O: model/ (AmplifierState, Capabilities, GenericCommand, CommandResult),
                    amp/ (AmplifierService: state cache, command queue, poll scheduling, link state),
                    bridge/ (BridgeRouter: sources -> amplifier targets, capability check), ports.js
src/drivers/        amplifier protocols behind the IAmplifierDriver port: spe-expert/ (frame codec, status CSV
                    parser, key sequencer, driver, remote-on), later om-power/, power-genius/
src/endpoints/      exposed protocols behind their own ports: pgxl/ (TCP 9008 server, command map, status
                    formatter, reply policy, UDP discovery), later others
src/adapters/       I/O: SerialPortTransport, TcpClientTransport, JsonFileStore, clock/timer
electron/main.js    Electron shell: starts the server in the main process, window loads http://127.0.0.1:<port>
```

## Terms

- **Driver**: codec + state machine for one amplifier family, normalised to the generic model (state, capabilities,
  commands, outcomes).
- **Endpoint**: a protocol Paxx offers to other programs (HTTP API, PGXL emulation).
- **BridgeRouter**: connects command sources (UI, HTTP, each endpoint) to amplifier targets and fans state events
  out to all subscribers. Capabilities are checked before a command is sent; unsupported = an honest refusal.
- **Outcome phases**: `accepted` -> `confirmed` (state read back from the amplifier) | `unknown` | `failed` |
  `not-supported`. Endpoints decide per command which phase triggers their protocol reply (reply policy table).

## Protocol facts (from ~/knowledge/proto/spe-expert.md and powergenius-xl.md)

- SPE: `55 55 55 CNT DATA CHK` host->amp, `AA AA AA ...` amp->host. Keys are relative (BAND +/-, ANTENNA next,
  OPERATE toggle, ...). ACK only echoes the key; the truth is the 67-byte CSV status (`90` request):
  ID, S/O, R/T, bank, input, band 00=160m..10=6m, TX ant, RX ant, power level L/M/H, watts, SWR ATU, SWR ANT,
  V, I, temp upper/lower/combiner, warning letter, alarm letter. No ON command: on/off uses remote-on lines.
- PGXL: TCP 9008; banner `V<a.b.c>`; `C<seq>|<cmd><CR>` -> `R<seq>|<hex>|<message>` (0 = OK);
  async `S<0>|key=value ...`. Status units: fwd dBm, swr = return loss dB (negative), temp C, id A, vdd/vac V.
  OpsLog (acceptance client): PGXL brand over direct TCP, operate/standby, fault display, fan mode
  Standard/Contest/Broadcast.

## Runtime model

- Server binds 127.0.0.1 by default (`PAXX_HOST`, `PAXX_PORT` for the standalone entry).
- Electron: data dir `%APPDATA%/Paxx/data`; standalone: `PAXX_DATA_DIR` or `./data`.

## Persistence

- `config.json` with `schemaVersion` + migration steps (added in phase 4; newer schema than the software = refuse).

## What exists (phase 1)

- `src/server`: HttpServer (API + static files from `public/`), Router, ApiRoutes with only `/api/v1/health`.
- `src/app/App.js`: createApp -> start/close. `src/index.js` standalone entry, `electron/main.js` shell.
- Tests: `test/health.test.js`, `test/http-server.test.js`; coverage gate `tools/coverage-gate.js`;
  code index `tools/gen_context.py`.
