# Paxx manual

Paxx controls a linear amplifier. It shows a panel modelled on the amplifier's own front panel, shows the
live values and lets you press the amplifier's keys from the computer. The same commands are also available
through the HTTP API (`/api/v1/...`) and, later, through the emulated PowerGenius XL port - direct use and
bridging run at the same time.

## The front panel

![Front panel](img/panel.png)

The panel is drawn from the amplifier that answered: an SPE Expert 2K-FA (or 1.3K-FA) gets the layout of the
real front panel, any other amplifier gets the generic panel with the same controls. A key that the
connected amplifier cannot do is greyed out - its tooltip says why ("not supported by this amplifier"; ON
stays grey while no remote-on line is configured). All keys of the SPE protocol are bound: the manual tuner
keys L/C (`tuner.step`) and the menu keys DISPLAY, CAT, LEFT, RIGHT and SET (`key.press`). Their effect is
only on the amplifier's own display, so Paxx reports them as **accepted** (the key echo is the proof) - the
status string has no field for them.

**The display (middle).** Like the amplifier's LCD: brand and model on top, the mode in the middle
(Standby, Operate or Transmit) and the status cells below - input, band, antenna, CAT, output power, SWR at
the antenna and the PA temperature. A cell shows `-` when the amplifier does not report that value.

**The left keys (Fully automatic).** INPUT and ANT step to the next input port and antenna port.
BAND - and BAND + move one band down or up (the amplifier ignores them while its band follows the
transceiver over CAT - Paxx then reports "unknown outcome - band did not change"). L -/L + and C -/C +
adjust the tuner manually. TUNE starts the antenna tuner.

**The right keys (Linear amplifier).** POWER steps through the power levels. DISPLAY, CAT, the menu arrows
and SET press the amplifier's own keys (their effect is on its display). ON switches the amplifier on
(a remote-on pulse on the control line, when configured) and OFF switches it off. OPERATE toggles between
standby and operate; the key is green while the amplifier is in operate.

**The LEDs.** ON is lit while the amplifier answers, OP while it is in operate, TX while it transmits.

**TUNE needs two clicks.** Tuning changes the antenna match and has operational consequences, so the first
click only arms the key (the hint under the panel says so) and the second click within three seconds sends
it. TUNE only works while the amplifier is in standby; if it is in operate, the command is refused and the
activity list says "TUNE needs the amplifier in STANDBY".

## Meters

Forward power, SWR at the antenna and behind the ATU, the PA temperatures (upper, lower, combiner),
supply voltage and current, and the power level. Blue tiles are RF values, amber tiles are supply and
temperature values.

The **Power level** tile has three buttons **LOW / MID / HIGH**: one click sets that level directly
(`powerlevel.set`), the current level is highlighted amber. A level the amplifier does not offer is
greyed out. The POWER key of the panel steps through the levels one by one.

With amplifiers in **Combined** mode the tile shows **one row per amplifier**: the power level is the one
setting chosen per amplifier (`POST /api/v1/commands?amplifier=<id>`, e.g. `spe1`); every other command
(operate, band, antenna, input, TUNE, keys) goes to both. The tile value shows the levels of both, e.g.
`LOW / HIGH` when they differ.

## Auto operate

The **Auto operate** button under the panel is a global helper. While it is on (green), Paxx watches the
output power the amplifier reports:

- RF appears while the amplifier is **not in operate** (standby - the exciter passes through) - Paxx
  remembers that ("armed": the button turns orange and the line next to it says "waiting for the power to
  end"). It never switches while RF is present.
- The power stays away for two seconds (longer than an SSB speech pause) - Paxx switches the amplifier to
  operate (`operate.set`); with **Combined** every amplifier together.
- An amplifier that already operates is left alone; switching the button off forgets a pending trigger.

The switch lives in the running app (it is not written to `config.json`, so it starts off again after a
restart). API: `PUT /api/v1/auto-operate` with `{"enabled": true}` or `false`; `/api/v1/state` reports
`autoOperate: { enabled, armed }`.

## Conditions

The amplifier's warnings and alarms in plain words (for example "Overheating", "SWR at the antenna"). While
nothing is wrong it says "No warnings, no alarms." On the right: the link state and when the state was
updated last.

## Activity

Every key you press appears here with its outcome:

- **confirmed** - the amplifier reported the result back.
- **accepted** - either the amplifier echoed the key and the status string has no field to prove the result
  (TUNE, backlight, switch off), or the answer came first as an early OK because the amplifier needs a moment
  (key sequence + status read-back); the chip then flips to the real outcome a moment later. The HTTP API
  does the same: `POST /api/v1/commands` answers `accepted` after 150 ms at the latest and sends the real
  outcome as an SSE `command` event.
- **unknown outcome** - the command was sent but no proof came back (lost echo or missing status). Check the
  amplifier; Paxx never repeats a key on its own.
- **failed** - refused, with the reason (for example the standby rule of TUNE).
- **not supported** - the connected amplifier has no such function.

## The live pill

"live" (green) means the page is connected to the event stream of Paxx and updates by itself; "offline"
means the connection to Paxx is gone and the page reconnects on its own.

## The PowerGenius XL bridge (e.g. OpsLog)

Paxx also answers on TCP port 9008 as a PowerGenius XL, so a station program that speaks PGXL (OpsLog,
AetherSDR, the vendor utility) can drive the amplifier through Paxx. Both run at the same time: the panel
and the HTTP API on one side, the PGXL port on the other - there is no mode switch.

- The client gets the banner `V3.9.9` and polls `status`; Paxx answers with the live values of the
  amplifier (state, band, forward power in dBm, SWR as return loss, current, voltage, temperatures).
- `operate=1` / `operate=0` (the command OpsLog sends for its **Operate** / **Standby** controls) becomes
  the amplifier's standby/operate switch. The OK goes out at once; if the amplifier does not confirm, a
  late alert `M|PAXX: operate ... not confirmed (...)` follows and the next status shows the real state.
- `info`, `setup read`, `ping` and the configuration reads are answered; `setup` writes (fan mode, nickname)
  are refused, because the SPE driver cannot set them - unknown commands too, each with the PGXL error code.
- `PAXX_PGXL_PORT=off` switches the port off, `PAXX_PGXL_HOST=0.0.0.0` opens it for other computers in the
  LAN (default: only this computer, `127.0.0.1`).

## First start and Settings

Paxx finds its amplifiers by itself. On the first start it looks at the serial ports of the computer (each
port is opened briefly with DTR/RTS low and asked for its status; only an SPE Expert answers), puts what it
finds into the list of amplifiers and saves that in `config.json` in the data folder (`%APPDATA%\Paxx\data`
for the installed app, `data` next to the sources for `npm start`). Every start after that uses the saved
configuration. If nothing is found (amplifier off, cable out, USB port in an error state), Paxx saves
nothing and scans again on the next start; the Settings tab can also scan and save at any time. An amplifier that is switched off or a port that is busy does not stop Paxx: the window
opens, the amplifier shows as offline, and Paxx retries the port every five seconds.

The **Settings** tab (next to Panel in the top bar) shows the configuration:

- **Amplifiers** - one row per amplifier with name, COM port and model (Expert 2K-FA / 1.3K-FA).
  **Scan serial ports** looks for SPE amplifiers again and adds new ones; **+ Add amplifier** adds a row by
  hand (pick the COM port in the row); **Remove** deletes one.
- **Combined** - tick it when the amplifiers share one combiner (like OpsLog's "Amplificateurs commandés
  ensemble"): standby/operate, power level and on/off then act on all of them at once and the panel shows
  one combined view (output power and current added up, temperatures the hottest reading). Under the panel
  one chip per amplifier shows its own readings - name, connected/offline (red), mode, band, power level,
  output power and PA temperature - so an amplifier that dropped out or stands on another band or level is
  visible at once. All commands go to both amplifiers (a combiner needs identical settings) - except the
  power level, which is chosen per amplifier (see Meters); the readings come from each amplifier's own
  status. To OpsLog (PowerGenius XL) the group appears as **one** amplifier; that is the same idea as
  OpsLog's own "commanded together" switch.
- **PowerGenius XL endpoint** - the TCP port for OpsLog and other PGXL clients (default 9008; `enabled`
  switches it off). Listen address `127.0.0.1` = this computer only, `0.0.0.0` = other computers in the LAN
  may connect. The line above the blocks says whether the endpoint is listening.
- **Save & apply** writes `config.json` and starts the amplifiers and the endpoint with the new setup right
  away - the window does not need a restart.

## Screenshots

The picture above is produced by a script, not by hand: `npm run manual` starts a fresh Paxx with the
simulated SPE 2K-FA, switches it to operate and writes `docs/manual/img/panel.png`.
