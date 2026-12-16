// Run a Blender job in disposable scratch inside the agent VM.
import { constants } from "node:fs";
import { mkdtemp, open, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { isRecord, readNumber, readString } from "@5d-tech/agent-core";
import { parseJsonText } from "@portal-protocol/core/v1";

export type Progress = (status: string) => void;
export type Quality = "draft" | "standard" | "final";
export interface Preview {
  blend: Uint8Array;
  inventory: string;
  viewport?: { bytes: Uint8Array; frames: number; camera: string };
  poses: { frame: number; png: Uint8Array }[];
}
type PublishPose = (frame: number, png: Uint8Array) => Promise<void>;
export interface Studio {
  renderFrames(
    base: Uint8Array,
    frames: number[],
    signal: AbortSignal,
    publish: PublishPose,
  ): Promise<void>;
  executePython(
    code: string,
    base: Uint8Array | undefined,
    signal: AbortSignal,
  ): Promise<Preview>;
  renderAnimation(
    base: Uint8Array,
    quality: Quality,
    signal: AbortSignal,
    progress: Progress,
  ): Promise<Uint8Array>;
}

/** Only edit errors should trigger a request for replacement Python. */
export class EditError extends Error {}

/** Never follow links or publish arbitrary paths from a generated script. */
async function output(
  dir: string,
  name: string,
  limit: number,
  signature = "",
  offset = 0,
) {
  const file = await open(
    join(dir, name),
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  );
  try {
    const stat = await file.stat();
    if (!stat.isFile() || stat.nlink !== 1 || !stat.size || stat.size > limit)
      throw new Error(`Invalid size or type for ${name}`);
    const bytes = await file.readFile();
    if (
      bytes.length !== stat.size ||
      bytes.toString("latin1", offset, offset + signature.length) !== signature
    )
      throw new Error(`Invalid ${name}`);
    return bytes;
  } finally {
    await file.close();
  }
}

/** Render progress counts encoded frames, including the lower frame rate draft. */
export function reportFrame(
  line: string,
  profile: string,
  elapsed: number,
  progress: Progress,
) {
  const match = /^FRAME (\d+) (\d+)$/.exec(line);
  if (!match) return;
  const done = Number(match[1]),
    total = Number(match[2]);
  if (
    done < 1 ||
    done > total ||
    total > 192 ||
    (done !== 1 && done % 4 && done !== total)
  )
    return;
  const remaining = Math.ceil(((elapsed / done) * (total - done)) / 1000);
  const eta =
    remaining > 0
      ? ` · ~${Math.floor(remaining / 60)}:${String(remaining % 60).padStart(2, "0")} left`
      : "";
  progress(`Rendering ${profile} · ${done}/${total}${eta}`);
}

/** Start only the pinned binary with fixed arguments and no inherited broker environment. */
async function run(
  dir: string,
  base: Uint8Array | undefined,
  profile: Quality | "preview" | "frames",
  signal: AbortSignal,
  progress: Progress,
  onPose?: (i: number) => Promise<void>,
) {
  if (base) await writeFile(join(dir, "base.blend"), base);
  signal.throwIfAborted();
  const minutes = { preview: 3, frames: 5, draft: 8, standard: 20, final: 60 }[
    profile
  ];
  const deadline = AbortSignal.timeout(minutes * 60000);
  const stop = AbortSignal.any([signal, deadline]);
  const start = Date.now();
  const child = Bun.spawn(
    [
      resolve("dist/blender-4.5.17-linux-x64/blender"),
      "--background",
      "--factory-startup",
      "--disable-autoexec",
      "--threads",
      "4",
      "--python-exit-code",
      "1",
      "--python",
      resolve("render.py"),
      "--",
      profile,
    ],
    {
      cwd: dir,
      detached: true,
      stdin: "ignore",
      stdout: "pipe",
      stderr: "ignore",
      env: {
        HOME: dir,
        TMPDIR: dir,
        LD_LIBRARY_PATH: resolve("dist/lib"),
        LANG: "C.UTF-8",
      },
    },
  );
  const kill = () => {
    try {
      process.kill(-child.pid, "SIGKILL");
    } catch {
      if (child.exitCode === null) child.kill("SIGKILL");
    }
  };
  stop.addEventListener("abort", kill, { once: true });
  try {
    const decoder = new TextDecoder();
    let tail = "";
    for await (const bytes of child.stdout) {
      stop.throwIfAborted();
      const lines = (tail + decoder.decode(bytes, { stream: true })).split(
        "\n",
      );
      tail = (lines.pop() ?? "").slice(-128);
      for (const line of lines) {
        const pose = onPose && /^POSE (\d+)$/.exec(line);
        if (pose) await onPose?.(Number(pose[1]));
        else reportFrame(line, profile, Date.now() - start, progress);
      }
    }
    const code = await child.exited;
    stop.throwIfAborted();
    if (code !== 0) {
      if (profile === "preview") {
        const detail = await output(dir, "error.txt", 16000).catch(
          () => undefined,
        );
        if (detail) throw new EditError(detail.toString("utf8"));
      }
      throw new Error(
        `Blender stopped (exit ${code}). Try a simpler scene or lower quality.`,
      );
    }
  } catch (e) {
    signal.throwIfAborted();
    if (deadline.aborted)
      throw new Error(
        `The ${profile} job exceeded ${minutes} minutes. Try a shorter clip or lower quality.`,
      );
    throw e;
  } finally {
    stop.removeEventListener("abort", kill);
    if (child.exitCode === null) kill();
    await child.exited;
  }
}

/** Read a closed preview file by its worker-assigned index. */
function poseBytes(dir: string, i: number) {
  return output(dir, `pose-${i}.png`, 2 << 20, "\x89PNG\r\n\x1a\n");
}

/** Load the worker's bounded inventory and its representative frames. */
async function renderPreview(dir: string): Promise<Preview> {
  const inventory = (await output(dir, "scene.json", 128000)).toString("utf8");
  const info = parseJsonText(inventory);
  if (
    !isRecord(info) ||
    !Array.isArray(info.previewFrames) ||
    !info.previewFrames.length ||
    info.previewFrames.length > 3
  )
    throw new Error("Missing Blender pose inventory");
  const poses = [];
  for (const [i, value] of info.previewFrames.entries()) {
    const frame = readNumber(value);
    if (
      frame === undefined ||
      !Number.isInteger(frame) ||
      frame < 1 ||
      frame > 192
    )
      throw new Error("Invalid pose");
    poses.push({
      frame,
      png: await poseBytes(dir, i),
    });
  }
  let viewport: Preview["viewport"];
  const end = readNumber(info.frames);
  const camera = readString(info.camera);
  if (
    info.viewport === true &&
    end &&
    Number.isInteger(end) &&
    end > 0 &&
    end <= 192 &&
    camera
  ) {
    const bytes = await output(dir, "view.glb", 32 << 20, "glTF").catch(
      () => undefined,
    );
    if (
      bytes &&
      bytes.length >= 20 &&
      bytes.readUInt32LE(4) === 2 &&
      bytes.readUInt32LE(8) === bytes.length
    )
      viewport = { bytes, frames: end, camera };
  }
  return {
    viewport,
    blend: await output(dir, "project.blend", 128 << 20, "BLENDER"),
    inventory,
    poses,
  };
}

/** Work only on a copy. A cancellation or error cannot overwrite a checkpoint. */
async function scratch<T>(job: (dir: string) => Promise<T>) {
  const dir = await mkdtemp(join(tmpdir(), "blender-"));
  try {
    return await job(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** The caller must run the whole agent in a disposable sandbox, not on a workstation. */
export const blender: Studio = {
  executePython(code, base, signal) {
    return scratch(async (dir) => {
      await writeFile(join(dir, "edit.py"), code);
      await run(dir, base, "preview", signal, () => {});
      return renderPreview(dir);
    });
  },
  renderFrames(base, frames, signal, publish) {
    return scratch(async (dir) => {
      await writeFile(join(dir, "frames.json"), JSON.stringify(frames));
      let next = 0;
      await run(
        dir,
        base,
        "frames",
        signal,
        () => {},
        async (i) => {
          const frame = frames[i];
          if (i !== next || frame === undefined)
            throw new Error("Invalid Blender preview index");
          const png = await poseBytes(dir, i);
          signal.throwIfAborted();
          await publish(frame, png);
          next++;
        },
      );
      if (next !== frames.length)
        throw new Error("Blender did not deliver all requested frames");
    });
  },
  renderAnimation(base, quality, signal, progress) {
    return scratch(async (dir) => {
      await run(dir, base, quality, signal, progress);
      return output(dir, "movie.mp4", 100 << 20, "ftyp", 4);
    });
  },
};
