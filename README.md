# Paxx

**Amplifier control and bridge for the amateur-radio station** — a Windows desktop app (Electron) that
puts the front panels, meters and settings of your linear amplifiers on the screen, offers the same
commands over a local HTTP API, and presents every amplifier (or the combiners group) as a **PowerGenius
XL** to station programs such as OpsLog or AetherSDR.

![Three amplifiers: two SPE Expert 2K-FA and one RF-KIT RF2K-S](docs/manual/img/panel-3-amplifiers.png)

Paxx runs with one amplifier or with three or four, mix and match: SPE Expert 1.3K-FA / 2K-FA on a serial
port and RF-KIT RF2K-S over the network. Direct operation (UI, HTTP API) and the PowerGenius XL bridge run
**at the same time** — there is no mode switch.

## Contents

- Getting started: [In simple words](#in-simple-words) · [Words you will meet](#words-you-will-meet) ·
  [Try it in two minutes](#try-it-in-two-minutes-no-amplifier-needed) · [Step by step examples](#step-by-step-examples)
- Reference: [What Paxx can do](#what-paxx-can-do) · [Supported amplifiers](#supported-amplifiers) · [Requirements](#requirements)
- [Installing](#installing) (Windows installer, from the sources, data folder) · [First start](#first-start)
- [Using the app](#using-the-app): [view boxes](#the-view-boxes), [SPE Expert panel](#spe-expert-panel),
  [RF-KIT panel](#rf-kit-rf2k-s-panel), [Global settings](#global-settings) (Auto operate, Combiner mode),
  [Conditions](#conditions), [Activity](#activity)
- [Settings tab](#settings-tab) · [`config.json`](#configjson)
- [HTTP API](#http-api-apiv1) ([commands](#commands), [UI ↔ API table](#everything-the-ui-does-is-in-the-api))
- [PowerGenius XL bridge](#powergenius-xl-bridge-opslog-aethersdr-) · [Development](#development)
  ([code map](#code-map), [screenshots](#screenshots))
- [Troubleshooting](#troubleshooting) · [Limits and open points](#limits-and-open-points) · [License and credits](#license-and-credits)

---

## In simple words

A radio station sends its signal through an **amplifier**: a big box that makes the signal of the radio many
times stronger before it goes to the antenna. Amplifiers have a front panel with keys and a display, and they sit
somewhere in the shack, often not where you are.

**Paxx puts that front panel on your screen.** You see the same keys, the same display and the same meters (how
much power goes out, how warm the amplifier is, ...), and a click on a key does the same as pressing the real one.
On top of that Paxx can pretend to be another, well-known amplifier (the *PowerGenius XL*), so logging programs
such as OpsLog can switch your amplifier even though they do not know it.

You do not need an amplifier to try Paxx: it has a **simulator**, a pretend amplifier inside the program.

## Words you will meet

| Word | What it means |
|---|---|
| **Amplifier** (amp, PA) | The box that makes the radio signal stronger. |
| **Operate / Standby** | *Operate*: the amplifier amplifies. *Standby*: the signal of the radio goes through without being amplified. |
| **Transmit (TX)** | The radio is sending right now. The TX light is on. |
| **Band** | The part of the radio waves you use, named by its wave length in metres (20 m, 40 m, ...). |
| **Antenna port (ANT)** | The socket on the amplifier where an antenna cable is plugged in. Many amplifiers have several. |
| **Tuner / ATU** | A part that matches the antenna to the amplifier. **TUNE** starts it. |
| **SWR** | A number that says how well the antenna fits. 1.0 is perfect, bigger numbers are worse. |
| **Power level** | LOW, MID or HIGH: how strong the amplifier works. |
| **W, V, A, °C** | Watt (power), Volt (voltage), Ampere (current), degrees Celsius (temperature). |
| **COM port / serial port** | The connection over a USB cable between the PC and an SPE amplifier, named `COM3`, `COM4`, ... |
| **PGXL / PowerGenius XL** | An amplifier made by 4O3A. Many programs know how to talk to it, so Paxx pretends to be one. |
| **OpsLog, AetherSDR** | Station programs that can switch a PowerGenius XL, and therefore Paxx. |
| **HTTP API** | Addresses (URLs) other programs can call to read values or press keys, without the window. |
| **curl** | A small command-line program that calls such a URL. It comes with Git Bash. |
| **Combiner** | Two or more amplifiers that feed one antenna together. *Combiner mode* keeps them in step. |
| **Simulator** | A pretend amplifier inside Paxx, for trying things out. |

## Try it in two minutes (no amplifier needed)

**You need:** Windows, [Node.js](https://nodejs.org/) 22 or newer, this folder.

1. Open **Git Bash** in this folder and install the parts Paxx needs (only the first time):

   ```bash
   npm install
   ```

2. Start Paxx with the simulator and without the PowerGenius XL part:

   ```bash
   PAXX_AMPLIFIER=simulator PAXX_PGXL_PORT=off PAXX_PORT=3100 npm start
   ```

   In **PowerShell** the same is
   `$env:PAXX_AMPLIFIER='simulator'; $env:PAXX_PGXL_PORT='off'; $env:PAXX_PORT='3100'; npm start`.

3. Paxx prints its address, for example:

   ```text
   Paxx 0.4.5 on http://127.0.0.1:3100
   ```

4. Open <http://127.0.0.1:3100> in your browser. You see one simulated **SPE Expert 2K-FA**:

   ![The simulated SPE Expert 2K-FA in the browser](docs/manual/img/panel.png)

5. Click **OPERATE**. The key turns amber and the OP light goes on. Below, in **Activity**, a new line appears
   with the word **confirmed**: the (pretend) amplifier reported back that it really is in operate now.
6. Stop Paxx with **Ctrl+C** in the Git Bash window.

Nothing is saved in this mode: the simulator start reads and writes no `config.json`, and the Settings tab is
read-only.

## Step by step examples

### Example 1: Press keys and read the answer

**With:** the simulator from *Try it*, the browser.

| You click | What happens |
|---|---|
| **OPERATE** | standby ↔ operate; Activity shows `confirmed` |
| **LOW / MID / HIGH** in the *Power level* tile | the level is set directly, the current one is amber |
| **TUNE** (once) | nothing is sent yet; the hint line says the key is armed |
| **TUNE** (again within 3 s) | in standby the tuner starts; in operate it is refused: `failed – TUNE needs the amplifier in STANDBY` |
| **BAND +** on a real 2K-FA | the amplifier keeps its band (it follows the radio), Activity says `unknown outcome – band did not change` |

Every key ends up in **Activity** with an honest word: *confirmed*, *accepted*, *unknown outcome*, *failed* or
*not supported* (explained in [Activity](#activity)).

![Activity with confirmed, accepted and failed entries](docs/manual/img/activity.png)

### Example 2: Switch the amplifier from the command line

**Goal:** press keys without the window, for example from your own script.
**With:** the simulator from *Try it* (port 3100) and `curl` in a second Git Bash window.

Is Paxx there?

```bash
curl http://127.0.0.1:3100/api/v1/health
```
```json
{"status":"ok","name":"paxx","version":"0.4.5"}
```

Switch to operate, then set the power level to MID:

```bash
curl -X POST http://127.0.0.1:3100/api/v1/commands -H 'content-type: application/json' \
     -d '{"type":"operate.set","operate":true}'
curl -X POST http://127.0.0.1:3100/api/v1/commands -H 'content-type: application/json' \
     -d '{"type":"powerlevel.set","level":"MID"}'
```
```json
{"phase":"confirmed","id":"c1"}
{"phase":"confirmed","id":"c2"}
```

Try to start the tuner while in operate. Paxx refuses and says why:

```bash
curl -X POST http://127.0.0.1:3100/api/v1/commands -H 'content-type: application/json' -d '{"type":"tune.start"}'
```
```json
{"phase":"failed","reason":"TUNE needs the amplifier in STANDBY","id":"c3"}
```

Read everything at once (shortened):

```bash
curl http://127.0.0.1:3100/api/v1/state
```
```json
{"amplifierId":"spe","link":"connected","state":{"model":"2K-FA","mode":"operate","transmitting":false,
 "bandMetres":160,"antenna":1,"input":1,"powerLevel":"MID","outputWatts":0, ...}, ...}
```

All commands are listed in [Commands](#commands).

### Example 3: Watch the values live

```bash
curl -N http://127.0.0.1:3100/api/v1/events
```

This line stays open. First comes the whole state, then a new `event: state` block every time something changes,
for example when you click OPERATE in the browser:

```text
event: state
data: {"amplifierId":"spe","link":"connected","state":{"model":"2K-FA","mode":"standby", ...
```

Stop it with **Ctrl+C**. This is the same stream the browser page uses for its green **live** pill.

### Example 4: Three amplifiers and Combiner mode

**With:** the demo server the screenshots are made with: two simulated SPE 2K-FA and one simulated RF-KIT RF2K-S.

```bash
PORT=3104 node web-tests/serve-demo.js
```

Open <http://127.0.0.1:3104>. Each amplifier has its own box, stacked from top to bottom:

![Three amplifiers: two SPE Expert 2K-FA and one RF-KIT RF2K-S](docs/manual/img/panel-3-amplifiers.png)

1. In **Global settings** at the bottom click **Combiner mode** (it turns green).
2. Click **OPERATE** in the first box. All three amplifiers go to operate.
3. Click **HIGH** in one SPE box. Both SPE amplifiers go to HIGH. The RF-KIT has no power levels, so it is
   skipped.

![Combiner mode on: all three amplifiers in operate, both SPE on HIGH](docs/manual/img/combiner-mode-on.png)

The same from the command line. The amplifier ids of the demo are `spe1`, `rfkit1` and `spe2`:

```bash
curl -X PUT http://127.0.0.1:3104/api/v1/combiner -H 'content-type: application/json' -d '{"enabled":true}'
# {"combiner":{"enabled":true}}
curl -X POST 'http://127.0.0.1:3104/api/v1/commands?amplifier=rfkit1' -H 'content-type: application/json' \
     -d '{"type":"powerlevel.set","level":"HIGH"}'
# {"phase":"not-supported","reason":"rfkit1 does not support powerlevel.set","id":"c1"}
```

The second answer shows how Paxx tells you that an amplifier cannot do something.

### Example 5: Let OpsLog switch the amplifier (PowerGenius XL bridge)

**Goal:** OpsLog's Operate / Standby buttons switch your amplifier.

1. Start Paxx normally (installed app, or `npm start`). The PowerGenius XL part is on and listens on port
   **9008** for the first amplifier. The **Settings** tab shows it in the line *PGXL endpoints*.
2. In OpsLog add a **PowerGenius XL** amplifier with host `127.0.0.1` and port `9008` (OpsLog on another
   computer: the address of the Paxx computer, and in Paxx *Listen address* `0.0.0.0`).
3. OpsLog's Operate / Standby now switch the amplifier, and its meters show Paxx's values.

What the two programs say to each other. This was recorded against the simulator (here on port 19008):

```text
Paxx  -> client:  V3.9.9                              "hello, I am a PowerGenius XL"
client -> Paxx:   C1|status                           "how are you?"
Paxx  -> client:  R1|0|state=IDLE bandA=160 bandB=160 fwd=30 ... temp=33 ...
client -> Paxx:   C2|operate=0                        "go to standby"
Paxx  -> client:  R2|0|                               "OK"
client -> Paxx:   C3|status
Paxx  -> client:  R3|0|state=STANDBY bandA=160 ...
```

`IDLE` means operate without transmitting. More fields: [PowerGenius XL bridge](#powergenius-xl-bridge-opslog-aethersdr-).

### Example 6: Add an RF-KIT amplifier

RF-KIT amplifiers are in the network and are not found by the scan. Add them by hand:

1. Check that the amplifier answers: open `http://<its address>:8080/info` in the browser. It must show a short
   JSON text.
2. In Paxx open **Settings**, click **+ Add amplifier**, set *Type* to *RF-KIT (REST API, network)*, type the
   **Host** (its IP address) and leave the **HTTP port** at 8080.
3. Click **Save & apply**. The new box appears on the Panel page at once, no restart needed.

![Settings tab with three amplifiers and their PGXL ports](docs/manual/img/settings-tab.png)

### Example 7: Use your real SPE Expert

1. Connect the amplifier with a short USB cable (a long one caused trouble on the bench, see
   [Troubleshooting](#troubleshooting)) and switch it on.
2. Install Paxx with `Paxx-Setup-<version>.exe` and start it. On the first start it searches the COM ports, finds
   the SPE and remembers it in `config.json`. Details: [First start](#first-start).
3. Found nothing? **Settings** → **Scan serial ports**, or pick the COM port by hand.

If it is a real amplifier at a real station: only press keys when the station owner says it is OK.

---

# Reference

Everything below describes Paxx in full detail.


## What Paxx can do

- **One view box per amplifier**: model and port (or host:port) in the head, the amplifier's own front
  panel below it, a hint line for clicks that need a second click, and the amplifier's meters — stacked
  vertically, as many as you have.
- **SPE Expert front panel**: the layout of the real 2K-FA / 1.3K-FA — LCD with band, input, antenna, CAT,
  output power, SWR and temperature; all keys bound (INPUT, ANT, BAND ±, tuner L/C, TUNE, DISPLAY, CAT,
  menu arrows, SET, POWER, ON/OFF, OPERATE); ON/OP/TX LEDs.
- **RF-KIT RF2K-S panel**: band, frequency, antenna, ATU state, output power, SWR, temperature; ANT 1–4,
  OPERATE, RESET and — on amplifiers with the community-modified REST server — TUNE.
- **Meters per amplifier**: forward power, SWR (antenna and behind the ATU), PA temperatures (upper,
  lower, combiner), supply voltage and current, power level with direct **LOW / MID / HIGH** buttons.
- **Global settings**: two switches that act on every amplifier —
  **Auto operate** (an RF pulse in standby switches the amplifier to operate once the power is gone) and
  **Combiner mode** (operate/standby and power level stay in step on all amplifiers; saved in the config).
- **Conditions and activity per amplifier**: warnings and alarms in plain words on one line per amplifier,
  every command with its honest outcome (`confirmed`, `accepted`, `unknown outcome`, `failed`,
  `not supported`).
- **HTTP API**: `/api/v1/state`, `/api/v1/commands`, live SSE events, settings (`/api/v1/config`), port
  scan, the two global switches — everything the UI does.
- **PowerGenius XL emulation**: each amplifier has its own PGXL endpoint and TCP port (9008, 9009, …); with
  Combiner mode on, **one** endpoint on the first amplifier's port serves the whole group. `status`,
  `operate=1|0`, `info`, `setup read`, `ping` and the configuration reads are answered; an early OK keeps
  OpsLog from running into a timeout while the amplifier needs its moment to switch.
- **Zero-config start**: the first start scans the serial ports for SPE amplifiers, writes `config.json`,
  and every start after that uses it. An amplifier that is off or a port that is busy does not stop Paxx —
  it shows as offline and is retried every five seconds (RF-KIT: every two seconds).
- **Settings in the app**: amplifiers (name, type, connection, PGXL port), scan, add/remove, PGXL
  endpoints on/off, listen address — **Save & apply** takes effect without a restart.

## Supported amplifiers

| Amplifier | Connection | What Paxx controls |
|---|---|---|
| SPE Expert **2K-FA** | serial port (115200 8N1, USB = FTDI) | operate/standby, band, antenna 1–6, input 1–2, power level LOW/MID/HIGH, TUNE, manual tuner L/C, panel keys (DISPLAY, CAT, LEFT, RIGHT, SET), switch off, backlight; meters: output power, SWR antenna/ATU, three temperatures, voltage, current, warnings and alarms |
| SPE Expert **1.3K-FA** | serial port (115200 8N1) | as the 2K-FA, with 4 antennas and the 4 m band |
| RF-KIT **RF2K-S** | REST API over the network (HTTP, default port 8080, no login; "RFKIT API 0.9.0") | operate/standby, antenna 1–4, error reset (`error.reset`), TUNE only with the community-modified REST server; meters: output power, SWR, temperature, voltage, current, band, frequency, ATU state; the amplifier's own error text |

A key or tile the connected amplifier cannot do is greyed out, with the reason in its tooltip. The RF-KIT
follows the transceiver (the API has no band command), has no power levels, no power switch and no input
selection; its power level tile shows `-`.

## Requirements

- **Packaged app**: Windows 10/11 (x64). The installer is `Paxx-Setup-<version>.exe` (NSIS, per-user, no
  admin rights needed).
- **From the sources**: Node.js 22 or newer; the Electron window comes from the dev dependencies.
- **SPE Expert**: a USB/serial adapter (the 2K-FA's USB port is an FTDI FT232; the standard FTDI VCP
  driver is enough) and a reliable USB cable — see [Troubleshooting](#troubleshooting).
- **RF-KIT**: the amplifier in the same LAN, reachable over HTTP (`http://<address>:8080/info` answers a
  small JSON document).
- **PGXL clients**: a program that talks to a 4O3A PowerGenius XL over TCP (OpsLog, AetherSDR, the vendor
  utility).

## Installing

### Windows installer

1. Download `Paxx-Setup-<version>.exe` (GitHub Releases) and run it. It installs for the current user
   (`%LOCALAPPDATA%\Programs\paxx`), creates a start menu / desktop shortcut and keeps your data across
   updates.
2. Start **Paxx**. On the first start it scans the serial ports for SPE Expert amplifiers, writes
   `%APPDATA%\Paxx\data\config.json` and opens the window. If nothing is found, nothing is saved — the
   next start scans again, and the Settings tab can scan or add amplifiers by hand.
3. Installed builds check GitHub Releases for a new version once a day. When an update is downloaded, Paxx
   asks before restarting ("Restart now" / "Later" — Later installs it when you quit Paxx).

Paxx runs as a single instance: starting it again brings the existing window to the front. The menu has
*Open in browser* (the UI in your normal browser), *Open data folder* and the usual view actions. Log
lines go to `%APPDATA%\Paxx\paxx.log`.

The UI server listens on `127.0.0.1` only (a free port per start, internal to the app window). Other
computers can reach the amplifier only through the PowerGenius XL endpoints (see *Listen address* in the
Settings tab).

### From the sources

```
npm install
npm start           # normal start: first run scans the COM ports for SPE amplifiers, config in ./data/config.json
npm run app         # the Electron app (same code, data in %APPDATA%\Paxx\data)
```

`npm start` prints the URL (`Paxx 0.4.5 on http://127.0.0.1:<port>`) — open it in the browser. For special
runs (tests, a demo without hardware, a fixed serial port) the environment variables below override the
config; `PAXX_AMPLIFIER` set means *explicit mode*: no config file is read or written and the Settings tab
is read-only.

| Variable | Meaning |
|---|---|
| `PAXX_PORT`, `PAXX_HOST` | UI/HTTP-API address of the standalone start (default: a free port on `127.0.0.1`) |
| `PAXX_DATA_DIR` | data folder of the standalone start (default `./data`) |
| `PAXX_AMPLIFIER` | `simulator` (SPE 2K-FA simulation), `serial` (real SPE on `PAXX_SERIAL_PORT`), `rfkit-simulator` (RF-KIT simulation), `none` (no amplifier) |
| `PAXX_SERIAL_PORT` | COM port for `PAXX_AMPLIFIER=serial`, e.g. `COM5` |
| `PAXX_PGXL_PORT` | PGXL endpoint of an explicit run (default: off; a number or `off`) |
| `PAXX_PGXL_HOST` | listen address of the PGXL endpoint (default `127.0.0.1`; `0.0.0.0` for LAN clients) |

Demo without any hardware: `PAXX_AMPLIFIER=simulator PAXX_PGXL_PORT=off npm start`, or
`PAXX_AMPLIFIER=rfkit-simulator PAXX_PGXL_PORT=off npm start` for the RF-KIT panel.

### Data folder

| | Path |
|---|---|
| Installed app | `%APPDATA%\Paxx\data\config.json`, log `%APPDATA%\Paxx\paxx.log` |
| `npm start` | `./data/config.json` (or `PAXX_DATA_DIR`) |

## First start

Paxx finds its amplifiers by itself and needs no setup for the common case:

1. On the very first start Paxx looks at the serial ports of the computer. Each port is opened briefly
   with DTR/RTS low and asked for its status — only an SPE Expert answers (baud rate 115200 8N1, read
   only). Every amplifier found is written into the list with its own **PowerGenius XL port** (9008, 9009,
   …).
2. The configuration is saved in `config.json`; every start after that uses it.
3. An RF-KIT amplifier is added in the Settings tab (its network address); it is not discovered
   automatically.
4. Nothing found (amplifier switched off, cable out, USB port broken)? Paxx saves **no** config, so the
   next start scans again. An amplifier that is switched off or a port that is busy does not stop Paxx:
   the window opens, the amplifier shows as offline, and Paxx retries the port every five seconds (the
   RF-KIT address every two seconds).
5. **Combiner mode** and **Auto operate** start off; the combiner switch is saved with the config, Auto
   operate is a one-session helper.

## Using the app

The window has two tabs in the top bar: **Panel** (everything live) and **Settings**. On the right the
**live** pill: green means the page is connected to Paxx's event stream and updates by itself; "offline"
means the connection to Paxx is gone and the page reconnects on its own.

Three amplifiers transmitting — two SPE Expert 2K-FA and an RF-KIT RF2K-S on 20 m at HIGH power level,
Combiner mode on (850 W / 820 W / 600 W, SWR, temperatures and supply values live; the TX LEDs and the
OPERATE keys light up):

![Three amplifiers transmitting: live meters, TX LEDs, Combiner mode on](docs/manual/img/panel-3-amplifiers-operating.png)

Single simulated amplifier (the explicit demo run, `PAXX_AMPLIFIER=simulator`):

![Single amplifier: SPE EXPERT 2K-FA](docs/manual/img/panel.png)

### The view boxes

Each amplifier found has its own card on the Panel page:

- **Head**: the amplifier's model and where it lives — `COM3` for an SPE Expert, `192.168.1.50:8080` for an
  RF-KIT. With several amplifiers the boxes are stacked in config order; the top bar then shows
  "3 amplifiers" and how many of them are connected (with one amplifier it shows its model).
- **Panel**: the layout of that amplifier's own front panel (see below).
- **Hint line**: tells you when a click only armed a key (TUNE, RESET) and why a key is greyed out.
- **Meters**: the amplifier's live values — forward power, SWR at the antenna, SWR behind the ATU, PA
  temperature upper/lower, combiner temperature, supply voltage and current, and the power level. Blue
  tiles are RF values, amber tiles are supply and temperature values. A value the amplifier does not
  report shows `-`.

The **Power level** tile of every box has three buttons **LOW / MID / HIGH**: one click sets that level
directly; the current level is highlighted amber; a level the amplifier does not offer is greyed out. The
POWER key of the panel steps through the levels one by one.

### SPE Expert panel

![SPE Expert 2K-FA view box: head with model and COM port, front panel, meters](docs/manual/img/spe-panel.png)

The same box while transmitting (850 W, SWR 1.25, 41 °C, HIGH, TX LED and OPERATE lit):

![SPE Expert 2K-FA box while transmitting](docs/manual/img/spe-panel-operating.png)

The layout follows the real front panel: left cluster *Fully automatic*, the LCD in the middle, right
cluster *Linear amplifier*.

- **LCD**: brand and model, the mode (Standby / Operate / Transmit) and the cells IN, BAND, ANT, CAT, OUT
  (output power), SWR and TEMP. A cell shows `-` when the amplifier does not report it.
- **Left keys**: INPUT and ANT step to the next input / antenna port. BAND − / BAND + move one band. L −/L +
  and C −/C + adjust the tuner manually. TUNE starts the antenna tuner.
- **Right keys**: POWER steps the power level. DISPLAY, CAT, ←, → and SET press the amplifier's own keys
  (their effect is on its display only, so Paxx reports them as *accepted* when the amplifier echoes the
  key). OFF switches the amplifier off. **ON** wakes it again: the SPE protocol has **no power-ON command** —
  the Expert powers on through a pulse on the serial control lines, and Paxx sends the standard sequence
  (DTR on 100 ms, DTR off + RTS on 1000 ms, DTR on + RTS off). It is enabled by default (**Remote ON** in
  the amplifier's Settings row; untick it to grey the ON key out). After OFF the amplifier is silent (the
  box shows offline and the other keys are greyed out) and **ON** and **OPERATE** stay usable: OPERATE pulses
  the remote-on line first and then switches the amplifier to operate — also through the HTTP API and the
  PGXL bridge (`operate=1` wakes an off amplifier the same way). OPERATE toggles standby / operate; the key
  is amber while the amplifier is in operate.
- **LEDs**: ON is lit while the amplifier answers, OP while it is in operate, TX while it transmits.
- **TUNE needs two clicks**: the first click arms the key (the hint line says so), the second within three
  seconds sends it. TUNE only works while the amplifier is in standby; in operate the command is refused
  and the activity says "TUNE needs the amplifier in STANDBY".
- **BAND − / + follow the transceiver**: the 2K-FA's band follows the radio over CAT (or its frequency
  counter), so the amplifier accepts the key but keeps its band. Paxx reports "unknown outcome – band did
  not change" instead of pretending.

### RF-KIT RF2K-S panel

![RF-KIT RF2K-S view box: ANT 1–4, band, frequency, ATU state, controls](docs/manual/img/rfkit-panel.png)

The RF-KIT box while transmitting (600 W, SWR 1.30, 38.5 °C):

![RF-KIT RF2K-S box while transmitting](docs/manual/img/rfkit-panel-operating.png)

The RF-KIT is driven over its REST API ("RFKIT API 0.9.0", HTTP port 8080, no login). Its panel shows
BAND, FREQ, ANT, ATU (Active / Bypass), OUT, SWR and TEMP.

- **ANT 1 – ANT 4** select an internal antenna; the amplifier answers 409 when it cannot switch right now
  and Paxx reports that as failed with the amplifier's words.
- **OPERATE** toggles standby / operate, verified by reading the mode back.
- **RESET** clears the amplifier's error state (two clicks). While a fault stands, the amplifier's own
  error text appears in *Conditions* and the key is highlighted:

  ![RF-KIT box with a fault: RESET highlighted, TUNE greyed out](docs/manual/img/rfkit-panel-fault.png)
- **TUNE** exists only on an amplifier whose REST server was modified (a community change, not part of the
  vendor document) to accept a tune start. Tick **modified REST server (TUNE)** in the Settings row of that
  amplifier if yours is one; a stock amplifier answers 405 and the activity says so. Paxx never probes for
  the route.
- The RF-KIT follows the transceiver (no band command), has no power levels, no power switch and no input
  selection — those keys are greyed out and its power level tile shows `-`.
- Paxx polls the amplifier every 250 ms (`/power` and `/data`, plus one control endpoint per tick). Three
  failed requests in a row mark the link offline and **drop the readings** (they show `-`, never an old
  value); Paxx retries every two seconds until it answers again. A plain HTTP error status is the
  amplifier answering, so it does not drop the link.

### Global settings

Below the boxes, the **Global settings** card holds the two switches that act on every amplifier.

![Global settings card: Auto operate and Combiner mode both on](docs/manual/img/global-settings.png)

**Auto operate** — a helper for "forgot to switch to operate": while it is on (green), Paxx watches the
output power of the first amplifier.

- RF appears while the amplifier is **not in operate** (standby — the exciter passes through): Paxx
  remembers that (the button turns orange, the line next to it says "waiting for the power to end"). It
  never switches while RF is present.

  ![Auto operate armed: 60 W forward in standby, waiting for the power to end](docs/manual/img/auto-operate-armed.png)
- The power stays away for two seconds (longer than an SSB speech pause): Paxx switches the amplifier to
  operate — with **Combiner mode** on, every amplifier together.
- An amplifier that already operates is left alone; switching the helper off forgets a pending trigger.
- It is a one-session helper: not saved, off again after a restart.

**Combiner mode** — for amplifiers that feed one antenna through a combiner (two or more amplifiers; with a
single one the button is greyed out). While it is on (green):

- **Operate / standby together**: `operate.set` on one amplifier switches every amplifier.
- **Power on/off together**: ON wakes every amplifier (each SPE gets its own remote-on pulse), OFF switches
  every amplifier off; pressing OPERATE on an off amplifier wakes all of them and switches them to operate.
- **Power level together**: a level clicked in one box is set on every amplifier that has power levels —
  the clicked level wins. The POWER key of one panel steps that amplifier and then sets the others to the
  level it reached.
- Everything else — band, antenna, input, TUNE, the panel keys — stays on the amplifier whose box you use.
- Amplifiers that cannot take a command are skipped, not counted as failures: in a mixed rig with an
  RF-KIT, operate is in step on all, while a power level click sets the SPE amplifiers only (the RF-KIT
  has no power levels, no power switch and no remote-on line).
- The PGXL side follows the switch: **one** endpoint (on the first amplifier's port) serves the whole
  group while it is on; with it off every amplifier has its own endpoint on its own port.
- The switch is **saved in `config.json`** the moment you click it — on again after a restart. *Save &
  apply* in the Settings tab keeps it as it is.

Combiner mode on: one operate click switched all three amplifiers, the clicked power level HIGH reached
both SPE amplifiers, and the activity shows every command with the amplifier it went to:

![Combiner mode on: all three amplifiers in operate, both SPE on HIGH power level](docs/manual/img/combiner-mode-on.png)

### Conditions

One line per amplifier: its name with port or host, then its warnings and alarms in plain words (for
example "Overheating", "SWR at the antenna"; an RF-KIT fault shows the amplifier's own error text). While
nothing is wrong the line says "no warnings, no alarms". An offline amplifier's name is red. On the right:
how many amplifiers and when the state was updated last.

![Conditions: one line per amplifier; the RF-KIT reports High SWR](docs/manual/img/conditions-fault.png)

### Activity

Every key you press appears here — prefixed with the amplifier it went to, e.g. `SPE 2K-FA (COM3) · Operate`
— with the outcome:

![Activity: confirmed, accepted (with the reason) and failed entries](docs/manual/img/activity.png)

- **confirmed** — the amplifier reported the result back.
- **accepted** — either the amplifier echoed the key and its status has no field to prove the result (TUNE,
  backlight, switch off), or the answer came first as an early OK because the amplifier needs a moment (key
  sequence + status read-back); the chip flips to the real outcome a moment later. The HTTP API does the
  same: a command answers `accepted` after 150 ms at the latest and sends the real outcome as an SSE
  `command` event.
- **unknown outcome** — the command was sent but no proof came back (lost echo, missing status; for the
  RF-KIT: the read-back still shows the old value). Check the amplifier; Paxx never repeats a key on its
  own.
- **failed** — refused, with the reason (for example the standby rule of TUNE, or a 409 from the RF-KIT).
- **not supported** — the connected amplifier has no such function.

## Settings tab

The **Settings** tab shows the configuration stored in `config.json` (in explicit runs like the simulator
demo it is read-only and says so):

- **PGXL endpoints** (line on top): which endpoints are listening, with host, port and target — e.g.
  `127.0.0.1:9008 (SPE 2K-FA (COM3)), 127.0.0.1:9009 (SPE 2K-FA (COM4))`, or `127.0.0.1:9008 (combiner)`
  while Combiner mode is on, or `disabled`, or the reason an endpoint could not start.
- **Amplifiers** — one row per amplifier: **Name**, **Type** and the connection of that type:
  - *SPE Expert (serial, COM port)*: COM port (dropdown of the ports found on this computer), model
    (Expert 2K-FA / 1.3K-FA) and **Remote ON** (ticked by default: the ON key and the OPERATE wake-up send
    the standard SPE power-on pulse on the control lines; untick it to grey the ON key out);
  - *RF-KIT (REST API, network)*: **Host** (IP address or host name), **HTTP port** (default 8080) and the
    checkbox **modified REST server (TUNE)**;
  - and its **PGXL port** (0 = any free port; non-zero ports must be different from each other).

  **Scan serial ports** looks for SPE amplifiers again and adds new ones (no duplicates). **+ Add
  amplifier** adds a row by hand — switch its type to RF-KIT for a network amplifier. **Remove** deletes one.
- **PowerGenius XL endpoints** — **enabled** switches the endpoints off, **Listen address** `127.0.0.1`
  means this computer only and `0.0.0.0` lets other computers in the LAN connect. The ports are in the
  amplifier rows: one port per amplifier, or the first amplifier's port for the whole group while Combiner
  mode is on.
- **Save & apply** writes `config.json` and starts the amplifiers and the endpoints with the new setup right
  away — no restart. Problems are reported in plain words (for example "path is required", "pgxlPort 9009 is
  used twice"). The two global switches stay as they are.

![Settings tab: three amplifiers (SPE serial, RF-KIT network, SPE serial) with their own PGXL ports](docs/manual/img/settings-tab.png)

With Combiner mode on, the endpoints line names the single group endpoint:

![Settings tab with Combiner mode on: one PGXL endpoint for the group](docs/manual/img/settings-tab-combiner.png)

## `config.json`

Stored in the data folder. Every file carries a `schemaVersion`; a newer schema than the software refuses
to load, older ones are migrated on load (v1 → v2: the old `pgxl.port` goes to the first amplifier, the
next ports after it, `combined` is dropped).

```json
{
  "schemaVersion": 2,
  "amplifiers": [
    { "id": "spe1", "name": "SPE 2K-FA (COM3)", "kind": "spe-serial", "path": "COM3", "model": "2K-FA", "pgxlPort": 9008,
      "remoteOn": true },
    { "id": "rfkit1", "name": "RF-KIT (192.168.1.50)", "kind": "rfkit-rest",
      "host": "192.168.1.50", "httpPort": 8080, "modifiedServer": false, "pgxlPort": 9009 }
  ],
  "combiner": false,
  "pgxl": { "enabled": true, "host": "127.0.0.1" }
}
```

| Field | Meaning |
|---|---|
| `amplifiers[].id` | unique id; used by the HTTP API (`?amplifier=<id>`) and the PGXL endpoint targets |
| `amplifiers[].name` | display name (Conditions, Activity, Settings) |
| `amplifiers[].kind` | `spe-serial` (fields `path`, `model` ∈ `2K-FA`, `1.3K-FA`, `remoteOn` boolean, default true: ON key / OPERATE wake-up by the standard SPE power-on pulse on DTR/RTS, `false` = no ON key; old 0.4.2 values `null` or `{line, activeLevel, pulseMs}` become true) or `rfkit-rest` (fields `host`, `httpPort` 1–65535, `modifiedServer` true/false) |
| `amplifiers[].pgxlPort` | TCP port of this amplifier's PGXL endpoint; 0 = any free port; non-zero ports must be unique |
| `combiner` | Combiner mode on/off (the switch in Global settings writes it at once) |
| `pgxl.enabled` | PGXL endpoints on/off |
| `pgxl.host` | listen address (`127.0.0.1` this computer only, `0.0.0.0` LAN) |

## HTTP API (`/api/v1`)

The same commands and the live state as JSON, for other station software. The API is unauthenticated and
listens on `127.0.0.1` (the UI's own port; `PAXX_HOST`/`PAXX_PORT` for the standalone start). Request bodies
are capped at 64 KiB (`413 payload_too_large`).

| Method & path | What it does |
|---|---|
| `GET /api/v1/health` | `{ "status": "ok", "name": "paxx", "version": "0.4.5" }` |
| `GET /api/v1/state` | the current state: the default (first) amplifier at the top level, all amplifiers in `amplifiers`, the two switches |
| `POST /api/v1/commands` | send a command (JSON body); `?amplifier=<id>` addresses one amplifier instead of the default |
| `GET /api/v1/events` | Server-Sent Events: one `state` event at once, then every change; `command` events carry late outcomes; a comment line every 15 s keeps proxies from closing the stream |
| `GET /api/v1/config` | `{ editable, config, ports: [{path, manufacturer}], pgxl: [{host, port, target}], pgxlError }` |
| `PUT /api/v1/config` | validate, save and apply a config → `{ config, state }`; `400 invalid_json`, `400 invalid_config` (`issues`), `409 config_disabled` (explicit run), `500 apply_failed` |
| `POST /api/v1/scan` | scan the serial ports for SPE amplifiers → `{ found: [{path, model}] }` |
| `PUT /api/v1/auto-operate` | `{ "enabled": true \| false }` → `{ autoOperate: { enabled, armed } }` |
| `PUT /api/v1/combiner` | `{ "enabled": true \| false }` → `{ combiner: { enabled } }` (needs two amplifiers; saved in the config) |

`GET /api/v1/state` (abridged):

```json
{
  "amplifierId": "spe1", "link": "connected", "updatedAt": "2026-12-19T20:00:00.000Z",
  "capabilities": { "operate": true, "bands": [160, 80, 60, 40, 30, 20, 17, 15, 12, 10, 6], "antennas": 6,
    "inputs": 2, "powerLevels": ["LOW", "MID", "HIGH"], "tune": true, "manualTune": true,
    "panelKeys": ["display", "cat", "left", "right", "set"], "powerOff": true, "powerOn": false,
    "backlight": true, "errorReset": false },
  "state": { "model": "2K-FA", "mode": "standby", "transmitting": false, "bandMetres": 20,
    "frequencyHz": null, "antenna": 1, "atu": "on", "rxAntenna": 1, "input": 1, "powerLevel": "LOW",
    "outputWatts": 0, "swrAtu": 1.0, "swrAntenna": 1.0, "supplyVolts": 48.2, "supplyAmps": 21.4,
    "temperatures": { "upperC": 33, "lowerC": 30, "combinerC": 29 },
    "warnings": [], "alarms": [], "faultText": null },
  "amplifiers": [
    { "id": "spe1", "name": "SPE 2K-FA (COM3)", "detail": "COM3", "link": "connected",
      "updatedAt": "…", "capabilities": { "…": "as above" }, "state": { "…": "as above" } }
  ],
  "autoOperate": { "enabled": false, "armed": false },
  "combiner": { "enabled": false }
}
```

`mode` is `off`, `standby`, `operate` or `unknown`; `link` is `connected` or `disconnected`; `atu` is `on`,
`bypass` (or null); `warnings`/`alarms` are neutral ids, `faultText` is the amplifier's own error words
(RF-KIT).

### Commands

`POST /api/v1/commands` with a JSON object; `?amplifier=<id>` addresses one amplifier (without it the
default target = the first amplifier; in Combiner mode the synced commands reach all).

| Command | Fields | Notes |
|---|---|---|
| `operate.set` | `operate: true \| false` | standby / operate, read back; on a switched-off SPE amplifier the remote-on pulse wakes it first |
| `power.off` / `power.on` | — | SPE: off key; on = the standard power-on pulse on DTR/RTS (default, `remoteOn: false` disables), confirmed when a status answers again |
| `band.set` | `metres`: 160, 80, 60, 40, 30, 20, 17, 15, 12, 10, 6, 4 | SPE; see the band note above |
| `band.step` | `direction: "up" \| "down"` | SPE |
| `antenna.set` | `antenna: 1..6` | SPE 1–6, RF-KIT 1–4 |
| `antenna.next` | — | SPE |
| `input.set` | `input: 1..2` | SPE |
| `input.next` | — | SPE |
| `powerlevel.set` | `level: "LOW" \| "MID" \| "HIGH"` | SPE |
| `powerlevel.next` | — | SPE (in Combiner mode the resulting level is set on the others) |
| `tune.start` | — | SPE (standby only); RF-KIT only with `modifiedServer` |
| `tuner.step` | `part: "l" \| "c"`, `direction: "up" \| "down"` | SPE manual tuner |
| `key.press` | `key: "display" \| "cat" \| "left" \| "right" \| "set"` | SPE panel keys |
| `backlight.set` | `on: true \| false` | SPE |
| `error.reset` | — | RF-KIT (clears the error state) |

The answer is `{ "phase": …, "reason"?: …, "id": "c17" }`. Phases: `accepted`, `confirmed`, `unknown`,
`failed`, `not-supported`; an unsupported command names the reason (`spe1 does not support power.on`).
**Early reply**: the SPE needs a key sequence and a status read-back, so if the outcome is not there within
150 ms the answer is `{ "phase": "accepted", "id": "c17" }` and the real outcome follows as an SSE `command`
event `{ "id": "c17", "phase": "confirmed", "reason": … }` on `/api/v1/events`. A fast result (simulator,
already-in-that-state) is answered directly with its final phase.

```bash
curl http://127.0.0.1:3100/api/v1/state
curl -X POST http://127.0.0.1:3100/api/v1/commands -H 'content-type: application/json' \
     -d '{"type":"operate.set","operate":true}'
curl -X POST 'http://127.0.0.1:3100/api/v1/commands?amplifier=spe2' -H 'content-type: application/json' \
     -d '{"type":"powerlevel.set","level":"HIGH"}'
curl -X POST http://127.0.0.1:3100/api/v1/commands -H 'content-type: application/json' -d '{"type":"power.on"}'
curl -X PUT http://127.0.0.1:3100/api/v1/combiner -H 'content-type: application/json' -d '{"enabled":true}'
curl -X POST http://127.0.0.1:3100/api/v1/scan
```

### Everything the UI does is in the API

Yes — every button, switch and setting of the app is a plain HTTP call; the UI itself is just a client of
this API. The two-click confirmation for TUNE and RESET is a UI safety only: the API sends those commands
directly.

| In the UI | HTTP API |
|---|---|
| live state, view boxes, meters, Conditions | `GET /api/v1/state` and the SSE stream `GET /api/v1/events` |
| a key in one amplifier's box (ON, OFF, OPERATE, BAND ±, ANT, INPUT, POWER, TUNE, L/C, DISPLAY/CAT/←/→/SET, RESET) | `POST /api/v1/commands?amplifier=<id>` with the matching command (`power.on`, `power.off`, `operate.set`, `band.step`, `antenna.next`, `input.next`, `powerlevel.next`, `tune.start`, `tuner.step`, `key.press`, `error.reset`) |
| the LOW / MID / HIGH buttons of a box | `POST /api/v1/commands?amplifier=<id>` with `{"type":"powerlevel.set","level":"LOW"\|"MID"\|"HIGH"}` |
| an RF-KIT antenna button | `POST /api/v1/commands?amplifier=<id>` with `{"type":"antenna.set","antenna":1..4}` |
| the outcome chip of an activity entry | the answer of `POST /api/v1/commands` (or the `command` SSE event when it was answered early with `accepted`) |
| Global settings: **Auto operate** | `PUT /api/v1/auto-operate` `{"enabled":true\|false}` |
| Global settings: **Combiner mode** | `PUT /api/v1/combiner` `{"enabled":true\|false}` (with it on, `operate.set`, `power.on`/`power.off` and `powerlevel.set` reach every amplifier — the same as a box click) |
| Settings tab: loaded configuration, serial ports, PGXL endpoints line | `GET /api/v1/config` |
| Settings tab: **Save & apply** | `PUT /api/v1/config` with the config object |
| Settings tab: **Scan serial ports** | `POST /api/v1/scan` |
| the live pill | the SSE connection of `GET /api/v1/events` (and `GET /api/v1/health` for a quick check) |

`operate=1` / `operate=0` from a PowerGenius XL client (OpsLog) is the same path as the OPERATE key: an
off SPE amplifier is woken with the remote-on pulse first, then switched to operate.

## PowerGenius XL bridge (OpsLog, AetherSDR, …)

Paxx answers as a 4O3A PowerGenius XL on TCP, so a station program configured for a PGXL drives your
amplifiers through Paxx. In OpsLog add a **PowerGenius XL** amplifier with the host of this computer and the
port shown in the Settings tab (`127.0.0.1` / `9008` for the first amplifier).

- **One endpoint per amplifier** (Settings → PGXL port in each amplifier row, 9008 for the first, 9009 for
  the second, …). Each answers with that amplifier's live values and `operate=1|0` switches that amplifier.
- **With Combiner mode on there is one endpoint for the whole group**, on the **first amplifier's port**
  (with 9008 in the first row and 9009 in the second: 9008; 9009 is closed until Combiner mode is off
  again). Its status adds output power and current up, shows the hottest temperature, and `operate=1|0`
  switches every amplifier — OpsLog sees the combiner as **one** amplifier.
- **Listen address** in the Settings tab: `127.0.0.1` this computer only, `0.0.0.0` for clients on the LAN
  (firewall!). In explicit runs `PAXX_PGXL_PORT` / `PAXX_PGXL_HOST` do the same.

Protocol (per connection):

```
amp → client:  V3.9.9                                  banner
client → amp:  C17|status                              command with a sequence number (LF, CR tolerated)
amp → client:  R17|0|state=IDLE bandA=20 bandB=20 fwd=57 peakfwd=57 swr=-3.5 id=21.4 …
amp → client:  M|PAXX: operate on not confirmed (…)    alert after a late failure (no reply to it)
```

- `status` is answered at once from the last state. `operate=1` / `operate=0` (what OpsLog sends for its
  Operate / Standby controls) answers `R<seq>|0|` as soon as the command is accepted (the early OK, because
  the amplifier needs its moment); if it is not confirmed afterwards, an `M|` alert with the reason follows
  and the next `status` shows the real state.
- Also answered: `info`, `setup read`, `ping`, `ifconf read`, `catradio read=[AB]`, `flexradio read=[AB]`.
  Unknown commands are refused with `50000015`; `setup` writes (fan mode, nickname, …) with `50000013` —
  the amplifier drivers cannot set them, and Paxx refuses instead of pretending.
- Status fields (generic state → PGXL): `state` = `STANDBY` / `IDLE` (operate, not transmitting) /
  `TRANSMIT_A`; `bandA`/`bandB` in metres (0 = unknown); `fwd`/`peakfwd` forward power in dBm (30 with no
  RF); `swr` return loss in dB, negative (−60 with no RF); `id`/`peakid` supply current A; `vdd` supply
  volts; `vac` 230; `temp` PA temperature °C; `hltemp` combiner sensor °C; `unkey` 1 while an alarm stands;
  `fanmode=STANDARD`, `meffa=OFF`, `antA=0`, `ants=0`. Details: `docs/protocol/pgxl-client-expectations.md`.

## Development

```
npm install
npm test            # all node tests with the coverage gates and the code-index check
npm run test:fast   # unit tests only
npm run test:ui     # Playwright: single-amplifier, three-amplifier and screenshot projects
npm run manual      # rebuild all screenshots in docs/manual/img/ (see the list below)
npm run context     # regenerate .claude/context/code-index.md pick up new files / exports
npm run dist        # electron-builder NSIS installer → dist/Paxx-Setup-<version>.exe (+ latest.yml)
```

There is no CI — every check runs locally before a push. 182 node tests and 25 Playwright tests (single
amplifier 9, three amplifiers 6, screenshots 10) are green, with coverage gates per layer (core ≥ 90 % lines,
drivers ≥ 90 %, endpoints ≥ 85 %, adapters / server / app ≥ 80 %, every file ≥ 60 %) and a file that no
test loads fails the gate.

### Code map

```
public/            UI (plain HTML/CSS/JS, no framework): index.html, app.js (one view box per amplifier),
                   panel.js (panel specs: SPE 2K-FA / 1.3K-FA, RF-KIT RF2K-S, generic), style.css
src/server/        HttpServer (API + static files), ApiRoutes (/api/v1), Router
src/app/App.js     composition root - the only place that builds adapters; config, runtime, PGXL endpoints
src/core/          no I/O: model/ (commands, capabilities, state, outcomes, conditions), config/
                   (ConfigStore, migrations), amp/ (AmplifierService, GroupAmplifierService, CombinerSync),
                   bridge/ (BridgeRouter, EarlyReply), automation/ (AutoOperate), timers
src/drivers/       amplifier protocols behind the driver port: spe-expert/ (frames, status CSV, keys,
                   driver, scanner, simulator), rfkit/ (REST codec, driver, simulator)
src/endpoints/     protocols Paxx offers: pgxl/ (TCP server, command map, status formatter)
src/adapters/      I/O: SerialPortTransport, SerialHelperTransport (+ resources/SerialHelper.exe),
                   HttpRestClient, JsonFileStore
electron/main.js   Electron shell: server in the main process, window, menu, auto-updater, log file
tools/             probe and diagnostic scripts, serial helper sources, coverage gate, context generator
test/              node:test suites + fixtures; web-tests/ Playwright specs and test servers
```

**Driver port** (what an amplifier family has to offer): `{ capabilities, on('state' | 'link', …),
execute(command) → Promise<{phase, reason?}> }` — commands arrive already validated, a driver reports
generic states (model, mode, band, antenna, output, SWR, temperatures, warnings/alarms, …) and answers
every write with an honest phase (`confirmed` only after reading the result back). The router connects
command sources (`http`, `pgxl`, `pgxl-<id>`, `auto`) to amplifier targets. A new family means: a new
`src/drivers/<family>/` (protocol codec + driver + simulator + tests), a `kind` in `ConfigStore` and
`App.createDriver`, a panel spec in `public/panel.js`. A new exposed protocol means a new
`src/endpoints/<name>/`.

**Serial on Windows**: the `serialport` addon delivers FTDI replies late and split on Windows, which made
SPE commands look "unknown". The app therefore opens the port through a small .NET helper
(`resources/SerialHelper.exe`, sources in `tools/serial-helper/`, built with `tools\serial-helper\build.cmd`
— csc.exe from .NET Framework 4.x) that speaks a line protocol (`TX`/`DTR`/`RTS`/`Q` ↔ `OPENED`/`RX`/`ERR`/
`CLOSED`); `src/adapters/SerialHelperTransport.js` wraps it. Rebuild the helper after editing its source.

Diagnostic tools (for the station PC, no install needed):

| Tool | Use |
|---|---|
| `tools/probe/spe-probe.cmd -List`, `spe-probe.cmd COM3 10 > log` | PowerShell probe of an SPE port (read only: status key) |
| `node tools/spe-probe.js COM7 5` | the same through the serial helper, decoded state |
| `node tools/spe-diag.js COM7 [operate]` | raw byte/hex timestamps of an SPE session |
| `node tools/spe-replay.js spe-probe.log` | decode a probe log with the driver's own parser |
| `tools/probe/pgxl-probe.cmd 120 9008 log` | listen on a PGXL port, pretend to be a PGXL, log what a client (OpsLog) sends |
| `tools/probe/README.md` | how the probes were used |

### Screenshots

Every picture in this README and in `docs/manual/img/` is produced by `npm run manual` (Playwright,
`web-tests/manual.spec.js`; the three-amplifier shots come from the demo server `web-tests/serve-demo.js`:
clean, with an RF-KIT fault and 60 W in standby (fault and "armed" pictures) and in the operating state
(all three transmitting, Combiner mode on) for the live pictures):

| File | Shows |
|---|---|
| `panel.png` | single simulated SPE 2K-FA, in operate |
| `panel-3-amplifiers.png` | overview: two SPE 2K-FA and one RF-KIT RF2K-S |
| `panel-3-amplifiers-operating.png` | the same three transmitting (live meters, TX LEDs, Combiner mode on; `DEMO=operating`) |
| `spe-panel.png` | SPE Expert view box close-up (head, front panel, meters) |
| `spe-panel-operating.png` | SPE Expert box while transmitting (850 W, SWR, temperatures, TX LED) |
| `rfkit-panel.png` | RF-KIT view box close-up |
| `rfkit-panel-operating.png` | RF-KIT box while transmitting (600 W, SWR, temperature) |
| `rfkit-panel-fault.png` | RF-KIT with a fault: RESET highlighted, TUNE greyed out |
| `settings-tab.png` | Settings tab with three amplifiers and their PGXL ports |
| `settings-tab-combiner.png` | Settings tab with Combiner mode on (one group endpoint) |
| `activity.png` | Activity with confirmed, accepted and failed entries |
| `combiner-mode-on.png` | Combiner mode on: all amplifiers in operate, power level in step |
| `global-settings.png` | Global settings card: Auto operate and Combiner mode both on |
| `auto-operate-armed.png` | Auto operate armed by 60 W in standby |
| `conditions-fault.png` | Conditions per amplifier, RF-KIT fault text |

More background: `docs/manual/index.md` (the user manual with screenshots), `docs/protocol/
pgxl-client-expectations.md` (what PGXL clients expect), `.claude/context/architecture.md` (design and
decisions) and `progress.md` (session log).

## Troubleshooting

**SPE Expert: the amplifier stays offline.** The 2K-FA's USB port is an FTDI FT232 — the standard FTDI VCP
driver is all it needs (no SPE driver exists; SPE's own tool uses D2XX). Check the port in the Settings
row (Scan serial ports) and the log (`%APPDATA%\Paxx\paxx.log`). Known cause on the bench: a long (5 m) USB
cable made the device fail to enumerate ("device not functioning", code 10) — a short cable fixed it. A
device in an error state can be reset with an elevated `pnputil /remove-device` + `/scan-devices` (or
`/restart-device`) on the FTDI device. A port that is busy or the amplifier switched off is retried every
five seconds.

**SPE Expert: BAND − / + do nothing / "unknown outcome".** The 2K-FA follows the transceiver (CAT or its
frequency counter); the keys are acknowledged but the band stays. Paxx reports that honestly.

**SPE Expert: TUNE is refused.** The amplifier only tunes in standby ("TUNE needs the amplifier in
STANDBY"), and TUNE needs two clicks in Paxx (the first arms the key).

**SPE Expert: OFF switched it off, ON is greyed out or does nothing.** The protocol has no power-ON
command; ON sends the standard SPE power-on pulse on the serial control lines (DTR on 100 ms, DTR off +
RTS on 1000 ms, DTR on + RTS off). Greyed out means **Remote ON** is unticked in the amplifier's Settings
row (it is on by default) — tick it and Save & apply. If the pulse does not wake the amplifier, the
activity says "no answer after the remote-on pulse" (unknown outcome): check the USB/serial cable and
that the amplifier's power switch is on at the front panel. While the amplifier is off its box shows
offline and only **ON** and **OPERATE** stay usable (OPERATE wakes the amplifier and then switches it to
operate). With `remoteOn: false` the amplifier answers `not-supported` (HTTP API) / keeps ON greyed out.

**RF-KIT does not connect.** Open `http://<address>:<port>/info` in a browser on the same network — it must
answer a short JSON document; otherwise check address, HTTP port (default 8080) and the firewall. Paxx
shows the RF-KIT as offline and retries every two seconds. The link drops after three failed requests in a
row and the readings go to `-`.

**RF-KIT: an ANT button fails with "antenna is disabled" (409).** The amplifier refuses the switch right
now (disabled antenna, or not allowed in its current state); pick another antenna.

**RF-KIT: TUNE is greyed out or fails with "no tune route".** Only an amplifier whose REST server was
modified to accept the tune start can do it — tick *modified REST server (TUNE)* in the amplifier's
Settings row if yours is one. The amplifier's updater overwrites the modification.

**RF-KIT: an error text in Conditions.** The text is the amplifier's own message (High SWR, High Antenna
Reflection, Overheating, …). Fix the cause, then press RESET (two clicks).

**PGXL: OpsLog does not connect.** In OpsLog's amplifier list the PGXL needs the host of the Paxx computer
and the port from the Settings tab's "PGXL endpoints" line (normally `127.0.0.1` and `9008`). For clients on
another computer set the listen address to `0.0.0.0` (firewall: allow Paxx / TCP 9008+). If an endpoint
could not start, the Settings line says why (e.g. the port is in use by another program).

**PGXL: which port serves what?** Each amplifier row has its own PGXL port (9008, 9009, …). With Combiner
mode on, only the **first** amplifier's port is open and serves the whole group; the other ports come back
when combiner mode is off.

**The window does not start / an update misbehaves.** Check `%APPDATA%\Paxx\paxx.log`. The data folder
(menu *Open data folder*) holds `config.json`; an invalid file is reported on start with the reason (the log
names every issue). Deleting `config.json` gives a fresh first-start scan.

## Limits and open points

- The RF-KIT RF2K-S support follows the vendor REST API ("RFKIT API 0.9.0") and AetherSDR's design note; it
  is exercised against the simulator in the tests, **not yet on real RF-KIT hardware**. Open details from
  that design note: the unit strings the amplifier actually sends, the vocabulary of the `/data` status
  text, `false` vs `OFF` as tuner mode, real poll latency at 250 ms.
- The SPE power-on pulse sequence is AetherSDR's field-proven one (its design note §4, carried verbatim
  from a reference application and bench-checked there on a real 1.5K-FA: RTS carries the 1 s pulse, DTR
  high at rest is harmless). It has not been exercised on this station's 2K-FA yet; a real amplifier that
  stays silent after ON would show "no answer after the remote-on pulse".
- The HTTP API is unauthenticated and bound to `127.0.0.1` by default; put it behind a firewall / reverse
  proxy if you expose it to a network.
- Installers are built for Windows (x64) only. The code itself is plain Node.js and could run elsewhere.
- The 2K-FA's band follows the radio; Paxx does not open the amplifier's band setting (the keys are there,
  the amplifier ignores them on CAT).

## License and credits

MIT — see `LICENSE`. Protocol facts were taken from the SPE Expert Application Programmer's Guide, the
FlexRadio PowerGenius XL API documentation and the RF-KIT "RFKIT API and SDK Documentation" (0.9.0); the
RF-KIT reading follows AetherSDR's design note (`docs/architecture/rfkit-amplifier-design.md` in the
AetherSDR repository, GPL-3.0, documentation only — no code was copied). Measured details of a real 2K-FA
(status frame length, timing, PGXL replies) are recorded in the knowledge base entries
(`~/knowledge/proto/spe-expert.md`, `~/knowledge/proto/powergenius-xl.md`).

