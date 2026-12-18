#!/bin/sh
# Start the Portal bridge with the SBCL runtime matching this Linux guest.
set -eu
case "$(uname -m)" in
  aarch64|arm64) arch=arm64 ;;
  x86_64) arch=amd64 ;;
  *) echo "Unsupported SBCL architecture" >&2; exit 1 ;;
esac
export SBCL_HOME="$BUNDLE_ROOT/dist/$arch"
export SBCL="$SBCL_HOME/sbcl"
exec bun "$BUNDLE_ROOT/dist/agent.js"
