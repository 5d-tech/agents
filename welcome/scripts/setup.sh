#!/bin/bash
# Makes the run log folder, then installs the workspace. Run once per checkout.
#   ./scripts/setup.sh                       ./runs is a plain folder
#   RUNS_DIR=/path/to/runs ./scripts/setup.sh  ./runs links to a folder shared by several checkouts
set -euo pipefail
cd "$(dirname "$0")/.."
if [ -n "${RUNS_DIR:-}" ]; then
  mkdir -p "$RUNS_DIR"
  ln -sfn "$RUNS_DIR" runs
else
  mkdir -p runs
fi
# The SDKs are workspace packages: one install at the repository root.
(cd ../.. && bun install)
echo "runs: $(cd runs && pwd -P)"
