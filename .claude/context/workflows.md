# Workflows

| Task | Command | Notes |
|---|---|---|
| Install deps | `npm install` | needs network; Electron binary is downloaded on first `npx electron` / `npm run app` |
| Run server | `npm start` | standalone, prints the URL (port 0 = free port; `PAXX_PORT`, `PAXX_HOST`, `PAXX_DATA_DIR`) |
| Run app | `npm run app` | Electron; data in `%APPDATA%/Paxx` |
| Unit tests | `npm test` | node --test + coverage gate + code-index check |
| Fast tests | `npm run test:fast` | no coverage, no index check |
| UI tests | `npm run test:ui` | Playwright (chromium already in %LOCALAPPDATA%\\ms-playwright), server on 3100 with simulator |
| Manual screenshot | `npm run manual` | fresh server on 3102, writes docs/manual/img/panel.png |
| Code index | `python tools/gen_context.py` | regenerate `.claude/context/code-index.md` after adding files/exports |
| Package | `npm run dist` | electron-builder NSIS, `--publish never` (release: see the release skill) |

## Gotchas

- `gh ... 2>&1 | Select-Object` in PowerShell marks stderr output as an error; check `git status -sb` instead.
- Coverage gate fails a file no test loaded at all, and every file below 60 % lines.
- Node's `fetch` cannot send a path with `..`; test path traversal with an encoded `/..%2F...` URL.
