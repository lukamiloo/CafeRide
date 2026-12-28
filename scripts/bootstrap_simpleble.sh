#!/usr/bin/env bash
#
# Build and install the pinned SimpleBLE release into a local prefix for
# reproducible packaged-backend builds.
#
# Usage:
#   ./scripts/bootstrap_simpleble.sh
#   SIMPLEBLE_PREFIX="$PWD/.cache/simpleble/1.4.0" ./scripts/bootstrap_simpleble.sh
#   SIMPLEBLE_PREFIX="$PWD/.cache/simpleble/1.4.0" npm run package:prepare
#
# Defaults to SimpleBLE 1.4.0 (tag v1.4.0, commit
# 53625c90ff922256baf1a1081b9dcee263390298) installed under
# .cache/simpleble/1.4.0. Needs git, CMake >= 3.21 and a C/C++ compiler:
#   - Linux: pkg-config and the D-Bus development package (libdbus-1-dev on
#     Debian/Ubuntu) for the BlueZ/D-Bus backend.
#   - macOS: Xcode Command Line Tools (clang plus the CoreBluetooth, IOBluetooth
#     and IOKit frameworks); no pkg-config or D-Bus headers are needed.
# Requires network access only when the source/prefix is missing.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
VERSION="${SIMPLEBLE_VERSION:-1.4.0}"
EXPECTED_COMMIT="${SIMPLEBLE_COMMIT:-53625c90ff922256baf1a1081b9dcee263390298}"
REPO_URL="${SIMPLEBLE_REPO_URL:-https://github.com/simpleble/simpleble.git}"
PREFIX="${SIMPLEBLE_PREFIX:-$ROOT/.cache/simpleble/$VERSION}"
SOURCE_DIR="${SIMPLEBLE_SOURCE_DIR:-$ROOT/.cache/simpleble-src/$VERSION}"
BUILD_DIR="${SIMPLEBLE_BUILD_DIR:-$ROOT/.cache/simpleble-build/$VERSION}"

if [[ "$VERSION" != "1.4.0" ]]; then
  EXPECTED_COMMIT="${SIMPLEBLE_COMMIT:-}"
fi

if [[ -f "$PREFIX/lib/cmake/simpleble/simpleble-config.cmake" ||
      -f "$PREFIX/lib64/cmake/simpleble/simpleble-config.cmake" ]]; then
  echo "SimpleBLE $VERSION already installed at $PREFIX"
  echo "Use it with: SIMPLEBLE_PREFIX=\"$PREFIX\" npm run package:prepare"
  exit 0
fi

for tool in git cmake; do
  if ! command -v "$tool" >/dev/null 2>&1; then
    echo "error: required tool '$tool' not found in PATH" >&2
    exit 1
  fi
done

if [[ ! -d "$SOURCE_DIR/.git" ]]; then
  echo "==> Cloning SimpleBLE v$VERSION"
  mkdir -p "$(dirname "$SOURCE_DIR")"
  git clone --depth 1 --branch "v$VERSION" "$REPO_URL" "$SOURCE_DIR"
fi

if [[ -n "$EXPECTED_COMMIT" ]]; then
  ACTUAL_COMMIT="$(git -C "$SOURCE_DIR" rev-parse HEAD)"
  if [[ "$ACTUAL_COMMIT" != "$EXPECTED_COMMIT" ]]; then
    echo "error: SimpleBLE commit mismatch at $SOURCE_DIR" >&2
    echo "       expected $EXPECTED_COMMIT for v$VERSION, got $ACTUAL_COMMIT" >&2
    echo "       remove $SOURCE_DIR and rerun, or set SIMPLEBLE_COMMIT explicitly." >&2
    exit 1
  fi
fi

SOURCE_VERSION="$(tr -d '[:space:]' < "$SOURCE_DIR/VERSION")"
if [[ "$SOURCE_VERSION" != "$VERSION" ]]; then
  echo "error: SimpleBLE source VERSION is '$SOURCE_VERSION', expected '$VERSION'" >&2
  exit 1
fi

echo "==> Building SimpleBLE $VERSION (static release)"
cmake -S "$SOURCE_DIR/simpleble" -B "$BUILD_DIR" \
  -DCMAKE_BUILD_TYPE=Release \
  -DCMAKE_INSTALL_PREFIX="$PREFIX" \
  -DBUILD_SHARED_LIBS=OFF \
  -DSIMPLEBLE_TEST=OFF \
  -DSIMPLEBLE_INSTALL=ON
JOBS="$(sysctl -n hw.ncpu 2>/dev/null || getconf _NPROCESSORS_ONLN 2>/dev/null || echo 2)"
cmake --build "$BUILD_DIR" --parallel "$JOBS"
cmake --install "$BUILD_DIR"

echo "==> SimpleBLE $VERSION installed at $PREFIX"
echo "    Build the packaged backend with:"
echo "      SIMPLEBLE_PREFIX=\"$PREFIX\" npm run package:prepare"
