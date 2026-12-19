# Probe tools for the station PC

Small, self-contained tools for a PC that has the amplifier (or another station program) attached. Copy the
whole `probe` folder, no installation is needed (Windows PowerShell is built in).

## SPE Expert over USB: read-only status log

1. Close every program that uses the amplifier's serial port (the manufacturer's terminal, logging software
   with the amplifier configured, ...). The amplifier's USB and RS232 ports cannot be used at the same time.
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

## Alternative without PowerShell: Node probe

On a PC with Node.js and the Paxx project (`npm install` once):

```
node tools/spe-probe.js COM3 10 > spe-probe.log
```

It does the same (same framing, DTR/RTS low) and prints the decoded state directly. The PowerShell log is
the one to decode with `tools/spe-replay.js`.
