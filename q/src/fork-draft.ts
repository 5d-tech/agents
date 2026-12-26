// Working snapshots can contain a summary the publisher would reject.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  assertFilesKeepReferences,
  buildLockfile,
  hashBytes,
  manifestWarnings,
  memorySource,
  normalizeManifestMcpUrls,
  type PackedDirectory,
  packBundle,
  packDirectory,
  parseManifest,
  RESERVED_FILES,
  serializeLockfile,
  summaryLengthError,
  validateBundle,
} from "@axe-protocol/core";

/** Use the publisher's packer except for drafts awaiting a shorter summary. */
export async function packForkDraft(
  sourceDir: string,
): Promise<PackedDirectory> {
  const raw = await readFile(join(sourceDir, RESERVED_FILES.manifest), "utf8");
  const manifest = normalizeManifestMcpUrls(parseManifest(raw));
  if (!summaryLengthError(manifest.about?.summary))
    return packDirectory(sourceDir);

  const manifestText = `${JSON.stringify(manifest, null, 2)}\n`;
  const normalized = new TextEncoder().encode(manifestText);
  const { lockfile, entries, decisions } = await buildLockfile({
    sourceDir,
    bundle: {
      name: manifest.name,
      version: manifest.version,
      manifest_version: manifest.manifestVersion,
    },
    files: manifest.files,
  });
  await assertFilesKeepReferences(sourceDir, manifest, entries);
  const lockedManifest = lockfile.files.find(
    (file) => file.path === RESERVED_FILES.manifest,
  );
  if (!lockedManifest)
    throw Error("The draft lockfile does not contain its manifest");
  lockedManifest.sha256 = hashBytes(normalized);
  lockedManifest.size = normalized.length;

  const bundleEntries = [];
  for (const entry of entries)
    bundleEntries.push({
      path: entry.path,
      bytes:
        entry.path === RESERVED_FILES.manifest
          ? normalized
          : await readFile(entry.absPath),
      executable: entry.executable,
    });
  bundleEntries.push({
    path: RESERVED_FILES.lockfile,
    bytes: serializeLockfile(lockfile),
    executable: false,
  });
  const bytes = await packBundle(bundleEntries);
  const result = await validateBundle(memorySource(bytes), {
    enforceSummaryLimit: false,
    computeArchiveSha256: false,
  });
  if (!result.ok)
    throw Error(result.issues.map((issue) => issue.message).join("\n"));

  return {
    bytes,
    sha256: hashBytes(bytes),
    sizeBytes: bytes.length,
    manifestText,
    manifest,
    fileCount: entries.length,
    decisions,
    warnings: manifestWarnings(raw),
  };
}
