# CafeRide

OS-agnostic cycling-trainer dashboard. A C++ server reads BLE sensors (Saris
smart trainers, heart-rate straps) via [SimpleBLE](https://simpleble.org) and
streams live telemetry over a binary WebSocket protocol. The desktop app is an
Electron shell around a Vite + TypeScript renderer (dashboard + pop-out HUD).

```
server/              C++ backend (SimpleBLE → WebSocket)
clients/
  renderer/          Vite + TypeScript UI (dashboard + HUD pages, shared styles)
  desktop/           Electron main process / preloads / windows
packages/core/       @caferide/core — protocol + TelemetryClient + effort palette
tools/spike/         throwaway SimpleBLE probe
docs/                architecture + wire-protocol spec
scripts/             dev runner + protocol smoke test
```

## Build & run

```sh
./scripts/dev.sh                 # build, test, launch the desktop app, verify
./scripts/dev.sh SMOKE=0         # skip the end-to-end smoke test
BACKEND_ARGS="--mock" ./scripts/dev.sh   # demo data (no trainer needed)
DESKTOP=0 ./scripts/dev.sh       # server + renderer dev server only (no Electron)
```

The runner:

1. builds the C++ server and runs the unit tests (`ctest`, no hardware),
2. typechecks the renderer,
3. builds the renderer (`index.html` dashboard + `hud.html`) and the Electron shell,
4. starts the server (real BLE by default) and the renderer Vite dev server,
5. launches the desktop app (dashboard window + pop-out HUD),
6. runs the protocol smoke test against a throwaway mock backend (never touches
   the live backend or your workout library).

### Manual

```sh
# server
cmake -S . -B build && cmake --build build -j
./build/bin/caferide-backend --mock          # mock data, port 9002
./build/bin/caferide-backend --device Hammer --hr Polar --scan 8   # real BLE

# unit tests (C++ server, then renderer/shared TS modules via Vitest)
ctest --test-dir build --output-on-failure
npm test

# renderer dev server (dashboard at http://localhost:5173, HUD at /hud.html)
cd clients/renderer && npm install && npm run dev

# desktop shell (after building renderer)
cd clients/renderer && npm run build
cd ../desktop && npm run build && CAFERIDE_DASHBOARD_URL=http://localhost:5173 npm start
```

## Layout

See [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) for the full design and
milestones, [`docs/WORKOUT_EXPERIENCE.md`](docs/WORKOUT_EXPERIENCE.md) for the
user workout flow/experience design, and [`docs/protocol.md`](docs/protocol.md)
for the wire protocol.

Free Ride trails are data-driven: `clients/renderer/src/game/pixel-trail/trails.json`
defines each route's finite distance, elevation profile, sections and difficulty so a
future sandbox trail builder can edit or re-author the catalog. See
[`docs/WORKOUT_EXPERIENCE.md`](docs/WORKOUT_EXPERIENCE.md) for the trail/elevation design.

## License

CafeRide is free software: you can redistribute it and/or modify it under the
terms of the GNU General Public License as published by the Free Software
Foundation, version 3 of the License (GPL-3.0-only).

Copyright (C) 2026 Luka Milosevic.

See [`LICENSE`](LICENSE) for the full license text. This program is distributed
in the hope that it will be useful, but WITHOUT ANY WARRANTY; without even the
implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.

## Notes

- **macOS**: the server embeds an `Info.plist` so the Bluetooth permission
  prompt works; grant Bluetooth access in System Settings on first run.
- **SimpleBLE** is optional at build time — without it the server still builds
  in mock-only mode.
- A trainer already paired to Zwift/another app can't be connected simultaneously;
  disconnect it there first.
- **macOS fullscreen** uses the standard native Electron fullscreen (green button,
  `Ctrl+Cmd+F` / View → Toggle Full Screen, or `Esc` to exit). The menu bar and native
  close/minimize/full-screen buttons slide in when the pointer reaches the top edge.
