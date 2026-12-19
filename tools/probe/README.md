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

**Checking the result right on the screen.** At the end the probe prints a summary of what it received:

```
# summary: rx_bytes=1520 status_frames=18 checksum_ok=18 checksum_bad=0
# status: ,20K,S,R,x,1,00,1a,0r,L,0000, 0.00, 0.00, 0.0, 0.0,033,000,000,N,N,
# communication works: valid status frames received
```

`# communication works: valid status frames received` plus a `# status:` line means the wiring, baud rate and
protocol are fine. `# no bytes received` means wrong COM port, amplifier off or another program holds the
port; `# bytes received but no valid status frame` means wrong baud rate. The whole output goes into the log
(also with the 4th parameter: `spe-probe.cmd COM3 10 115200 spe-probe.log`), so send the log in every case.

Without an amplifier at hand: `spe-probe.cmd -SelfTest` checks the frame scanner with a built-in sample
(`selftest ok: frames=1 ...`).

The log is decoded on the Paxx side with `node tools/spe-replay.js spe-probe.log` (same frame decoder and
status parser as the driver).

## PowerGenius XL capture (OpsLog configured as PGXL)

With the current setup OpsLog drives the Expert over a COM port. For the bridge, OpsLog has to be
configured for a **PowerGenius XL** (direct TCP, default port 9008) - and that is exactly what this probe
listens for. It pretends to be a PGXL, logs every line OpsLog sends and answers in the documented formats
(banner `V3.9.9\r\n`, requests `C<seq>|<command>\n`, replies `R<seq>|0|<message>`) with placeholder data
(`nickname=PAXX_PROBE`, state STANDBY, band 20 m). It answers `info`, `setup read`, `status`, the
configuration reads and `setup ...` writes (fan mode / nickname change its state, like a real amplifier)
- reply formats as in the AetherSDR protocol tests (`docs/protocol/pgxl-client-expectations.md`). OpsLog's
own command `operate=1` / `operate=0` switches the probe between `state=IDLE` and `state=STANDBY`, so the
OpsLog status chip turns green/orange as on a real amplifier. The goal is the capture of OpsLog's command
set and its expectations, not an exact amplifier.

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

The probe serves **several connections at the same time** (OpsLog opens more than one; each connection gets
its own banner `V3.9.9` and its own line buffer). Every log line names the client port:
`CONNECT <ms> :<port> ...`, `RX <ms> :<port> <line>`, `TX <ms> :<port> <line>`, `DISCONNECT <ms> :<port>`.
Everything OpsLog sends becomes visible, including commands that are not in the API document (`R<seq>|0|`
with an empty message is the probe's answer to commands it does not know).

If OpsLog still says *not connected* with `read tcp 127.0.0.1:<port> -> 127.0.0.1:9008 i/o timeout`, look into
the log: which connections arrived, what did each one send after the banner, and did one of them stay silent?
That is the information the next probe version is built from - send the log anyway.

## Alternative without PowerShell: Node probe

On a PC with Node.js and the Paxx project (`npm install` once):

```
node tools/spe-probe.js COM3 10 > spe-probe.log
```

It does the same (same framing, DTR/RTS low) and prints the decoded state directly. The PowerShell log is
the one to decode with `tools/spe-replay.js`.
