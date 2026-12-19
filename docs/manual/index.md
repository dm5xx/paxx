# Paxx manual

Paxx controls linear amplifiers: SPE Expert (1.3K-FA / 2K-FA on a serial port) and RF-KIT RF2K-S (over its
REST API in the network). Every amplifier found gets its own **view box** on the Panel page - its front
panel, a hint line and its meters. The same commands are also available through the HTTP API
(`/api/v1/...`) and through the emulated PowerGenius XL endpoints - direct use and bridging run at the same
time.

## The view boxes

![Front panel](img/panel.png)

Three amplifiers transmitting (two SPE Expert 2K-FA and an RF-KIT RF2K-S, 20 m, HIGH, Combiner mode on):

![Three amplifiers transmitting: live meters, TX LEDs, Combiner mode on](img/panel-3-amplifiers-operating.png)

Each amplifier has its own card: the head names the **model** and the **port or network address**
(`COM3`, `192.168.1.50:8080`); below it the panel of that amplifier, a hint line for clicks that need a
second click and its own meters. With several amplifiers the boxes are stacked vertically. The top bar
shows the model for a single amplifier, and "3 amplifiers" (with how many are connected) for several.

### SPE Expert 1.3K-FA / 2K-FA

![SPE Expert 2K-FA view box: head with model and COM port, front panel, meters](img/spe-panel.png)

The same box while transmitting (850 W, SWR 1.25, 41 °C, TX LED and OPERATE lit):

![SPE Expert 2K-FA box while transmitting](img/spe-panel-operating.png)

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
and SET press the amplifier's own keys (their effect is on its display). OFF switches the amplifier off.
ON wakes it again: the SPE protocol has no power-ON command, the Expert powers on through a pulse on the
serial control lines, and Paxx sends the standard sequence (DTR on 100 ms, DTR off + RTS on 1000 ms, DTR on
+ RTS off). It is on by default - **Remote ON** in the amplifier's Settings row; untick it to grey the ON
key out. After OFF the amplifier is silent (the box shows offline, the other keys are greyed out) and ON
and OPERATE stay usable: OPERATE wakes the amplifier first and then switches it to operate (the same works
through the HTTP API and the PGXL bridge's `operate=1`).
OPERATE toggles between
standby and operate; the key is green while the amplifier is in operate.

**The LEDs.** ON is lit while the amplifier answers, OP while it is in operate, TX while it transmits.

**TUNE needs two clicks.** Tuning changes the antenna match and has operational consequences, so the first
click only arms the key (the hint line of the box says so) and the second click within three seconds sends
it. TUNE only works while the amplifier is in standby; if it is in operate, the command is refused and the
activity list says "TUNE needs the amplifier in STANDBY".

### RF-KIT RF2K-S

![RF-KIT RF2K-S view box: ANT 1-4, band, frequency, ATU state, controls](img/rfkit-panel.png)

The RF-KIT box while transmitting (600 W, SWR 1.30, 38.5 °C):

![RF-KIT RF2K-S box while transmitting](img/rfkit-panel-operating.png)

The RF-KIT is reached over its REST API (vendor document "RFKIT API 0.9.0", default HTTP port 8080, no
login; the reading follows AetherSDR's RF-KIT applet). Its panel shows band, frequency, the active
antenna, the ATU state, output power, SWR at the antenna and the temperature.

- **ANT 1 - ANT 4** select an internal antenna (`antenna.set`); the amplifier refuses with 409 when it
  cannot switch right now, and Paxx reports that as failed with the amplifier's words.
- **OPERATE** toggles standby / operate (`operate.set`), verified by reading the mode back.
- **RESET** clears the amplifier's error state (`error.reset`, two clicks). The amplifier's own error text
  appears in Conditions and the key is highlighted while a fault stands:

  ![RF-KIT with a fault: RESET highlighted, TUNE greyed out](img/rfkit-panel-fault.png)
- **TUNE** exists only on an amplifier whose REST server was modified (community change; not in the vendor
  document) to accept `PUT /tuner {"tuner_mode":"START"}`. Tick **modified REST server (TUNE)** in
  Settings if yours is one; a stock amplifier answers 405 and the activity says so. The key stays grey
  otherwise - Paxx never probes for the route.

The RF-KIT follows the transceiver (the API has no band command), has no power levels, no power switch and
no input selection - those keys are greyed out and its power level tile shows `-`. The amplifier is polled
every 250 ms (`/power` and `/data`, plus one control endpoint per tick). Three failed requests in a row
mark the link offline and **drop the readings** (they show `-`, never an old value); Paxx retries every two
seconds until the amplifier answers again. A plain HTTP error status is the amplifier answering, so it
does not drop the link.

## Meters

Each box carries its own meters (the former Meters card is gone): forward power, SWR at the antenna and
behind the ATU, the PA temperatures (upper, lower, combiner), supply voltage and current, and the power
level. Blue tiles are RF values, amber tiles are supply and temperature values.

The **Power level** tile has three buttons **LOW / MID / HIGH**: one click sets that level directly
(`powerlevel.set`), the current level is highlighted amber. A level the amplifier does not offer is
greyed out (an RF-KIT has none). The POWER key of the panel steps through the levels one by one.

## Global settings

Below the boxes, the **Global settings** card holds the two switches that act on every amplifier.

![Global settings: Auto operate and Combiner mode on](img/global-settings.png)

### Auto operate

The **Auto operate** button is a global helper. While it is on (green), Paxx watches the output power the
first amplifier (the default target) reports:

- RF appears while the amplifier is **not in operate** (standby - the exciter passes through) - Paxx
  remembers that ("armed": the button turns orange and the line next to it says "waiting for the power to
  end"). It never switches while RF is present.
- The power stays away for two seconds (longer than an SSB speech pause) - Paxx switches the amplifier to
  operate (`operate.set`); with **Combiner mode** on, every amplifier together.
- An amplifier that already operates is left alone; switching the button off forgets a pending trigger.

The switch lives in the running app (it is not written to `config.json`, so it starts off again after a
restart). API: `PUT /api/v1/auto-operate` with `{"enabled": true}` or `false`; `/api/v1/state` reports
`autoOperate: { enabled, armed }`.

![Auto operate armed: 60 W forward in standby, waiting for the power to end](img/auto-operate-armed.png)

### Combiner mode

For amplifiers that feed one antenna through a combiner (two or more amplifiers; the button is greyed out
with a single one). While it is on (green):

- **Operate / standby together**: `operate.set` on one amplifier switches every amplifier.
- **Power on/off together**: ON wakes every amplifier (each SPE gets its own remote-on pulse), OFF switches
  every amplifier off; OPERATE on an off amplifier wakes all of them and switches them to operate.
- **Power level together**: a level clicked in one box is set on every amplifier that has power levels
  (`powerlevel.set`) - the clicked level wins. The POWER key of one panel steps that amplifier and then
  sets the others to the level it reached (`powerlevel.set`).
- Everything else - band, antenna, input, TUNE, the panel keys - stays on the amplifier whose box you use.

Amplifiers that cannot take a command are skipped, not counted as failures: a mixed rig with an RF-KIT has
operate in step on all, while a power level click sets the SPE amplifiers only.

The PowerGenius XL side follows the same switch: with combiner mode on there is **one** PGXL endpoint for
the whole group - on the **first amplifier's port** (with 9008 in the first row and 9009 in the second,
9008 serves the group and 9009 is closed until combiner mode is switched off again) - its status adds
output power and current up, shows the hottest temperature and `operate=1|0` switches every amplifier;
with it off every amplifier has its **own** PGXL endpoint on its own port. The line "PGXL endpoints" in
the Settings tab names the target: `127.0.0.1:9008 (combiner)` while combiner mode is on.

The switch is **saved in `config.json`** like the amplifier and PGXL settings: the button writes the
config at once, so combiner mode is on again after a restart (the Settings form carries the switch, so
Save & apply keeps it as it is). API: `PUT /api/v1/combiner` with `{"enabled": true}` or `false`;
`/api/v1/state` reports `combiner: { enabled }`. Auto operate is different: it is a one-session helper and
starts off again after a restart.

![Combiner mode on: all three amplifiers in operate, both SPE on HIGH power level](img/combiner-mode-on.png)

## Conditions

One line per amplifier: its name with port or host, then its warnings and alarms in plain words (for
example "Overheating", "SWR at the antenna"; an RF-KIT fault shows the amplifier's own error text). While
nothing is wrong the line says "no warnings, no alarms". On the right: how many amplifiers and when the
state was updated last. An offline amplifier's name is red.

![Conditions: one line per amplifier; the RF-KIT reports High SWR](img/conditions-fault.png)

## Activity

Every key you press appears here - prefixed with the amplifier it went to, e.g. `SPE 2K-FA (COM3) · Operate`
- with its outcome:

![Activity: confirmed, accepted (with the reason) and failed entries](img/activity.png)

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

Paxx also answers as a PowerGenius XL on TCP, so a station program that speaks PGXL (OpsLog, AetherSDR, the
vendor utility) can drive the amplifiers through Paxx. Both run at the same time: the panel and the HTTP
API on one side, the PGXL ports on the other - there is no mode switch.

- **Every amplifier has its own endpoint and port** (see Settings; 9008 for the first, 9009 for the second
  ...). Its `status` answers with that amplifier's live values (state, band, forward power in dBm, SWR as
  return loss, current, voltage, temperatures) and `operate=1|0` switches that amplifier only.
- **With Combiner mode on there is one endpoint** for the whole group, on the port of the first amplifier:
  `status` combines the group (output power and current added up, the hottest temperature) and
  `operate=1|0` switches every amplifier.
- The client gets the banner `V3.9.9` and polls `status`. `operate=1` / `operate=0` (the command OpsLog
  sends for its **Operate** / **Standby** controls) becomes the amplifier's standby/operate switch. The OK
  goes out at once; if the amplifier does not confirm, a late alert
  `M|PAXX: operate ... not confirmed (...)` follows and the next status shows the real state.
- `info`, `setup read`, `ping` and the configuration reads are answered; `setup` writes (fan mode, nickname)
  are refused, because the driver cannot set them - unknown commands too, each with the PGXL error code.
- `PAXX_PGXL_PORT=off` switches the endpoint off in an explicit run, `PAXX_PGXL_HOST=0.0.0.0` opens it for
  other computers in the LAN (default: only this computer, `127.0.0.1`). In the normal start `enabled` and
  the listen address come from Settings and each port from the amplifier's own row.

## First start and Settings

Paxx finds its amplifiers by itself. On the first start it looks at the serial ports of the computer (each
port is opened briefly with DTR/RTS low and asked for its status; only an SPE Expert answers), puts what it
finds into the list of amplifiers - each with its own PowerGenius XL port (9008, 9009, ...) - and saves that
in `config.json` in the data folder (`%APPDATA%\Paxx\data` for the installed app, `data` next to the
sources for `npm start`). Every start after that uses the saved configuration. If nothing is found
(amplifier off, cable out, USB port in an error state), Paxx saves nothing and scans again on the next
start; the Settings tab can also scan and save at any time. An amplifier that is switched off or a port that
is busy does not stop Paxx: the window opens, the amplifier shows as offline, and Paxx retries the port
every five seconds. An RF-KIT amplifier is added by hand (its network address); Paxx keeps retrying the
address every two seconds while it does not answer.

The **Settings** tab (next to Panel in the top bar) shows the configuration:

- **Amplifiers** - one row per amplifier with **Name**, **Type** (*SPE Expert (serial, COM port)* or
  *RF-KIT (REST API, network)*), the connection of that type and its **PGXL port**:
  - SPE Expert: COM port and model (Expert 2K-FA / 1.3K-FA), and **Remote ON** (ticked by default: the ON
    key and the OPERATE wake-up send the standard SPE power-on pulse on the control lines; untick it to
    grey the ON key out);
  - RF-KIT: host (IP address or host name), HTTP port (default 8080) and the checkbox *modified REST server
    (TUNE)* (see the RF-KIT panel above).

  **Scan serial ports** looks for SPE amplifiers again and adds new ones; **+ Add amplifier** adds a row by
  hand (switch its type to RF-KIT for a network amplifier); **Remove** deletes one.
- **PowerGenius XL endpoints** - `enabled` switches them off, the listen address `127.0.0.1` means this
  computer only and `0.0.0.0` lets other computers in the LAN connect. The ports are in the amplifier rows
  (see above: one port per amplifier, or the first amplifier's port for the whole group while Combiner
  mode is on). The line above the blocks says which endpoints are listening.
- **Save & apply** writes `config.json` and starts the amplifiers and the endpoints with the new setup right
  away - the window does not need a restart. The two global switches (Auto operate, Combiner mode) stay as
  they are while saving.

![Settings tab: three amplifiers (SPE serial, RF-KIT network, SPE serial) with their own PGXL ports](img/settings-tab.png)

With Combiner mode on, the endpoints line names the single group endpoint:

![Settings tab with Combiner mode on: one PGXL endpoint for the group](img/settings-tab-combiner.png)

## Screenshots

All pictures are produced by a script, not by hand: `npm run manual` (Playwright, `web-tests/manual.spec.js`)
starts a fresh Paxx with the simulated SPE 2K-FA, switches it to operate (`panel.png`), and runs the demo
server `web-tests/serve-demo.js` with three simulated amplifiers (two SPE, one RF-KIT) for the rest - clean,
with an RF-KIT fault and RF in standby (`DEMO=fault,rf`) and in the operating state (`DEMO=operating`, all
three transmitting, Combiner mode on):

| File | Shows |
|---|---|
| `panel.png` | single simulated SPE 2K-FA, in operate |
| `panel-3-amplifiers.png` | overview: two SPE 2K-FA and one RF-KIT RF2K-S |
| `panel-3-amplifiers-operating.png` | the same three transmitting with live meters, TX LEDs and Combiner mode on (`DEMO=operating`) |
| `spe-panel.png` | SPE Expert view box close-up (head, front panel, meters) |
| `spe-panel-operating.png` | SPE Expert box while transmitting (850 W, SWR, temperatures, TX LED) |
| `rfkit-panel.png` | RF-KIT view box close-up |
| `rfkit-panel-operating.png` | RF-KIT box while transmitting (600 W, SWR, temperature) |
| `rfkit-panel-fault.png` | RF-KIT with a fault (from `DEMO=fault`): RESET highlighted, TUNE greyed out |
| `settings-tab.png` | Settings tab with three amplifiers and their PGXL ports |
| `settings-tab-combiner.png` | Settings tab with Combiner mode on (one group endpoint) |
| `activity.png` | Activity with confirmed, accepted and failed entries |
| `combiner-mode-on.png` | Combiner mode on: all amplifiers in operate, power level in step |
| `global-settings.png` | Global settings card: Auto operate and Combiner mode both on |
| `auto-operate-armed.png` | Auto operate armed by 60 W in standby (`DEMO=fault,rf`) |
| `conditions-fault.png` | Conditions per amplifier, RF-KIT fault text (`DEMO=fault,rf`) |
