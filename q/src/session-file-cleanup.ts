// Cleanup is deliberately narrower than ordinary file management: a path
// tombstone removes every version, including old transcript downloads.
import {
  type AgentEvent,
  type FileListEntry,
  isJsonObject,
  isJsonString,
  isSha256Hex,
  type JsonObject,
  type TurnContext,
} from "@portal-protocol/core/v1";
import { localRecords, recordLocal } from "./local-records.ts";

export type VersionedFileContext = TurnContext & {
  publishFileVersion?: (
    path: string,
    bytes: Uint8Array,
    expected: FileIdentity,
  ) => Promise<AgentEvent>;
  removeFileVersion?: (
    path: string,
    expected: FileIdentity,
  ) => Promise<AgentEvent>;
};

type FileIdentity = Pick<FileListEntry, "sha256" | "sequence">;

const MAX_REFERENCE_CHARS = 2_000_000;
const OUTPUT =
  /^q-(?:scratch-)?[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}-[a-zA-Z0-9][a-zA-Z0-9._-]{0,120}$/;
export const isQFile = (path: string) => OUTPUT.test(path);
const scratch = (path: string) =>
  path.startsWith("q-scratch-") && isQFile(path);
const complete = (ctx: TurnContext) =>
  ctx.fileBase.length === 0 &&
  ctx.history.length <= 20_000 &&
  ctx.history.every(
    (event, index) =>
      event.sessionId === ctx.sessionId && event.sequence === index + 1,
  );
type Pointer = { path: string; sha256: string; sequence: number };
type Row = Pointer & {
  disposition: "keep" | "unknown" | "candidate";
  reason: string;
};
const token = ({ path, sha256, sequence }: Pointer) =>
  `Remove scratch ${path} ${sha256} ${sequence}`;
const matches = (v: JsonObject | FileListEntry, f: Pointer) =>
  v.path === f.path && v.sha256 === f.sha256 && v.sequence === f.sequence;

export class FileCleanup {
  private readonly evidence: readonly AgentEvent[];
  private references?: string | null;
  constructor(private readonly ctx: VersionedFileContext) {
    this.evidence = ctx.history;
  }
  private referenceText(): string | null {
    if (this.references !== undefined) return this.references;
    const chunks: string[] = [];
    let remaining = MAX_REFERENCE_CHARS;
    for (const event of this.evidence) {
      const p = event.payload;
      const local = p.type === "toolCall" ? p.output?.qLocal : undefined;
      const values =
        p.type === "messageEnd"
          ? p.content.map((block) =>
              block.type === "text"
                ? block.text
                    .split("\n")
                    .filter((line) => {
                      const match =
                        /^Remove scratch (q-scratch-\S+) [0-9a-f]{64} [1-9][0-9]*$/.exec(
                          line.trim().replace(/^`|`$/g, ""),
                        );
                      return !match || !scratch(match[1]!);
                    })
                    .join("\n")
                : block,
            )
          : p.type === "echoCommand" && p.command.type === "prompt"
            ? p.command.content.filter((block) => block.type !== "text")
            : p.type === "turnEnd"
              ? p.artifacts
              : isJsonObject(local) && local.kind === "checkpoint"
                ? local
                : undefined;
      if (values === undefined) continue;
      // Protect attachments, links/prose Q showed, and durable checkpoint
      // references. If the scan outgrows its budget, don't infer safety.
      const wire = JSON.stringify(values);
      remaining -= wire.length + 1;
      if (remaining < 0) {
        this.references = null;
        return null;
      }
      chunks.push(wire);
    }
    this.references = chunks.join("\n");
    return this.references;
  }
  private classify(file: FileListEntry, historyComplete: boolean): Row {
    const { path, sha256, sequence } = file;
    const row = (disposition: Row["disposition"], reason: string): Row => ({
      path,
      sha256,
      sequence,
      disposition,
      reason,
    });
    if (file.sender.kind !== "agent" || !scratch(path))
      return row("keep", "Not an explicitly temporary Q output.");
    if (!historyComplete)
      return row("unknown", "Q cannot verify the complete session history.");
    const references = this.referenceText();
    if (references === null)
      return row(
        "unknown",
        "Session references exceeded the safe preview limit.",
      );
    if (references.includes(path) || references.includes(sha256))
      return row("keep", "Referenced in a message, attachment, or checkpoint.");
    let adds = 0;
    let verifiedOrigin = false;
    for (const event of this.evidence) {
      const p = event.payload;
      if (p.type === "fileAdded" && p.path === path) {
        adds++;
        verifiedOrigin ||=
          event.sender?.kind === "agent" &&
          p.sha256 === sha256 &&
          event.sequence === sequence;
      }
    }
    return adds === 1 && verifiedOrigin
      ? row(
          "candidate",
          "Temporary Q output, single version, no retained user-visible references.",
        )
      : row(
          "keep",
          "Missing Q ownership evidence or the path has multiple versions.",
        );
  }

  preview(entries: FileListEntry[], offset: number): JsonObject {
    const scoped = entries.filter((file) => scratch(file.path));
    const verified = complete(this.ctx);
    const rows = scoped
      .slice(offset, offset + 20)
      .map((file) => this.classify(file, verified));
    const removable = this.ctx.removeFileVersion !== undefined;
    const candidates = removable
      ? rows.filter((row) => row.disposition === "candidate")
      : [];
    // An explicit local review is scoped to one page; the hosted path writes no record.
    if (candidates.length)
      recordLocal(this.ctx, "review scratch cleanup", {
        kind: "q-scratch-review",
        turnId: this.ctx.turnId,
        candidates: candidates.map(({ path, sha256, sequence }) => ({
          path,
          sha256,
          sequence,
        })),
      });
    return {
      mode: removable ? "review" : "preview-only",
      reason: removable
        ? "Removal requires exact approval on a later turn."
        : "This runtime cannot prove exact-version removal. Nothing was removed.",
      rows: rows.map((row) =>
        removable && row.disposition === "candidate"
          ? { ...row, confirmation: token(row) }
          : row,
      ),
      otherFilesKept: entries.length - scoped.length,
      nextOffset: offset + 20 < scoped.length ? offset + 20 : null,
    };
  }

  async remove(args: JsonObject, entries: FileListEntry[]) {
    if (!this.ctx.removeFileVersion)
      throw Error(
        "Cleanup is preview-only here. This runtime cannot remove the reviewed version atomically; nothing was removed.",
      );
    const { path, sha256, sequence } = args;
    if (
      !isJsonString(path) ||
      !scratch(path) ||
      !isJsonString(sha256) ||
      !isSha256Hex(sha256) ||
      !Number.isSafeInteger(sequence) ||
      Number(sequence) < 1
    )
      throw Error(
        "Use the exact path, SHA-256 and sequence from a temporary-file preview.",
      );
    const requested = { path, sha256, sequence: Number(sequence) };
    const text = this.ctx.prompt;
    const last = this.evidence.at(-1);
    if (
      last?.sender?.kind !== "user" ||
      last.payload.type !== "echoCommand" ||
      last.payload.command.type !== "prompt" ||
      text.length !== 1 ||
      text[0]?.type !== "text" ||
      text[0].text !== token(requested)
    )
      throw Error(
        "Removal requires the user's exact confirmation from the preview on a later turn.",
      );
    const review = localRecords(this.evidence).findLast(
      (record) => record.kind === "q-scratch-review",
    );
    if (
      !review ||
      !Array.isArray(review.candidates) ||
      !review.candidates.some(
        (entry) => isJsonObject(entry) && matches(entry, requested),
      )
    )
      throw Error(
        "This exact version was not in the latest reviewed page. Preview cleanup again.",
      );
    const current = entries.find((file) => file.path === path);
    if (
      !current ||
      !matches(current, requested) ||
      this.classify(current, complete(this.ctx)).disposition !== "candidate"
    )
      throw Error(
        "This scratch file changed or became referenced. Preview cleanup again.",
      );
    const event = await this.ctx.removeFileVersion(path, requested);
    return { event, result: { ...requested, removed: true } };
  }
}
