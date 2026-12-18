"""Stage a slimmed Blender archive, the shared libraries a minimal guest lacks, and zstd to unpack it."""

import base64
import fnmatch
import hashlib
import json
import os
import shutil
import subprocess
import sys
import tarfile
import tempfile
from pathlib import Path

DIST = Path("dist")
CACHE = DIST / "cache"
BLENDER = "blender-4.5.17-linux-x64"
BLENDER_URL = f"https://download.blender.org/release/Blender4.5/{BLENDER}.tar.xz"
BLENDER_SHA256 = "b7d09d1aa7c346fed1e56390e815dbf1589d47324734fbad9e2007fe75ca0b8d"
SLIM = DIST / f"{BLENDER}.tar.zst"
# Level 19 with a 2^27 window: the largest window a default zstd decoder
# accepts, so the guest needs no decoder flags.
ZSTD_ARGS = ["-19", "--long=27", "-T0", "-q", "-f"]

# Parts of the official archive that a headless CPU render never loads.
# Patterns match paths inside the archive's top folder. Keep everything the
# blender binary links directly: it links the oneAPI kernels and SYCL runtime
# (libcycles_kernel_oneapi_aot.so, libsycl.so.8, libur_loader), so they stay.
UNUSED = (
    # GPU kernels and back ends; render.py sets cycles.device = 'CPU'.
    "4.5/scripts/addons_core/cycles/lib/*",
    "lib/libhiprt64.so",
    "lib/libOpenImageDenoise_device_cuda*",
    "lib/libOpenImageDenoise_device_hip*",
    "lib/libOpenImageDenoise_device_sycl*",
    # Software OpenGL for the blender-softwaregl wrapper; the agent runs blender.
    "blender-softwaregl",
    "lib/mesa/*",
    "blender-thumbnailer",
    # Static Python libraries, only used to compile extensions.
    "4.5/python/lib/libpython3.11.a",
    "4.5/python/lib/python3.11/config-3.11-x86_64-linux-gnu/libpython3.11.a",
    # Interface translations and Python modules for tests and desktop tools.
    "4.5/datafiles/locale/*",
    "4.5/python/lib/python3.11/test/*",
    "4.5/python/lib/python3.11/idlelib/*",
    "4.5/python/lib/python3.11/tkinter/*",
    "4.5/python/lib/python3.11/ensurepip/*",
    "4.5/python/lib/python3.11/lib2to3/*",
)


def fetch(url, digest, directory):
    """Cache verified downloads, including across repeat builds."""
    directory.mkdir(parents=True, exist_ok=True)
    target = directory / url.split("/")[-1]
    if not target.exists():
        subprocess.run(["curl", "-fsSL", "--retry", "3", "-o", target, url], check=True)
    with target.open("rb") as stream:
        if hashlib.file_digest(stream, "sha256").hexdigest() != digest:
            target.unlink()
            raise ValueError(f"Checksum mismatch for {url}")
    return target


def replace(source, target, mode):
    """Write target through a temporary file, so a running program never sees it half-written."""
    with tempfile.NamedTemporaryFile(dir=target.parent, delete=False) as temp:
        with source.open("rb") as stream:
            shutil.copyfileobj(stream, temp)
    os.chmod(temp.name, mode)
    Path(temp.name).replace(target)


def library(path, digest, folder, programs=()):
    """Copy a Debian package's SONAME files and any named programs it has, dereferencing links that axe cannot pack."""
    package = fetch("https://deb.debian.org/debian/" + path, digest, CACHE)
    with tempfile.TemporaryDirectory() as unpacked:
        subprocess.run(["dpkg-deb", "-x", package, unpacked], check=True)
        root = Path(unpacked)
        for binary in root.glob("**/x86_64-linux-gnu/lib*.so.*"):
            if binary.suffix[1:].isdigit() and binary.name.count(".") == 2:
                replace(binary, folder / binary.name, 0o644)
        for program in programs:
            if (root / program).exists():
                replace(root / program, folder / Path(program).name, 0o755)
        for notice in root.glob("usr/share/doc/*/copyright"):
            shutil.copyfile(notice, DIST / "licenses" / notice.parent.name)


def libraries(pins, folder, programs=()):
    """Stage every package pinned in a sha256 file into folder."""
    folder.mkdir(exist_ok=True)
    for line in Path(pins).read_text().splitlines():
        if line and not line.startswith("#"):
            digest, path = line.split()
            library(path, digest, folder, programs)


def unused(name):
    """Whether an archive path is in UNUSED."""
    inner = name.split("/", 1)[1] if "/" in name else ""
    return any(fnmatch.fnmatchcase(inner, pattern) for pattern in UNUSED)


def slim(source):
    """Repack the official archive without UNUSED, refusing a kept link to a removed file."""
    recipe = hashlib.sha256(
        json.dumps([BLENDER_SHA256, UNUSED, ZSTD_ARGS]).encode()
    ).hexdigest()
    stamp = CACHE / "blender-slim.recipe"
    if SLIM.exists() and stamp.exists() and stamp.read_text() == recipe:
        return
    removed, links = set(), []
    partial = SLIM.with_suffix(".partial")
    with subprocess.Popen(
        ["zstd", *ZSTD_ARGS, "-o", partial], stdin=subprocess.PIPE
    ) as compressor:
        with tarfile.open(source, "r|xz") as original, tarfile.open(
            fileobj=compressor.stdin, mode="w|", format=tarfile.PAX_FORMAT
        ) as slimmed:
            for member in original:
                if unused(member.name):
                    removed.add(member.name)
                    continue
                if member.issym():
                    links.append(member)
                slimmed.addfile(member, original.extractfile(member) if member.isfile() else None)
        compressor.stdin.close()
    if compressor.returncode:
        raise RuntimeError(f"zstd exited with {compressor.returncode}")
    for link in links:
        target = os.path.normpath(os.path.join(os.path.dirname(link.name), link.linkname))
        if target in removed:
            partial.unlink()
            raise ValueError(f"{link.name} links to removed {target}")
    partial.replace(SLIM)
    stamp.write_text(recipe)


def viewer():
    """Embed the guided HDR weights so the scene never fetches a model at runtime."""
    revision = "28883d1769d5930e13cf7f1676dd852bd81ed9e7"
    repo = f"RenderKit/oidn-weights/{revision}"
    weights = fetch(
        f"https://media.githubusercontent.com/media/{repo}/rt_hdr_alb_nrm_small.tza",
        "980ea307e7825cae23ed8b1addf8de62ece84b61094795a5631ebf1c91b2e1a7",
        CACHE,
    )
    (DIST / "oidn.txt").write_bytes(base64.b64encode(weights.read_bytes()))
    license_file = fetch(
        f"https://raw.githubusercontent.com/{repo}/LICENSE.txt",
        "cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30",
        CACHE / "oidn",
    )
    licenses = DIST / "licenses"
    shutil.copyfile(license_file, licenses / "oidn-weights")
    for name in ("three", "three-gpu-pathtracer", "three-mesh-bvh", "mediabunny"):
        shutil.copyfile(Path("node_modules") / name / "LICENSE", licenses / name)
    shutil.copyfile(Path(__file__).resolve().parents[2] / "LICENSE", licenses / "protocols")
    module = Path("node_modules/oidn-webgpu").resolve()
    shutil.copyfile(module / "LICENSE", licenses / "oidn-webgpu")
    for root in module.parents:
        license_file = root / "@petamoriken/float16/LICENSE"
        if license_file.exists():
            shutil.copyfile(license_file, licenses / "float16")
            break


for name in ("lib", "licenses"):
    (DIST / name).mkdir(parents=True, exist_ok=True)
if sys.argv[1:] == ["--viewer"]:
    viewer()
else:
    slim(fetch(BLENDER_URL, BLENDER_SHA256, CACHE))
    libraries("libraries.sha256", DIST / "lib")
    libraries("zstd.sha256", DIST / "zstd", programs=("usr/bin/zstd",))
