"""Unpack the slimmed Blender archive offline with the bundled zstd, preserving its internal library links."""

import os
import subprocess
import tarfile

ARCHIVE = "dist/blender-4.5.17-linux-x64.tar.zst"
# zstd links only the libraries staged beside it; Blender's dist/lib stays separate.
env = dict(os.environ, LD_LIBRARY_PATH="dist/zstd")
with subprocess.Popen(
    ["dist/zstd/zstd", "-dcq", ARCHIVE], stdout=subprocess.PIPE, env=env
) as unzstd:
    with tarfile.open(fileobj=unzstd.stdout, mode="r|") as archive:
        archive.extractall("dist", filter="data")
if unzstd.returncode:
    raise SystemExit(f"zstd exited with {unzstd.returncode} while unpacking {ARCHIVE}")
