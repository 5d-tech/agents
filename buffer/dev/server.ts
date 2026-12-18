// Runs the buffer agent on your machine without a sandbox or a Portal
// host, for trying the scene and modes:
//
//   bun dev/server.ts                    a new state folder each run
//   bun dev/server.ts --state ./my-state keep the buffers there
//   bun dev/server.ts --port 4780
//   bun dev/server.ts --allow-shell      the model's bash runs real commands here
//
// Then open http://localhost:4780 (?buffer=todo opens a buffer). The
// agent's own code runs as in the sandbox (modes in Workers, the state in a
// folder), driven by scene-loop's test harness, and the page gets a small
// kit over HTTP in place of a host's. The model is scripted: it says what
// it got, and "make a counter" writes a counter mode, to show one. For the
// real model and the runtime's tools, run `aex run . --web`. An entry
// point, not a library module.

import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mismatch } from "@5d-tech/scene-loop";
import type { FakeReply } from "@5d-tech/scene-loop/testing";
import { firstStep, testApp } from "@5d-tech/scene-loop/testing";
import { type JsonValue, parseJsonText } from "@portal-protocol/core/v1";
import { type Static, Type } from "typebox";
import { createBuffer } from "../src/app.ts";
import { JsonData } from "../src/buffers.ts";
import { ImageStore } from "../src/images.ts";

const flag = (option: string) => {
  const at = process.argv.indexOf(option);
  return at === -1 ? undefined : process.argv[at + 1];
};
const port = Number(flag("--port") ?? 4780);
const stateDir = flag("--state") ?? mkdtempSync(join(tmpdir(), "buffer-dev-"));
const root = new URL("../", import.meta.url);
const codemirror = new Uint8Array(
  readFileSync(new URL("vendor/codemirror.iife.min.js", root)),
);
const scene = readFileSync(new URL("src/scene.html", root), "utf8");
const images = new ImageStore(stateDir);
const SESSION = "s1";

/** A mode the scripted model writes when asked for a counter. */
const COUNTER = String.raw`let count = (await buf.get("count")) ?? 0;
await buf.readOnly(true);
buf.set("Counter\n", { face: "title" });
buf.append("+ adds one, - takes one away, r resets. Or click the number.\n\n", { face: "subtle" });
buf.setRegion("count", String(count), { face: "accent", action: "inc" });
buf.append("\n\n");
buf.append("Reset", { button: true, action: "reset" });
async function show() { await buf.put("count", count); await buf.setRegion("count", String(count)); }
buf.command("inc", async () => { count += 1; await show(); });
buf.command("dec", async () => { count -= 1; await show(); });
buf.command("reset", async () => { count = 0; await show(); });
buf.key("+", "inc"); buf.key("=", "inc"); buf.key("-", "dec"); buf.key("r", "reset");`;

/** The scripted model. */
function complete(
  _alias: string,
  messages: { role: string; content?: string | null }[],
): FakeReply {
  const input = String(messages.at(-1)?.content ?? "");
  if (!firstStep(messages)) return "Done.";
  if (/counter/iu.test(input))
    return {
      calls: [
        { name: "mode_write", args: { name: "counter", code: COUNTER } },
        {
          name: "buffer_open",
          args: { name: "counter", title: "Counter", mode: "counter" },
        },
      ],
    };
  const request = /<request>\n([\s\S]*?)\n<\/request>/u.exec(input)?.[1];
  return `(A scripted model: no model is connected.) You asked: "${request ?? input.slice(0, 200)}". Ask for "a counter" to see a mode the model writes.`;
}

const buffer = createBuffer({ codemirror, stateDir });
const t = await testApp(buffer.app, {
  models: { complete },
  shell: process.argv.includes("--allow-shell"),
});
await buffer.start(t.engine);

/** The kit the page gets in place of a host's: events over HTTP, and the
 * views, turns, tasks and cues by polling. */
const KIT = String.raw`<script>
window.kit = (() => {
  const views = new Map(), families = new Map(), values = new Map(), cues = new Map();
  const on = (map, name, fn) => map.set(name, [...(map.get(name) || []), fn]);
  async function send(name, args) {
    const reply = await fetch("/send", { method: "POST", body: JSON.stringify({ name, args: args === undefined ? null : args }) });
    const body = await reply.json();
    if (!reply.ok) throw new Error(body.error);
    return body.value;
  }
  async function poll() {
    try {
      const body = await (await fetch("/poll")).json();
      for (const [name, value] of Object.entries(body.views)) {
        if (JSON.stringify(values.get(name)) === JSON.stringify(value)) continue;
        values.set(name, value);
        for (const fn of views.get(name) || []) fn(value, false);
        const colon = name.indexOf(":");
        if (colon !== -1) {
          const familyName = name.slice(0, colon);
          const key = name.slice(colon + 1);
          for (const fn of families.get(familyName) || []) fn(key, value, false);
        }
      }
      for (const name of [...values.keys()]) {
        const colon = name.indexOf(":");
        if (colon === -1 || Object.hasOwn(body.views, name)) continue;
        values.delete(name);
        const familyName = name.slice(0, colon);
        const key = name.slice(colon + 1);
        for (const fn of families.get(familyName) || []) fn(key, null, false);
      }
      for (const cue of body.cues) for (const fn of cues.get(cue.name) || []) fn(cue.data);
    } catch {}
    setTimeout(poll, 100);
  }
  const view = (name, fn) => { on(views, name, fn); if (values.has(name)) fn(values.get(name), true); };
  const family = (name, fn) => {
    on(families, name, fn);
    const prefix = name + ":";
    for (const [slot, value] of values) if (slot.startsWith(prefix)) fn(slot.slice(prefix.length), value, true);
  };
  setTimeout(poll, 0);
  const wanted = new URLSearchParams(location.search).get("buffer");
  if (wanted) setTimeout(() => { for (const fn of cues.get("show") || []) fn({ buffer: wanted }); }, 0);
  return Object.freeze({
    send,
    view,
    family,
    onCue: (name, fn) => on(cues, name, fn),
    onTurn: (fn) => view("loop.turn", (turn) => fn(turn || { active: false, queued: 0 })),
    onTask: (fn) => view("loop.tasks", (tasks) => fn(tasks || [])),
    cancelTask: (id) => send("loop.cancel", { id }),
  });
})();
</script>`;

/** What the page's kit posts: an event and its arguments. */
const Sent = Type.Object({ name: Type.String(), args: JsonData });

const VIEWS = [
  "buffers",
  "prompt",
  "images",
  "reply",
  "loop.turn",
  "loop.tasks",
];
const CUES = ["say", "error", "prompt", "routed", "show"];
const sent = new Map<string, number>();

Bun.serve({
  port,
  idleTimeout: 255,
  async fetch(request) {
    const { pathname } = new URL(request.url);
    if (pathname === "/") {
      const at = scene.indexOf("<head>") + "<head>".length;
      return new Response(`${scene.slice(0, at)}${KIT}${scene.slice(at)}`, {
        headers: { "content-type": "text/html; charset=utf-8" },
      });
    }
    if (
      pathname === "/codemirror.iife.min.js" ||
      pathname === "/files/lib/codemirror.iife.min.js"
    )
      return new Response(Buffer.from(codemirror), {
        headers: { "content-type": "text/javascript" },
      });
    if (pathname.startsWith("/files/images/")) {
      const bytes = images.get(decodeURIComponent(pathname.slice(7)));
      return bytes === undefined
        ? new Response("not found", { status: 404 })
        : new Response(Buffer.from(bytes));
    }
    if (pathname === "/send" && request.method === "POST") {
      const body = parseJsonText(await request.text()) ?? null;
      try {
        const wrong = mismatch(Sent, body);
        if (wrong !== undefined) throw new Error(wrong);
        // SAFETY: `body` matched the Sent schema just above.
        const { name, args } = body as Static<typeof Sent>;
        const value = await t.engine.dispatch(name, args, "scene", SESSION);
        return Response.json({ value });
      } catch (error) {
        return Response.json(
          { error: error instanceof Error ? error.message : String(error) },
          { status: 400 },
        );
      }
    }
    if (pathname === "/poll") {
      const cues = CUES.flatMap((name) => {
        const all = t.cues(name, SESSION);
        const from = sent.get(name) ?? 0;
        sent.set(name, all.length);
        return all.slice(from).map((data) => ({ name, data }));
      });
      const views: Record<string, JsonValue> = Object.fromEntries(
        VIEWS.map((name) => [name, t.view(name, SESSION) ?? null]),
      );
      for (const [key, value] of t.family("doc", SESSION))
        views[`doc:${key}`] = value;
      return Response.json({ views, cues });
    }
    return new Response("not found", { status: 404 });
  },
});
console.log(`buffer (dev): http://localhost:${port}  state: ${stateDir}`);
