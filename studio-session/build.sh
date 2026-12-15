#!/bin/bash
# Builds what the bundle ships: kit/ (the packed samples), dist/stage.html (the
# scene) and dist/agent.js (the harness). Run before `aex run .`, `aex pack .`
# or `aex publish .`. Needs ffmpeg on the PATH (scripts/pack-kit.ts).
set -euo pipefail
cd "$(dirname "$0")"
bun run build
echo "built: kit/, dist/stage.html and dist/agent.js"
