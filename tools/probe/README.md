# Probe tools for the station PC

Small, self-contained tools for a PC that has the amplifier (or another station program) attached. Copy the
whole `probe` folder, no installation is needed (Windows PowerShell is built in).

## SPE Expert over USB: read-only status log

OpsLog currently holds the amplifier's COM port. **Disconnect the amplifier in OpsLog** (or close OpsLog, or
switch its amplifier to PowerGenius XL as described below) before starting the probe: only one program can
have the port.

1. Close every program that uses the amplifier's serial port (OpsLog's COM amplifier, the manufacturer's
   terminal, ...). The amplifier's USB and RS232 ports cannot be used at the same time.
2. Switch the amplifier on.
3. In a terminal in this folder run:

   ```
   spe-probe.cmd -List
   spe-probe.cmd COM3 10 > spe-probe.log
   ```

   Replace `COM3` with the port that `-List` showed; `10` is the capture time in seconds.

The probe opens the port with DTR and RTS **low** (they are the amplifier's remote-on control lines; opening
the port must not pulse them and it does not), sends only the STATUS key (`55 55 55 01 90 90`) every 500 ms
and writes every received byte chunk to the log as hex (`RX <ms> <len> <hex bytes>`). It sends no other key,
so it changes nothing on the amplifier.

If the port does not open or another program holds it, the log contains an `# error:` line - send that log
too. The log is decoded on the Paxx side with `node tools/spe-replay.js spe-probe.log` (same frame decoder
and status parser as the driver).

## PowerGenius XL capture (OpsLog configured as PGXL)

With the current setup OpsLog drives the Expert over a COM port. For the bridge, OpsLog has to be
configured for a **PowerGenius XL** (direct TCP, default port 9008) - and that is exactly what this probe
listens for. It pretends to be a PGXL, logs every line OpsLog sends and answers in the documented formats
(banner `V3.9.9\r\n`, requests `C<seq>|<command>\n`, replies `R<seq>|0|<message>`) with placeholder data
(`nickname=PAXX_PROBE`, state STANDBY, band 20 m). The goal is the capture of OpsLog's command set and its
expectations, not an exact amplifier.

1. Start the probe first (it listens for 120 seconds):

   ```
   pgxl-probe.cmd 120 9008 pgxl-probe.log
   ```

2. In OpsLog set the amplifier to **PowerGenius XL**, address **127.0.0.1** (same PC; no firewall question),
   port 9008, no password. Make sure the old Expert/COM amplifier is not the active one - with the COM port
   free the SPE probe can then run there too.
3. Use the amplifier card in OpsLog: switch standby/operate, change the fan mode, whatever it offers; watch
   the probe window - every line shows up as `RX`.
4. Wait until the capture time is over (or press Ctrl+C), then send `pgxl-probe.log`.

The log holds `CONNECT` / `RX <ms> <line>` / `TX <ms> <line>` / `DISCONNECT` lines. Everything OpsLog sends
becomes visible, including commands that are not in the API document (`R<seq>|0|` with an empty message is
the probe's answer to commands it does not know).

## Alternative without PowerShell: Node probe

On a PC with Node.js and the Paxx project (`npm install` once):

```
node tools/spe-probe.js COM3 10 > spe-probe.log
```

It does the same (same framing, DTR/RTS low) and prints the decoded state directly. The PowerShell log is
the one to decode with `tools/spe-replay.js`.
