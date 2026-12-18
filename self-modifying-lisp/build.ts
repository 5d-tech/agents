// Build the Portal bridge and stage checksum-pinned Linux SBCL packages for aex.
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dist = join(import.meta.dir, "dist");
const targets = [
  {
    arch: "arm64",
    sha256: "d98601d80cd45b22f074001ebb052ac9c06c59835a158b8f526e2073809dec5e",
  },
  {
    arch: "amd64",
    sha256: "60a5f82ccad1cdb08bc93a104132b99397bb6672b5a0ce0d50b01d47bd0b4765",
  },
];

/** Extract only the executable, base core and distribution notices from the verified archive. */
async function stage(target: (typeof targets)[number], temp: string) {
  const file = `sbcl_2.2.9-1_${target.arch}.deb`;
  let bytes: Uint8Array;
  if (process.env.SBCL_DEB_DIR)
    bytes = await readFile(join(process.env.SBCL_DEB_DIR, file));
  else {
    const response = await fetch(
      `https://deb.debian.org/debian/pool/main/s/sbcl/${file}`,
    );
    if (!response.ok)
      throw new Error(`Could not fetch ${file}: HTTP ${response.status}`);
    bytes = new Uint8Array(await response.arrayBuffer());
  }
  if (
    new Bun.CryptoHasher("sha256").update(bytes).digest("hex") !== target.sha256
  )
    throw new Error(`Checksum mismatch for ${file}`);
  const pkg = join(temp, file);
  await writeFile(pkg, bytes);
  const member = execFileSync("ar", ["t", pkg], { encoding: "utf8" })
    .split(/\s+/)
    .find((name) => name.startsWith("data.tar."));
  if (!member) throw new Error(`Missing data archive in ${file}`);
  const data = execFileSync("ar", ["p", pkg, member], { maxBuffer: 64 << 20 });
  const dir = join(dist, target.arch);
  await mkdir(dir, { recursive: true });
  for (const [from, to] of [
    ["./usr/bin/sbcl", "sbcl"],
    ["./usr/lib/sbcl/sbcl.core", "sbcl.core"],
    ["./usr/share/doc/sbcl/copyright", "COPYRIGHT"],
  ] as const) {
    const content = execFileSync("tar", ["-xOf", "-", from], {
      input: data,
      maxBuffer: 128 << 20,
    });
    await writeFile(join(dir, to), content, {
      mode: to === "sbcl" ? 0o755 : 0o644,
    });
  }
}
const temp = await mkdtemp(join(tmpdir(), "axe-sbcl-"));
try {
  await mkdir(dist, { recursive: true });
  for (const target of targets) await stage(target, temp);
  const result = await Bun.build({
    entrypoints: [join(import.meta.dir, "local.ts")],
    outdir: dist,
    naming: "agent.js",
    target: "bun",
  });
  if (!result.success)
    throw new AggregateError(
      result.logs,
      "Could not build the Common Lisp Portal bridge",
    );
} finally {
  await rm(temp, { recursive: true, force: true });
}
