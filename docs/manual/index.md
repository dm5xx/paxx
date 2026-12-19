# Paxx manual

Paxx controls a linear amplifier. It shows a panel modelled on the amplifier's own front panel, shows the
live values and lets you press the amplifier's keys from the computer. The same commands are also available
through the HTTP API (`/api/v1/...`) and, later, through the emulated PowerGenius XL port - direct use and
bridging run at the same time.

## The front panel

![Front panel](img/panel.png)

The panel is drawn from the amplifier that answered: an SPE Expert 2K-FA (or 1.3K-FA) gets the layout of the
real front panel, any other amplifier gets the generic panel with the same controls. A key that the
connected amplifier cannot do is greyed out - its tooltip says why ("not supported by this amplifier", or
"no Paxx command yet" for keys the HTTP API does not offer so far, like the menu keys and the L/C tune keys).

**The display (middle).** Like the amplifier's LCD: brand and model on top, the mode in the middle
(Standby, Operate or Transmit) and the status cells below - input, band, antenna, CAT, output power, SWR at
the antenna and the PA temperature. A cell shows `-` when the amplifier does not report that value.

**The left keys (Fully automatic).** INPUT and ANT step to the next input port and antenna port.
BAND - and BAND + move one band down or up. TUNE starts the antenna tuner.

**The right keys (Linear amplifier).** POWER steps through the power levels. ON switches the amplifier on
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

## Conditions

The amplifier's warnings and alarms in plain words (for example "Overheating", "SWR at the antenna"). While
nothing is wrong it says "No warnings, no alarms." On the right: the link state and when the state was
updated last.

## Activity

Every key you press appears here with its outcome:

- **confirmed** - the amplifier reported the result back.
- **accepted** - the amplifier echoed the key; the status string has no field to prove the result (TUNE,
  backlight, switch off).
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

## Screenshots

The picture above is produced by a script, not by hand: `npm run manual` starts a fresh Paxx with the
simulated SPE 2K-FA, switches it to operate and writes `docs/manual/img/panel.png`.
