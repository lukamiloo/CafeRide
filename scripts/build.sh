#!/usr/bin/env bash
#
# Interactive CafeRide packaging helper.
#
# Asks which build you want, installs JS dependencies when needed, optionally
# selects the SimpleBLE mode, then runs the matching npm packaging command.
# Run from anywhere:
#
#   ./scripts/build.sh

set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

case "$(uname -s)" in
    Linux) PLATFORM="linux" ;;
    Darwin) PLATFORM="macos" ;;
    MINGW*|MSYS*|CYGWIN*) PLATFORM="windows" ;;
    *)
        echo "error: unsupported host platform: $(uname -s)" >&2
        exit 1
        ;;
esac

usage() {
    cat <<'EOF'
Usage: ./scripts/build.sh [--help]

Interactively choose a CafeRide build and run the matching packaging command.
EOF
}

if [[ "${1:-}" == "--help" || "${1:-}" == "-h" ]]; then
    usage
    exit 0
fi

if [[ $# -gt 0 ]]; then
    usage >&2
    exit 1
fi

if ! command -v node >/dev/null 2>&1 || ! command -v npm >/dev/null 2>&1; then
    echo "error: Node.js and npm are required. Install Node 22.12+ and retry." >&2
    exit 1
fi

if [[ ! -d "$ROOT/node_modules" ]]; then
    echo "==> Installing JS dependencies (npm ci)"
    npm ci
fi

# Menu entry arrays keep the prompt platform-aware while executing the exact
# repository npm scripts documented in docs/PACKAGING.md.
LABELS=()
COMMANDS=()
KINDS=()

add_option() {
    LABELS+=("$1")
    COMMANDS+=("$2")
    KINDS+=("$3")
}

case "$PLATFORM" in
    linux)
        add_option "Unpacked Linux app (fast, for local testing)" "npm run package:dir" "package"
        add_option "Linux installers (.AppImage + .deb)" "npm run package:linux" "package"
        add_option "Packaged runtime smoke test (build + verify)" "npm run package:smoke" "package"
        add_option "Smoke test existing unpacked build" "npm run package:smoke -- --skip-build" "smoke-only"
        add_option "Build only (backend + renderer + desktop)" "npm run package:prepare" "prepare"
        ;;
    macos)
        add_option "Unpacked macOS .app (current arch)" "npm run package:dir" "package"
        add_option "macOS .dmg (current arch)" "npm run package:mac" "package"
        add_option "macOS .dmg (arm64)" "npm run package:mac:arm64" "package"
        add_option "macOS .dmg (x64)" "npm run package:mac:x64" "package"
        add_option "Build only (backend + renderer + desktop)" "npm run package:prepare" "prepare"
        ;;
    windows)
        add_option "Unpacked Windows app (current arch)" "npm run package:dir" "package"
        add_option "Windows NSIS installer (requires backend Windows port)" "npm run package:win" "package"
        add_option "Build only (backend + renderer + desktop)" "npm run package:prepare" "prepare"
        ;;
esac

add_option "Clean generated packaging output" "__clean__" "clean"
add_option "Quit" "__quit__" "quit"

echo "CafeRide packaging helper"
echo "Host platform: $PLATFORM"
echo
for i in "${!LABELS[@]}"; do
    printf '  %d) %s\n' "$((i + 1))" "${LABELS[$i]}"
done
echo

selection=""
while true; do
    if ! IFS= read -r -p "Choose a build [1-${#LABELS[@]}]: " selection; then
        echo
        exit 0
    fi
    selection="${selection//[[:space:]]/}"
    if [[ "$selection" =~ ^[0-9]+$ ]] && (( selection >= 1 && selection <= ${#LABELS[@]} )); then
        break
    fi
    echo "Invalid selection. Enter a number from 1 to ${#LABELS[@]}."
done

index=$((selection - 1))
kind="${KINDS[$index]}"
command="${COMMANDS[$index]}"

if [[ "$kind" == "quit" ]]; then
    exit 0
fi

if [[ "$kind" == "clean" ]]; then
    targets=(
        "clients/desktop/release"
        "clients/desktop/staging"
        "build/packaged-backend"
    )
    echo
    echo "This will remove generated packaging output:"
    for target in "${targets[@]}"; do
        echo "  - $target"
    done
    read -r -p "Continue? [y/N]: " confirm || confirm=""
    case "${confirm,,}" in
        y|yes)
            for target in "${targets[@]}"; do
                rm -rf "$ROOT/$target"
            done
            echo "Cleaned generated packaging output."
            ;;
        *)
            echo "Cancelled."
            ;;
    esac
    exit 0
fi

if [[ "$kind" == "package" ]]; then
    echo
    echo "SimpleBLE (real BLE) mode for the packaged backend:"
    echo "  1) Auto — use SimpleBLE if available, otherwise mock-only [default]"
    echo "  2) Require SimpleBLE — fail instead of falling back"
    echo "  3) Mock-only — explicitly disable SimpleBLE"
    ble_choice=""
    read -r -p "Choose BLE mode [1]: " ble_choice || ble_choice=""
    ble_choice="${ble_choice:-1}"
    case "$ble_choice" in
        1) ;;
        2) export CAFERIDE_REQUIRE_SIMPLEBLE=1 ;;
        3) export CAFERIDE_DISABLE_SIMPLEBLE=1 ;;
        *)
            echo "Invalid BLE mode selection; expected 1, 2 or 3." >&2
            exit 1
            ;;
    esac
fi

echo
echo "==> Running: $command"
# The command strings are fixed menu entries defined above.
eval "$command"

case "$kind" in
    package)
        echo
        echo "==> Build complete."
        if [[ -d "$ROOT/clients/desktop/release" ]]; then
            echo "Output directory: $ROOT/clients/desktop/release"
            find "$ROOT/clients/desktop/release" -maxdepth 2 -mindepth 1 \
                \( -type f -o -type d \) -printf '  %p\n' 2>/dev/null | head -40 || true
        fi
        if [[ "$PLATFORM" == "linux" ]]; then
            echo
            echo "Install the .deb with:"
            echo "  sudo apt install ./clients/desktop/release/caferide-desktop_<version>_amd64.deb"
            echo "Run the .AppImage with:"
            echo "  chmod +x clients/desktop/release/CafeRide-<version>.AppImage && ./clients/desktop/release/CafeRide-<version>.AppImage"
        fi
        ;;
    smoke-only)
        ;;
    prepare)
        echo
        echo "==> Build preparation complete."
        ;;
esac
