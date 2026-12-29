// Process isolation for the nested fork test. The fork child runs as the same OS user as Q, so on Linux it could read
// `/proc/<Q's pid>/environ` and with it Q's broker token. Running the child in its own PID namespace with a fresh /proc
// removes Q's process from its view. `bwrap` is preferred, `unshare` is the fallback. If neither works (macOS, a locked-down
// container), the test still runs and is reported as not isolated. Detection is one cheap probe per process, cached.

import {
  chmodSync,
  existsSync,
  lstatSync,
  readlinkSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { isFunction } from "./runtime-value.ts";
import { sharedScratch } from "./scratch.ts";

export type IsolationTool = "bwrap" | "unshare";

/** What the detection found. `none` carries the reason, for logs and tests; it is never shown as a security claim. */
export type IsolationPlan =
  | {
      isolation: "namespace";
      tool: IsolationTool;
      unprivileged: boolean;
      /** Where `which` found the tool; used as is, so spawning does not depend on PATH again. */
      path?: string;
      /** Set for a third-party agent: its filesystem is narrowed, not just its PID namespace. */
      profile?: "third-party";
    }
  | { isolation: "none"; reason: string };

/** `isolation` as it appears in results: the mode, plus the tool when isolated. */
export interface IsolationReport {
  isolation: "namespace" | "none";
  isolationTool?: IsolationTool;
  /** `third-party`: read-only system paths, only the test directory writable, tmpfs home. Absent for Q's own fork (whole filesystem visible). */
  isolationProfile?: "third-party";
}

export const reportOf = (plan: IsolationPlan): IsolationReport =>
  plan.isolation === "namespace"
    ? (() => {
        const record = {
          isolation: "namespace" as const,
          isolationTool: plan.tool,
        };
        if (plan.profile) return { ...record, isolationProfile: plan.profile };
        return record;
      })()
    : { isolation: "none" };

/** bwrap arguments: own PID and IPC namespaces, a fresh /proc and /dev, the filesystem as it is, the network shared (the fork reaches the loopback proxy). */
export function bwrapArgs(cwd: string, command: readonly string[]): string[] {
  return [
    "--unshare-pid",
    "--unshare-ipc",
    "--die-with-parent",
    "--bind",
    "/",
    "/",
    "--proc",
    "/proc",
    "--dev",
    "/dev",
    "--chdir",
    cwd,
    "--",
    ...command,
  ];
}

/** unshare arguments: own PID namespace with a fresh /proc in a private mount namespace; `--kill-child` ends the child with the wrapper. Unprivileged callers also need a user namespace. */
export function unshareArgs(
  command: readonly string[],
  unprivileged: boolean,
): string[] {
  return [
    ...(unprivileged ? ["--user", "--map-root-user"] : []),
    "--pid",
    "--fork",
    "--kill-child",
    "--mount-proc",
    "--",
    ...command,
  ];
}

/** The full argv that runs `command` under `plan` in `cwd`. For `none` it is `command` unchanged. */
export function wrapCommand(
  plan: IsolationPlan,
  cwd: string,
  command: readonly string[],
): string[] {
  if (plan.isolation !== "namespace") return [...command];
  const tool = plan.path ?? plan.tool;
  return plan.tool === "bwrap"
    ? [tool, ...bwrapArgs(cwd, command)]
    : [tool, ...unshareArgs(command, plan.unprivileged)];
}

export interface DetectDeps {
  platform: NodeJS.Platform;
  /** Effective user id; 0 means `unshare` needs no user namespace. */
  uid: number;
  /** Path of the executable on PATH, or null. */
  which(name: string): string | null;
  /** Run argv to completion; the exit code, or null when it could not be started or timed out. */
  run(argv: string[], timeoutMs: number): Promise<number | null>;
}

const PROBE_TIMEOUT_MS = 5_000;

/** Try bwrap, then unshare, with the very arguments the test would use, running `true`. The first that exits 0 wins. */
export async function detectIsolation(
  deps: DetectDeps,
): Promise<IsolationPlan> {
  if (deps.platform !== "linux")
    return {
      isolation: "none",
      reason: `no PID namespaces on ${deps.platform}`,
    };
  const candidates: IsolationPlan[] = [];
  for (const tool of ["bwrap", "unshare"] as const) {
    const path = deps.which(tool);
    if (path)
      candidates.push({
        isolation: "namespace",
        tool,
        unprivileged: deps.uid !== 0,
        path,
      });
  }
  if (candidates.length === 0)
    return {
      isolation: "none",
      reason: "neither bwrap nor unshare is installed",
    };
  const failures: string[] = [];
  for (const plan of candidates) {
    if (plan.isolation !== "namespace") continue;
    const code = await deps.run(
      wrapCommand(plan, "/", ["true"]),
      PROBE_TIMEOUT_MS,
    );
    if (code === 0) return plan;
    failures.push(`${plan.tool} exited ${code ?? "without finishing"}`);
  }
  return { isolation: "none", reason: failures.join("; ") };
}

export const realDeps = (): DetectDeps => ({
  platform: process.platform,
  uid: isFunction(process.geteuid) ? process.geteuid() : 1,
  which: (name) => Bun.which(name),
  async run(argv, timeoutMs) {
    try {
      const proc = Bun.spawn(argv, {
        stdin: "ignore",
        stdout: "ignore",
        stderr: "ignore",
      });
      const timer = setTimeout(() => proc.kill("SIGKILL"), timeoutMs);
      const code = await proc.exited;
      clearTimeout(timer);
      return proc.signalCode ? null : code;
    } catch {
      return null;
    }
  },
});

/** A detector that probes at most once; later callers get the same answer. */
export function cachedDetector(
  deps: () => DetectDeps = realDeps,
): () => Promise<IsolationPlan> {
  let found: Promise<IsolationPlan> | undefined;
  return () => (found ??= detectIsolation(deps()));
}

/** The process-wide detector the nested test uses. */
export const detectForkIsolation = cachedDetector();

// ---------------------------------------------------------------------------------------------------------------------
// Third-party profile. The nested test can also run an agent somebody else wrote. That code is not the user's own edit of Q,
// so the profile above (the whole filesystem bound, the network shared) is not enough: a third-party child gets only
// read-only system paths, its own test directory, a tmpfs home and, when its manifest says `network: "none"`, no network
// beyond two forwarded loopback ports (see fork-bridge.ts). Where bwrap cannot set this up, third-party agents are refused;
// they are never run with the Q profile or without isolation.
// ---------------------------------------------------------------------------------------------------------------------

/** Read-only system trees. Merged-usr systems link /bin, /lib and /sbin into /usr; those links are recreated, not bound. */
export const SYSTEM_PATHS: readonly string[] = [
  "/usr",
  "/bin",
  "/sbin",
  "/lib",
  "/lib32",
  "/lib64",
  "/libx32",
];
/** The few /etc entries a Bun program needs: the loader cache, certificates, alternatives links, name service files. Nothing else of /etc is visible. */
export const SYSTEM_ETC_PATHS: readonly string[] = [
  "/etc/ld.so.cache",
  "/etc/ld.so.conf",
  "/etc/ld.so.conf.d",
  "/etc/alternatives",
  "/etc/ssl",
  "/etc/ca-certificates",
  "/etc/pki",
  "/etc/localtime",
];
/** Only when the network is shared: name resolution. */
export const SYSTEM_ETC_NET_PATHS: readonly string[] = [
  "/etc/resolv.conf",
  "/etc/hosts",
  "/etc/nsswitch.conf",
];
/** The home directory a third-party child sees: an empty tmpfs. */
export const THIRD_PARTY_HOME = "/home/agent";

/** What the host has at each system path: a directory or file, a symlink (with its target), or nothing. */
export type SystemEntry =
  | { path: string; kind: "bind" }
  | { path: string; kind: "link"; target: string };
export type SystemLayout = SystemEntry[];

/** Look at the real filesystem once. Absent paths are left out; links keep their target so the sandbox gets the same link. */
export function readSystemLayout(
  paths: readonly string[] = SYSTEM_PATHS,
): SystemLayout {
  const layout: SystemLayout = [];
  for (const path of paths) {
    try {
      const stat = lstatSync(path);
      layout.push(
        stat.isSymbolicLink()
          ? { path, kind: "link", target: readlinkSync(path) }
          : { path, kind: "bind" },
      );
    } catch {}
  }
  return layout;
}

export interface ThirdPartySpec {
  /** The only host directory the child can write: its own copy of the bundle. Absolute, never `/`. */
  testDir: string;
  command: readonly string[];
  /** True: `--unshare-net`. The child then has only its own loopback. */
  cutNetwork: boolean;
  /** The system tree to mirror read-only. Default: what this host has. */
  layout?: SystemLayout;
  /** Host files the command needs that are not under a system path (for example Bun's own binary), bound read-only at the same path. */
  extraReadOnly?: readonly string[];
  /** Host directories bound inside for the forwarding supervisor: control files read-only, sockets writable. */
  ctlDir?: string;
  sockDir?: string;
  /** Which /etc files exist; default: look. */
  etc?: readonly string[];
}

/** An error for a spec that could not be made safe. */
export class SandboxSpecError extends Error {}

/** bwrap arguments for a third-party child. Order matters: every tmpfs comes before the binds placed on top of it. */
export function thirdPartyBwrapArgs(spec: ThirdPartySpec): string[] {
  const { testDir } = spec;
  if (
    !testDir.startsWith("/") ||
    testDir === "/" ||
    testDir.split("/").includes("..")
  )
    throw new SandboxSpecError(
      `The test directory must be an absolute path other than /, got "${testDir}".`,
    );
  const layout = spec.layout ?? readSystemLayout();
  const etc =
    spec.etc ??
    [
      ...SYSTEM_ETC_PATHS,
      ...(spec.cutNetwork ? [] : SYSTEM_ETC_NET_PATHS),
    ].filter((p) => existsSync(p));
  const args = [
    "--unshare-pid",
    "--unshare-ipc",
    "--unshare-uts",
    "--unshare-cgroup-try",
    "--die-with-parent",
    "--new-session",
    "--cap-drop",
    "ALL",
  ];
  if (spec.cutNetwork) args.push("--unshare-net");
  args.push(
    "--proc",
    "/proc",
    "--dev",
    "/dev",
    "--tmpfs",
    "/tmp",
    "--tmpfs",
    THIRD_PARTY_HOME,
  );
  for (const entry of layout) {
    if (entry.kind === "link") args.push("--symlink", entry.target, entry.path);
    else args.push("--ro-bind", entry.path, entry.path);
  }
  for (const path of etc) args.push("--ro-bind", path, path);
  for (const path of spec.extraReadOnly ?? [])
    args.push("--ro-bind", path, path);
  args.push("--bind", testDir, testDir);
  // Same paths inside as outside, so nothing needs translating.
  if (spec.ctlDir) args.push("--ro-bind", spec.ctlDir, spec.ctlDir);
  if (spec.sockDir) args.push("--bind", spec.sockDir, spec.sockDir);
  args.push("--chdir", testDir, "--", ...spec.command);
  return args;
}

/** What a third-party probe found. Network cutting is probed apart: some containers allow namespaces but not a new network one. */
export type ThirdPartyPlan =
  | {
      isolation: "namespace";
      tool: "bwrap" | "unshare";
      path: string;
      unprivileged: boolean;
      canCutNetwork: boolean;
      profile: "third-party";
    }
  | { isolation: "none"; reason: string };
type NamespacePlan = Extract<ThirdPartyPlan, { isolation: "namespace" }>;

export interface ThirdPartyDetectDeps extends DetectDeps {
  /** A scratch directory the probe may use as its test directory and, for the unshare profile, as its control directory. */
  probeDir: string;
  layout?: SystemLayout;
  /** Writes the unshare profile's control files into `spec.ctlDir`. Tests replace it. */
  prepare?: (spec: ThirdPartySpec) => void;
}

/**
 * Try bwrap first, then the unshare profile (root only: it needs mount, pid, uts, ipc and net namespaces and drops to an unprivileged user inside), each by running
 * `true` under the real third-party profile once with the network shared and once cut. `unshare` alone cannot narrow the filesystem, which is why the profile
 * builds its own root with mount and pivot_root.
 */
export async function detectThirdPartyIsolation(
  deps: ThirdPartyDetectDeps,
): Promise<ThirdPartyPlan> {
  if (deps.platform !== "linux")
    return {
      isolation: "none",
      reason: `third-party agents need bubblewrap on Linux; this is ${deps.platform}`,
    };
  const reasons: string[] = [];
  const tryTool = async (
    tool: "bwrap" | "unshare",
    path: string,
  ): Promise<NamespacePlan | undefined> => {
    const plan: NamespacePlan = {
      isolation: "namespace",
      tool,
      path,
      unprivileged: deps.uid !== 0,
      canCutNetwork: false,
      profile: "third-party",
    };
    const probe = async (cutNetwork: boolean) => {
      const spec: ThirdPartySpec = (() => {
        const record = {
          testDir: deps.probeDir,
          command: ["true"],
          cutNetwork,
          layout: deps.layout,
        };
        if (tool === "unshare") return { ...record, ctlDir: deps.probeDir };
        return record;
      })();
      try {
        (deps.prepare ?? ((s) => prepareThirdPartyControl(plan, s)))(spec);
      } catch {
        return null;
      }
      return deps.run(wrapThirdParty(plan, spec), PROBE_TIMEOUT_MS);
    };
    const shared = await probe(false);
    if (shared !== 0) {
      reasons.push(
        `${tool} could not set up the third-party profile (exit ${shared ?? "without finishing"})`,
      );
      return undefined;
    }
    plan.canCutNetwork = (await probe(true)) === 0;
    return plan;
  };
  const bwrap = deps.which("bwrap");
  if (bwrap) {
    const found = await tryTool("bwrap", bwrap);
    if (found) return found;
  } else
    reasons.push(
      "third-party agents need bubblewrap (bwrap), which is not installed",
    );
  const unshare = deps.which("unshare");
  if (deps.uid !== 0) reasons.push("the unshare profile needs root");
  else if (
    !unshare ||
    !deps.which("setpriv") ||
    !deps.which("mount") ||
    !deps.which("pivot_root")
  )
    reasons.push(
      "the unshare profile needs unshare, setpriv, mount and pivot_root",
    );
  else {
    const found = await tryTool("unshare", unshare);
    if (found) return found;
  }
  return { isolation: "none", reason: reasons.join("; ") };
}

/** Real probe dependencies around a probe folder the caller leased (and removes). */
export function realThirdPartyDeps(probeDir: string): ThirdPartyDetectDeps {
  return { ...realDeps(), probeDir };
}

/** The process-wide detector for third-party agents; probes at most once. */
export const detectThirdPartyForkIsolation = (() => {
  let found: Promise<ThirdPartyPlan> | undefined;
  return () =>
    (found ??= (async () => {
      // The probe folder is a job lease: it was never removed before (an empty `q-probe-` folder left in /tmp by every Q process).
      const probe = sharedScratch().lease("q-probe", "job");
      try {
        return await detectThirdPartyIsolation(realThirdPartyDeps(probe.dir));
      } finally {
        await probe.release();
      }
    })());
})();

/** The full argv that runs a third-party command. The unshare profile also needs `prepareThirdPartyControl` to have written `spec.ctlDir`. */
export function wrapThirdParty(
  plan: NamespacePlan,
  spec: ThirdPartySpec,
): string[] {
  return plan.tool === "bwrap"
    ? [plan.path, ...thirdPartyBwrapArgs(spec)]
    : thirdPartyUnshareArgs(plan, spec);
}

// ---------------------------------------------------------------------------------------------------------------------
// The unshare profile, for guests with root and util-linux but no bwrap (the local `aex run` guest). `unshare` gives the namespaces; a
// small shell script run first inside them builds the new root (tmpfs, read-only bind mounts of the system paths, the test directory, tmpfs
// home and /tmp, a minimal /dev, a fresh /proc), pivots into it, detaches the old root, and starts the command through `setpriv` as an
// unprivileged user with no capabilities and no_new_privs, so the child cannot undo any of it. The test directory must be owned by that user.
// ---------------------------------------------------------------------------------------------------------------------

/** The user the child runs as inside the unshare profile (`nobody`). The test directory, control and socket directories must be readable or writable by it. */
export const UNSHARE_UID = 65534;
const SAFE_PATH = /^[A-Za-z0-9_@%+=:,./-]+$/u;

/** Brings the loopback interface up in a fresh network namespace (no `ip` in the guest) through the SIOCSIFFLAGS ioctl. Run by Bun. */
export const LOOPBACK_SCRIPT = `import { dlopen, FFIType, ptr } from "bun:ffi";
const libc = dlopen("libc.so.6", { socket: { args: [FFIType.i32, FFIType.i32, FFIType.i32], returns: FFIType.i32 }, ioctl: { args: [FFIType.i32, FFIType.u64, FFIType.ptr], returns: FFIType.i32 } });
const fd = libc.symbols.socket(2, 2, 0);
const req = new Uint8Array(40);
req.set(new TextEncoder().encode("lo"));
if (libc.symbols.ioctl(fd, 0x8913n, ptr(req)) !== 0) process.exit(1);
req[16] = req[16] | 1;
if (libc.symbols.ioctl(fd, 0x8914n, ptr(req)) !== 0) process.exit(1);
`;

/** Runs inside the new namespaces as root: argv is `<spec file> -- <command...>`. Spec lines: `ro|rw <path>`, `link <path> <target>`, `tmpfs <path>`, `dev`, `lo <bun>`, `cwd <path>`, `uid <n>`. */
export const ENTER_SCRIPT = `#!/bin/sh
set -eu
spec=$1; shift
[ "$1" = "--" ] && shift
orig_path=$PATH
PATH=/usr/sbin:/sbin:/usr/bin:/bin:$PATH
mount --make-rprivate /
root=$(mktemp -d "$(dirname "$spec")/root.XXXXXX")
mount -t tmpfs -o mode=755 tmpfs "$root"
mkdir -p "$root/proc" "$root/old"
cwd=/; uid=65534
while read -r kind a b; do
  case "$kind" in
    ro|rw)
      if [ -d "$a" ]; then mkdir -p "$root$a"; else mkdir -p "$root$(dirname "$a")"; : > "$root$a"; fi
      mount --bind "$a" "$root$a"
      [ "$kind" = ro ] && mount -o remount,bind,ro "$root$a" ;;
    link) mkdir -p "$root$(dirname "$a")"; ln -s "$b" "$root$a" ;;
    tmpfs) mkdir -p "$root$a"; mount -t tmpfs -o mode=1777 tmpfs "$root$a" ;;
    dev)
      mkdir -p "$root/dev"; mount -t tmpfs -o mode=755 tmpfs "$root/dev"
      for d in null zero full random urandom; do : > "$root/dev/$d"; mount --bind "/dev/$d" "$root/dev/$d"; done
      ln -s /proc/self/fd "$root/dev/fd"; ln -s /proc/self/fd/0 "$root/dev/stdin"; ln -s /proc/self/fd/1 "$root/dev/stdout"; ln -s /proc/self/fd/2 "$root/dev/stderr" ;;
    lo) "$a" "$(dirname "$spec")/loopback.js" ;;
    cwd) cwd=$a ;;
    uid) uid=$a ;;
  esac
done < "$spec"
mount -t proc proc "$root/proc"
cd "$root"
pivot_root . old
cd /
umount -l /old
rmdir /old 2>/dev/null || true
cd "$cwd"
PATH=$orig_path
export PATH
exec setpriv --reuid="$uid" --regid="$uid" --clear-groups --bounding-set=-all --inh-caps=-all --no-new-privs -- "$@"
`;

const requireSafe = (path: string) => {
  if (!SAFE_PATH.test(path) || path.split("/").includes(".."))
    throw new SandboxSpecError(
      `The unshare profile cannot use the path "${path}": only letters, digits and _@%+=:,./- are allowed.`,
    );
  return path;
};

/** The spec file the enter script reads. Same guarantees as the bwrap arguments: see the tests that check both. */
export function unshareSpecText(
  spec: ThirdPartySpec,
  bunPath?: string,
): string {
  const { testDir } = spec;
  if (
    !testDir.startsWith("/") ||
    testDir === "/" ||
    testDir.split("/").includes("..")
  )
    throw new SandboxSpecError(
      `The test directory must be an absolute path other than /, got "${testDir}".`,
    );
  const layout = spec.layout ?? readSystemLayout();
  const etc =
    spec.etc ??
    [
      ...SYSTEM_ETC_PATHS,
      ...(spec.cutNetwork ? [] : SYSTEM_ETC_NET_PATHS),
    ].filter((p) => existsSync(p));
  const lines: string[] = [];
  for (const entry of layout)
    lines.push(
      entry.kind === "link"
        ? `link ${requireSafe(entry.path)} ${requireSafe(entry.target)}`
        : `ro ${requireSafe(entry.path)}`,
    );
  for (const path of etc) lines.push(`ro ${requireSafe(path)}`);
  for (const path of spec.extraReadOnly ?? [])
    lines.push(`ro ${requireSafe(path)}`);
  lines.push(
    "dev",
    "tmpfs /tmp",
    `tmpfs ${THIRD_PARTY_HOME}`,
    `rw ${requireSafe(testDir)}`,
  );
  if (spec.ctlDir) lines.push(`ro ${requireSafe(spec.ctlDir)}`);
  if (spec.sockDir) lines.push(`rw ${requireSafe(spec.sockDir)}`);
  if (spec.cutNetwork && bunPath) lines.push(`lo ${requireSafe(bunPath)}`);
  lines.push(`cwd ${testDir}`, `uid ${UNSHARE_UID}`);
  return `${lines.join("\n")}\n`;
}

/** Write the unshare profile's control files (enter script, loopback helper, spec) into `spec.ctlDir`, readable by the unprivileged user. A bwrap plan needs none. */
export function prepareThirdPartyControl(
  plan: NamespacePlan,
  spec: ThirdPartySpec,
): void {
  if (plan.tool !== "unshare") return;
  if (!spec.ctlDir)
    throw new SandboxSpecError(
      "The unshare profile needs a control directory.",
    );
  const bunPath = realpathSync(process.execPath);
  writeFileSync(join(spec.ctlDir, "enter.sh"), ENTER_SCRIPT, { mode: 0o755 });
  writeFileSync(join(spec.ctlDir, "loopback.js"), LOOPBACK_SCRIPT);
  writeFileSync(join(spec.ctlDir, "spec"), unshareSpecText(spec, bunPath));
  chmodSync(spec.ctlDir, 0o755);
  for (const name of ["enter.sh", "loopback.js", "spec"])
    chmodSync(join(spec.ctlDir, name), name === "enter.sh" ? 0o755 : 0o644);
}

/** unshare arguments: own mount, PID, UTS and IPC namespaces (and network when cut), then the enter script. */
export function thirdPartyUnshareArgs(
  plan: NamespacePlan,
  spec: ThirdPartySpec,
): string[] {
  if (!spec.ctlDir)
    throw new SandboxSpecError(
      "The unshare profile needs a control directory.",
    );
  const ns = [
    "--mount",
    "--pid",
    "--fork",
    "--kill-child",
    "--uts",
    "--ipc",
    ...(spec.cutNetwork ? ["--net"] : []),
  ];
  return [
    plan.path,
    ...ns,
    "--",
    "sh",
    join(spec.ctlDir, "enter.sh"),
    join(spec.ctlDir, "spec"),
    "--",
    ...spec.command,
  ];
}
