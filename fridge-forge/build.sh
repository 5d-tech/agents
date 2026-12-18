#!/bin/bash
# Builds everything the bundle ships, then runs the harness tests.
#   ./build.sh            scene + harness + tests
#   ./build.sh --no-test  skip the tests
# Needs pnpm (for app/, which is outside the Bun workspace), bun, and
# `bun install` at the repository root. Run before `aex pack .`, `aex run .`
# or `aex publish .`.
set -euo pipefail
cd "$(dirname "$0")"
bun run build
if [ "${1:-}" != "--no-test" ]; then bun test harness; fi
echo "built: scene/kitchen, dist/agent.js and dist/photon_rs_bg.wasm"
