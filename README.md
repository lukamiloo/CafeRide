# CafeRide

OS-agnostic cycling-trainer dashboard. A C++ server reads BLE sensors (Saris
smart trainers, heart-rate straps) via [SimpleBLE](https://simpleble.org) and
streams live telemetry over a binary WebSocket protocol to one or more clients.
The web dashboard is built with Vite + TypeScript.

```
server/            C++ backend (SimpleBLE → WebSocket)
clients/web/       Vite + TypeScript dashboard
tools/spike/       throwaway SimpleBLE probe
docs/              architecture + wire-protocol spec
scripts/           dev runner + protocol smoke test
```

## Build & run

```sh
./scripts/dev.sh                 # build, test, run server + web client, verify
./scripts/dev.sh SMOKE=0         # skip the end-to-end smoke test
BACKEND_ARGS="--mock" ./scripts/dev.sh   # demo data (no trainer needed)
```

The runner:

1. builds the C++ server,
2. runs the unit tests (`ctest` — protocol + BLE parsers, no hardware),
3. typechecks the web client,
4. starts the server (real BLE by default) and the Vite dev server,
5. runs the end-to-end protocol smoke test.

Then open http://localhost:5173. The server listens on :9002.

### Manual

```sh
# server
cmake -S . -B build && cmake --build build -j
./build/bin/caferide-backend --mock          # mock data, port 9002
./build/bin/caferide-backend --device Hammer --hr Polar --scan 8   # real BLE

# unit tests
ctest --test-dir build --output-on-failure

# web client
cd clients/web && npm install && npm run dev
```

## Layout

See [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) for the full design and
milestones, and [`docs/protocol.md`](docs/protocol.md) for the wire protocol.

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
