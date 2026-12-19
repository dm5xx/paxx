# Paxx

Amplifier control and bridge for the amateur-radio station.

- **Front panel for the SPE Expert 2K-FA**: an Electron app that shows a control panel modelled on the
  amplifier and operates it (standby/operate, power on/off, band, antenna, input, power level, TUNE, meters).
- **HTTP API**: the same commands and the live state, for other station software.
- **PowerGenius XL emulation**: a third-party program configured for a PowerGenius XL (TCP port 9008)
  talks to Paxx, and Paxx translates the commands to the connected amplifier and the status back.

The bridge is built around small interfaces (amplifier driver on one side, exposed protocol on the other),
so more amplifiers (e.g. OM Power) and more directions can be added.

## Status

Work in progress - see `.claude/context/progress.md` for the phase the project is in.

## Run from the sources

```
npm install
npm start           # local server + UI on a free port, prints the URL
npm run app         # Electron app (single instance, own window)
```

## Tests

```
npm test            # node --test with coverage gate and code-index check
npm run test:fast   # unit tests only
```

No CI: all checks run locally before a push.

## License

MIT - see `LICENSE`. Protocol facts were taken from the SPE Application Programmer's Guide and the
FlexRadio PowerGenius XL API documentation; sources are recorded in the shared knowledge base
(`~/knowledge/proto/spe-expert.md`, `~/knowledge/proto/powergenius-xl.md`).
