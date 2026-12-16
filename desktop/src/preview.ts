// Local-only browser host for Desktop 97: the shared scene host (tools/scene-host) on the SDK's bridge.
import { readFile } from "node:fs/promises";
import { modelAccessFrom } from "@5d-tech/agent-core";
import { createDesktopAgent } from "./agent.ts";
import { brokerCompletion } from "./builder.ts";
import { desktopFileStore, openDesktopStore } from "./persistence.ts";

const demo = new URL("../../tools/scene-host/", import.meta.url);
const sceneHtml = await readFile(
  new URL("../scene/index.html", import.meta.url),
  "utf8",
);
const access = modelAccessFrom(process.env, "default", {
  fast: process.env.DESKTOP_FAST_MODEL ?? "",
});
const agent = createDesktopAgent({
  files: desktopFileStore(
    process.env,
    new URL("../.desktop-state", import.meta.url).pathname,
  ),
  iterative: true,
  routeRequests: true,
  store: await openDesktopStore(
    process.env,
    new URL("../.desktop-state", import.meta.url).pathname,
  ),
  html: sceneHtml,
  complete: access
    ? brokerCompletion(access)
    : async () => {
        throw new Error(
          "Custom app building needs a model connection. Timer, List and Tracker are ready to use while it reconnects.",
        );
      },
});

/** Bundles the actual SDK for the demo host's browser client. */
async function bundleSdk(): Promise<string> {
  const result = await Bun.build({
    entrypoints: [Bun.resolveSync("@portal-protocol/core/v1", import.meta.dir)],
    target: "browser",
    format: "esm",
  });
  const output = result.outputs[0];
  if (!result.success || !output)
    throw new Error("Could not bundle the Portal browser client.");
  return output.text();
}

/** Replaces one anchor in the shared demo's host script. Throws when the
 * anchor is gone, so a change to host.js cannot silently drop a patch. */
function patch(source: string, anchor: string, replacement: string): string {
  if (!source.includes(anchor))
    throw new Error(`tools/scene-host/host.js no longer contains: ${anchor}`);
  return source.replace(anchor, replacement);
}

/** Labels the shared demo as a desktop host and reads app files through it. */
function desktopHost(source: string): string {
  const patches: [string, string][] = [
    [
      "function messageFor(installation, event, replay) {",
      "function messageFor(installation, event, replay) {\n  event = desktopFileEvents.get(event.sequence) ?? event;",
    ],
    [
      "  const sceneId = installation?.scene.sceneId;",
      "  if (!desktopFilesReady(installation)) return;\n  const sceneId = installation?.scene.sceneId;",
    ],
    [
      "(installation?.scene.fileAccess?.length ?? 0) > 0",
      '(installation?.scene.fileAccess ?? []).some(prefix => prefix !== "desktop-apps/")',
    ],
    [
      "  session.onEvent((event) => {",
      "  let delivery = Promise.resolve();\n  session.onEvent((event) => {\n    delivery = delivery.then(async () => {\n    await hydrateDesktopEvent(event);",
    ],
    [
      "    refresh();\n  });\n  await session.connect();",
      "    refresh();\n    }).catch(error => showTranscript(`Could not load desktop files: ${error.message}`));\n  });\n  await session.connect();",
    ],
    [
      'title ?? "Untitled"',
      '(title ?? "Untitled") + " · Reads app files in desktop-apps/ · API access: " + (installation.scene.csp?.connectDomains?.join(", ") || "none")',
    ],
  ];
  return patches
    .reduce(
      (text, [anchor, replacement]) => patch(text, anchor, replacement),
      source,
    )
    .replaceAll("scene-demo-session", "desktop-97-preview");
}

const [sdk, index, host, previewFiles] = await Promise.all([
  bundleSdk(),
  readFile(new URL("index.html", demo), "utf8"),
  readFile(new URL("host.js", demo), "utf8"),
  readFile(new URL("./preview-files.js", import.meta.url), "utf8"),
]);
const files = new Map([
  [
    "/",
    {
      type: "text/html",
      body: index
        .replaceAll("Chess scene demo", "Desktop 97 preview")
        .replace("Portal · Scene demo", "Desktop 97")
        .replace(
          "Say anything to open a board. Then try: new board · close",
          "Describe an app to build, such as a tea timer",
        )
        .replace("Remount scene", "Open / remount desktop")
        .replace(
          '<div id="hint"></div>',
          '<div id="hint">Local development preview. Built-in apps work offline; app generation uses your configured model service.</div>',
        ),
    },
  ],
  [
    "/host.js",
    { type: "text/javascript", body: `${previewFiles}\n${desktopHost(host)}` },
  ],
  ["/sdk.js", { type: "text/javascript", body: sdk }],
  ["/desktop.html", { type: "text/html", body: sceneHtml }],
]);
const hostCsp =
  "default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self' https:; img-src 'self' data: blob:; media-src data: blob:; font-src data:; frame-src 'none'; frame-ancestors 'none'; form-action 'none'; object-src 'none'; base-uri 'none'";
const upstream = process.env.DESKTOP_AGENT_URL;
const server = Bun.serve({
  hostname: "127.0.0.1",
  port: Number(process.env.PORT ?? "8083"),
  idleTimeout: 255,
  async fetch(request) {
    const { pathname } = new URL(request.url);
    if (pathname.startsWith("/portal.v1")) {
      if (upstream) {
        const target = new URL(request.url);
        const base = new URL(upstream);
        target.protocol = base.protocol;
        target.host = base.host;
        return fetch(new Request(target, request), { redirect: "manual" });
      }
      return agent.fetch(request);
    }
    const file = files.get(pathname);
    if (!file) return new Response("Not found", { status: 404 });
    return new Response(file.body, {
      headers: {
        "content-type": `${file.type}; charset=utf-8`,
        "cache-control": "no-store",
        "content-security-policy": hostCsp,
        "x-content-type-options": "nosniff",
        "referrer-policy": "no-referrer",
      },
    });
  },
});
console.log(`Desktop 97 preview: http://127.0.0.1:${server.port}`);
