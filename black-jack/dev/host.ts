// A local scene host built only from the protocols SDK, for developing and
// testing this agent without the Agency platform. Not for production.
//
//   bun dev/host.ts            host on http://localhost:4770
//   AGENT_URL=http://localhost:4760 (default) — the agent it talks to
//
// Why it exists: the protocols repo's own demo host refuses bundle scenes
// (`bundle-unsupported`: it loads one document through srcdoc), and this
// agent's scene is a Vite bundle. The spec ("Scene host requirements",
// "Serving a bundle") says what a host must do; the SDK ships the portable
// parts (the bootstrap, the CSP, the iframe sandbox and allow lists, the
// bundle content types, the message validator). This file adds the rest:
//
//   - the host page (approval, the iframe, the bridge, a small transcript)
//     on :4770, with the agent proxied at /portal.v1 (same origin as the
//     page, so the SDK client needs no CORS)
//   - a separate scene origin on :4771 that serves each approved bundle under
//     /s/<key>/ with the scene CSP, `frame-ancestors` the host, the entry
//     wrapped by buildSceneDocument, `nosniff`, no referrer, and ACAO *. A
//     `file` entry (the scene's large JS, and the entry document if it is
//     one) is read from the agent's file route, at the version the entry
//     pins (the agent pins every reference it sends)
//
// The host page registers an approved bundle with the scene origin (the real
// platform reads it from the session log server-side; that difference is
// local to this dev host).

import {
  buildSceneDocument,
  encodeFilePath,
  type FileReference,
  parseFileReference,
  parseSceneBundle,
  SCENE_DOCUMENT_CSP,
  type SceneBundleFile,
  sceneBundleFileContent,
  sceneBundleType,
} from "@portal-protocol/core/v1";
import { parseJson, readRecord, readString } from "../src/shared/json.ts";

const HOST_PORT = Number(process.env.HOST_PORT ?? 4770);
const SCENE_PORT = Number(process.env.SCENE_PORT ?? 4771);
const AGENT_URL = (process.env.AGENT_URL ?? "http://localhost:4760").replace(
  /\/$/,
  "",
);
const HOST_ORIGIN = `http://localhost:${HOST_PORT}`;
const SCENE_ORIGIN = `http://localhost:${SCENE_PORT}`;
const here = new URL(".", import.meta.url);

/** The SDK's public entry (the workspace package), bundled for the browser
 * once at start. */
async function bundleSdk(): Promise<string> {
  const result = await Bun.build({
    entrypoints: [Bun.resolveSync("@portal-protocol/core/v1", import.meta.dir)],
    target: "browser",
    format: "esm",
  });
  const output = result.outputs[0];
  if (!result.success || !output)
    throw new Error(`SDK browser bundle failed: ${result.logs.join("\n")}`);
  return output.text();
}

const sdk = await bundleSdk();
const installations = new Map<
  string,
  { entry: string; files: Record<string, SceneBundleFile>; sessionId: string }
>();

/** The bytes of the session file that a reference names, from the agent's
 * file route: the pinned version, or the current one. */
function readSessionFile(
  sessionId: string,
  file: FileReference,
): Promise<Response> {
  const url = `${AGENT_URL}/portal.v1/sessions/${encodeURIComponent(sessionId)}/files/${encodeFilePath(file.path)}`;
  return fetch(file.sha256 ? `${url}?sha256=${file.sha256}` : url);
}

/** The session file behind a bundle file's `files:` reference, or undefined
 * when the file is text, the reference is not valid, or the agent has no
 * such version. */
async function sessionFileOf(
  sessionId: string,
  file: SceneBundleFile,
): Promise<Response | undefined> {
  const reference = file.file ? parseFileReference(file.file) : undefined;
  if (!reference) return undefined;
  const upstream = await readSessionFile(sessionId, reference);
  return upstream.ok ? upstream : undefined;
}

const HOST_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  `connect-src 'self' ${SCENE_ORIGIN}`,
  `frame-src ${SCENE_ORIGIN}`,
  "img-src 'self' data:",
].join("; ");

/** The host page's own files: path -> file in dev/ and its content type. */
const PAGES = new Map([
  ["/", { name: "index.html", type: "text/html; charset=utf-8" }],
  ["/host.js", { name: "host.js", type: "text/javascript; charset=utf-8" }],
]);

const hostServer = Bun.serve({
  port: HOST_PORT,
  idleTimeout: 255,
  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname.startsWith("/portal.v1")) {
      // Proxy to the agent; the SSE stream passes through unbuffered.
      const target = `${AGENT_URL}${url.pathname}${url.search}`;
      const headers = new Headers(request.headers);
      headers.delete("host");
      headers.delete("accept-encoding");
      const init: RequestInit = {
        method: request.method,
        headers,
        redirect: "manual",
      };
      if (request.method !== "GET" && request.method !== "HEAD")
        init.body = await request.arrayBuffer();
      const upstream = await fetch(target, init);
      // Bun's fetch has already decoded the body; drop the encoding headers.
      const out = new Headers(upstream.headers);
      out.delete("content-encoding");
      out.delete("content-length");
      return new Response(upstream.body, {
        status: upstream.status,
        headers: out,
      });
    }
    if (url.pathname === "/sdk.js")
      return new Response(sdk, {
        headers: { "content-type": "text/javascript; charset=utf-8" },
      });
    if (url.pathname === "/config.js")
      return new Response(
        `export const SCENE_ORIGIN = ${JSON.stringify(SCENE_ORIGIN)};`,
        { headers: { "content-type": "text/javascript; charset=utf-8" } },
      );
    const file = PAGES.get(url.pathname);
    if (!file) return new Response("not found", { status: 404 });
    return new Response(Bun.file(new URL(file.name, here)), {
      headers: {
        "content-type": file.type,
        "cache-control": "no-store",
        "content-security-policy": HOST_CSP,
        "referrer-policy": "no-referrer",
      },
    });
  },
});

/** Headers of every scene-origin response, refusals included. */
function sceneHeaders(type?: string): Headers {
  const headers = new Headers({
    "content-security-policy": `${SCENE_DOCUMENT_CSP}; frame-ancestors ${HOST_ORIGIN}`,
    "x-content-type-options": "nosniff",
    "referrer-policy": "no-referrer",
    "access-control-allow-origin": "*",
    "cache-control": "no-store",
  });
  if (type) headers.set("content-type", type);
  return headers;
}

const sceneServer = Bun.serve({
  port: SCENE_PORT,
  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === "/register") {
      const cors = {
        "access-control-allow-origin": HOST_ORIGIN,
        "access-control-allow-headers": "content-type",
        "access-control-allow-methods": "POST",
      };
      if (request.method === "OPTIONS")
        return new Response(null, { status: 204, headers: cors });
      if (
        request.method !== "POST" ||
        request.headers.get("origin") !== HOST_ORIGIN
      )
        return new Response("forbidden", { status: 403 });
      const body = readRecord(parseJson(await request.text()));
      const entry = readString(body.entry);
      const sessionId = readString(body.sessionId);
      const files = parseSceneBundle(entry, body.files);
      if (!files || entry === undefined || !sessionId)
        return new Response("invalid bundle", { status: 400, headers: cors });
      const key = crypto.randomUUID().replaceAll("-", "");
      installations.set(key, { entry, files, sessionId });
      return Response.json(
        { url: `${SCENE_ORIGIN}/s/${key}/${entry}` },
        { headers: cors },
      );
    }
    const match = /^\/s\/([0-9a-f]{32})\/(.+)$/.exec(url.pathname);
    const key = match?.[1];
    const installation = key ? installations.get(key) : undefined;
    const path = match?.[2];
    const file = installation && path ? installation.files[path] : undefined;
    if (!installation || !path || !file)
      return new Response("not found", {
        status: 404,
        headers: sceneHeaders(),
      });
    if (path === installation.entry) {
      // A `file` entry is the pinned version's bytes, wrapped like a text one.
      const text =
        file.text ??
        (await (await sessionFileOf(installation.sessionId, file))?.text());
      if (text === undefined)
        return new Response("not found", {
          status: 404,
          headers: sceneHeaders(),
        });
      return new Response(buildSceneDocument(text), {
        headers: sceneHeaders("text/html; charset=utf-8"),
      });
    }
    const type = sceneBundleType(path);
    if (!type || type.startsWith("text/html"))
      return new Response("not found", {
        status: 404,
        headers: sceneHeaders(),
      });
    const content = sceneBundleFileContent(file);
    if (content)
      return new Response(content.slice(), {
        headers: sceneHeaders(type),
      });
    const upstream = await sessionFileOf(installation.sessionId, file);
    if (!upstream)
      return new Response("not found", {
        status: 404,
        headers: sceneHeaders(),
      });
    // The bundle path's type, as for a text file, not the file's own.
    return new Response(upstream.body, { headers: sceneHeaders(type) });
  },
});

console.log(
  `dev scene host: ${HOST_ORIGIN}  (agent ${AGENT_URL}, scene origin ${SCENE_ORIGIN})`,
);
process.on("SIGTERM", () => {
  hostServer.stop(true);
  sceneServer.stop(true);
  process.exit(0);
});
