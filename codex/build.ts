// Bundles the Portal entrypoint and stages the pinned Codex Linux runtime.
import { mkdir, mkdtemp, rename, rm } from "node:fs/promises";
import { join, resolve } from "node:path";

const version = "0.172.0";
const targets = [
  {
    arch: "x64",
    triple: "x86_64-unknown-linux-musl",
    digest:
      "609aba5b3dcf1575792d9d0e41cdffa3e829337a4b990ffc9fcb8cdb317f9b43bff33103fae48f4fc2e7d4a191aea47c43a7a89fd61d5a586e780ba755367e7a",
  },
  {
    arch: "arm64",
    triple: "aarch64-unknown-linux-musl",
    digest:
      "a8b1f955d79390f9649d680a914d7522518ccb2c4a5e9f6f723eb99626d3dd9a783f72adee011b2b86035e50c1a96b40d3df9f1a7214a56111b3a05a368f3a0c",
  },
];
type Target = (typeof targets)[number];
const dist = join(import.meta.dir, "dist");

/** Checks the immutable upstream package before extracting any files from it. */
async function verify(path: string, digest: string): Promise<void> {
  const hash = new Bun.CryptoHasher("sha512");
  for await (const bytes of Bun.file(path).stream()) hash.update(bytes);
  if (hash.digest("hex") !== digest)
    throw new Error("Codex package SHA-512 mismatch");
}

/** Copies the native executable and the TUI-independent runtime assets. */
async function stage(staging: string, target: Target): Promise<void> {
  const runtime = join(staging, "codex", target.arch);
  const name = `codex-${version}-linux-${target.arch}.tgz`;
  const archiveDir = process.env.CODEX_ARCHIVE_DIR;
  const archive = archiveDir ? resolve(archiveDir, name) : join(staging, name);
  if (!archiveDir) {
    const response = await fetch(
      `https://registry.npmjs.org/@openai/codex/-/${name}`,
    );
    if (!response.ok)
      throw new Error(`Codex download failed (HTTP ${response.status})`);
    await Bun.write(archive, response);
  }
  await verify(archive, target.digest);
  await mkdir(runtime, { recursive: true });
  const prefix = `package/vendor/${target.triple}/`;
  const child = Bun.spawn(
    [
      "tar",
      "-xzf",
      archive,
      "--strip-components",
      "3",
      "-C",
      runtime,
      ...[
        "bin/codex",
        "bin/codex-code-mode-host",
        "codex-resources/bwrap",
        "codex-path/rg",
        "codex-package.json",
      ].map((path) => prefix + path),
    ],
    { stdout: "inherit", stderr: "inherit" },
  );
  if ((await child.exited) !== 0)
    throw new Error("Could not unpack the Codex runtime");
}

await mkdir(dist, { recursive: true });
const staging = await mkdtemp(join(dist, ".build-"));
try {
  const build = await Bun.build({
    entrypoints: [join(import.meta.dir, "agent.ts")],
    target: "bun",
    naming: "agent.js",
    outdir: staging,
  });
  if (!build.success)
    throw new AggregateError(build.logs, "Could not build the Codex bridge");
  for (const target of targets) await stage(staging, target);
  await Bun.write(
    join(staging, "codex", "LICENSE"),
    Bun.file(join(import.meta.dir, "../LICENSE")),
  );
  await rm(join(dist, "codex"), { recursive: true, force: true });
  await rename(join(staging, "codex"), join(dist, "codex"));
  await rename(join(staging, "agent.js"), join(dist, "agent.js"));
} finally {
  await rm(staging, { recursive: true, force: true });
}
