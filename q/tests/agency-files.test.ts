// Real file store and subprocess publisher. A tiny executable stands in for Agency's agrt CLI.
// Failure must reject before Portal advertises a download; success must preserve exact path/bytes.
import { expect, test } from "bun:test";
import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

test("Agency publication calls agrt with separate arguments and refuses a failed publish", async () => {
  const dir = await mkdtemp(join(tmpdir(), "q-publish-"));
  try {
    await writeFile(
      join(dir, "agrt"),
      '#!/bin/sh\nprintf "%s\\n" "$@" > "$Q_TEST_ARGS"\nexit "$Q_TEST_EXIT"\n',
    );
    await chmod(join(dir, "agrt"), 0o700);
    const module = fileURLToPath(
      new URL("../src/agency-files.ts", import.meta.url),
    );
    for (const status of ["0", "1"]) {
      const proc = Bun.spawn(
        [
          process.execPath,
          "-e",
          `import {agencyFileStore} from ${JSON.stringify(module)};await agencyFileStore(${JSON.stringify(dir)}).put('test',new TextEncoder().encode('report'),'report.md');`,
        ],
        {
          env: {
            ...process.env,
            PATH: `${dir}:${process.env.PATH}`,
            Q_TEST_ARGS: join(dir, "args"),
            Q_TEST_EXIT: status,
          },
          stdout: "pipe",
          stderr: "pipe",
        },
      );
      const stderr = await new Response(proc.stderr).text();
      const code = await proc.exited;
      expect(code).toBe(Number(status));
      expect(await readFile(join(dir, "args"), "utf8")).toBe(
        "files\npublish\nreport.md\n",
      );
      if (status === "1")
        expect(stderr).toContain("Agency file publication failed");
    }
    expect(await readFile(join(dir, "report.md"), "utf8")).toBe("report");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

// The timeout deadline starts when the publisher is spawned, so it must outlast the fake executable's start-up (a shell under suite load
// took longer than the old 200 ms: the deadline killed it before it wrote its marker, and the pid read failed with ENOENT).
const TIMEOUT_MS = 2000;
// A real long-lived executable ignores SIGTERM; external marker proves startup before cancellation.
test.each([
  "timeout",
  "cancel",
])("publication stops a resistant subprocess on %s", async (mode) => {
  const dir = await mkdtemp(join(tmpdir(), "q-publish-stop-"));
  try {
    await writeFile(
      join(dir, "agrt"),
      `#!/bin/sh\ntrap '' TERM\nprintf '%s' "$$" > "$Q_READY"\nwhile :; do :; done\n`,
    );
    await chmod(join(dir, "agrt"), 0o700);
    const module = fileURLToPath(
      new URL("../src/agency-files.ts", import.meta.url),
    );
    const ready = join(dir, "ready");
    const code = `import {publishAgencyFile} from ${JSON.stringify(module)};
const controller=new AbortController();
const run=publishAgencyFile('report.md',controller.signal,${mode === "timeout" ? TIMEOUT_MS : 10000});
if(${mode === "cancel"}){while(!await Bun.file(${JSON.stringify(ready)}).exists())await Bun.sleep(5);controller.abort(new Error('cancelled'));}
try{await run;process.exit(2)}catch(e){console.log(e.message)}`;
    const proc = Bun.spawn([process.execPath, "-e", code], {
      env: {
        ...process.env,
        PATH: `${dir}:${process.env.PATH}`,
        Q_READY: ready,
      },
      stdout: "pipe",
      stderr: "pipe",
    });
    const guard = setTimeout(() => proc.kill("SIGKILL"), 8000);
    try {
      expect(await proc.exited).toBe(0);
      expect(await new Response(proc.stdout).text()).toContain(
        mode === "timeout" ? "timed out" : "cancelled",
      );
      const pid = Number(await readFile(ready, "utf8"));
      expect(() => process.kill(pid, 0)).toThrow();
    } finally {
      clearTimeout(guard);
    }
  } finally {
    try {
      const pid = Number(await readFile(join(dir, "ready"), "utf8"));
      process.kill(pid, "SIGKILL");
    } catch {}
    await rm(dir, { recursive: true, force: true });
  }
}, 20000); // explicit timeout above the guard: a deadline that is ignored fails on the guard's kill and the exit-code assertion, not on Bun's default 5 s

test.each([
  "cancel",
  "deadline",
])("the real harness prevents a late download reference after %s", async (mode) => {
  const dir = await mkdtemp(join(tmpdir(), "q-publish-turn-"));
  try {
    await writeFile(
      join(dir, "agrt"),
      `#!${process.execPath}\nprocess.on('SIGTERM',()=>{});await Bun.write(process.env.Q_READY,String(process.pid));setInterval(()=>{},1000);`,
    );
    await chmod(join(dir, "agrt"), 0o700);
    const proc = Bun.spawn(
      [
        process.execPath,
        fileURLToPath(
          new URL("./fixtures/publication-cancel.ts", import.meta.url),
        ),
      ],
      {
        env: {
          ...process.env,
          PATH: `${dir}:${process.env.PATH}`,
          Q_READY: join(dir, "ready"),
          Q_PUBLISH_ROOT: dir,
          Q_DEADLINE: String(mode === "deadline"),
        },
        stdout: "pipe",
        stderr: "pipe",
      },
    );
    const guard = setTimeout(() => proc.kill("SIGKILL"), 4000);
    try {
      const stderr = await new Response(proc.stderr).text();
      expect(stderr).toBe("");
      expect(await proc.exited).toBe(0);
      expect(JSON.parse(await new Response(proc.stdout).text())).toEqual({
        files: 0,
        ended: true,
      });
    } finally {
      clearTimeout(guard);
    }
  } finally {
    try {
      process.kill(
        Number(await readFile(join(dir, "ready"), "utf8")),
        "SIGKILL",
      );
    } catch {}
    await rm(dir, { recursive: true, force: true });
  }
});
