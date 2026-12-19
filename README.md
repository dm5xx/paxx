# Paxx

Amplifier control and bridge for the amateur-radio station.

- **Front panel for the SPE Expert 2K-FA / 1.3K-FA and the RF-KIT RF2K-S**: an Electron app with one view
  box per amplifier found (front panel, hint line, its own meters) and two global switches - Auto operate
  and Combiner mode (operate/standby and power level in step on all amplifiers). The SPE Expert is driven
  on its serial port, the RF-KIT over its REST API (HTTP port 8080, vendor document "RFKIT API 0.9.0").
- **HTTP API**: the same commands and the live state, for other station software.
- **PowerGenius XL emulation**: a third-party program configured for a PowerGenius XL (TCP) talks to Paxx,
  and Paxx translates the commands to the connected amplifier and the status back. Every amplifier has its
  own endpoint and port; with Combiner mode on, one endpoint (the first amplifier's port) serves the group.

The bridge is built around small interfaces (amplifier driver on one side, exposed protocol on the other),
so more amplifiers (e.g. OM Power) and more directions can be added.

## Status

Work in progress - see `.claude/context/progress.md` for the phase the project is in.

## Run from the sources

```
npm install
npm start           # normal start: scans the serial ports on the first run, config in ./data/config.json,
                    # PGXL endpoint on TCP 9008, UI on a free port (prints the URL)
npm run app         # Electron app (single instance, own window; same config in %APPDATA%\Paxx\data)
```

Without any hardware (demo / tests): `PAXX_AMPLIFIER=simulator PAXX_PGXL_PORT=off npm start`.
A packaged Windows installer comes from `npm run dist` (electron-builder, `dist/Paxx-Setup-<version>.exe`):
install it and start Paxx - the first start scans the COM ports for SPE amplifiers, everything else is
changed in the Settings tab of the app.

## Tests

```
npm test            # node --test with coverage gate and code-index check
npm run test:fast   # unit tests only
```

No CI: all checks run locally before a push.

## License

MIT - see `LICENSE`. Protocol facts were taken from the SPE Application Programmer's Guide, the FlexRadio
PowerGenius XL API documentation and the RF-KIT "RFKIT API and SDK Documentation" (0.9.0); sources are
recorded in the shared knowledge base (`~/knowledge/proto/spe-expert.md`,
`~/knowledge/proto/powergenius-xl.md`). The RF-KIT reading follows AetherSDR's design note
(`docs/architecture/rfkit-amplifier-design.md`, GPL-3.0, documentation only).
