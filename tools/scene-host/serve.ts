// The local scene host, for any agent: the agent at /portal.v1/* and a
// small browser host beside it (README.md). An entry-point helper, not a
// library module. Never deploy it.

/**
 * The SDK's public entry to bundle for the browser: the `@portal-protocol/core`
 * that the running agent has installed (resolved from its folder, the
 * process cwd), so the host works in the aex kit, whose SDK source is there
 * only to read. Inside the protocols repository without an install, the
 * SDK's source.
 */
function sdkEntry(): string {
  try {
    return Bun.resolveSync("@portal-protocol/core/v1", process.cwd());
  } catch {
    return Bun.resolveSync("@portal-protocol/core/v1", import.meta.dir);
  }
}

/** Bundles the SDK's public entry for the browser, once, at startup. */
async function bundleSdk(): Promise<string> {
  const result = await Bun.build({
    entrypoints: [sdkEntry()],
    target: "browser",
    format: "esm",
  });
  const output = result.outputs[0];
  if (!result.success || output === undefined)
    throw new Error("the SDK browser bundle failed to build");
  return output.text();
}

/** Static host files, read per request so an edit shows on reload. */
const STATIC_FILES = new Map([
  ["/", { file: "./index.html", type: "text/html; charset=utf-8" }],
  ["/host.js", { file: "./host.js", type: "text/javascript; charset=utf-8" }],
]);

/**
 * The host page's own policy. A `srcdoc` frame inherits its embedder's
 * policy and can only tighten it with its own, so this is also the outer
 * bound of what the scene document may do; that is why inline scripts and
 * styles are allowed here (the scene's inline code needs them; the frame's
 * meta policy then removes connections, images by URL, and the rest). What
 * the host itself needs beyond that is its module scripts and the agent on
 * this origin. No frame by URL: a scene that navigates its frame to a URL is
 * stopped by `frame-src 'none'`, which does not govern the `srcdoc` mount.
 * The product differs: there the scene loads from its own origin under the
 * scene host's headers, so the app page's policy need not carry these.
 */
const HOST_CSP =
  "default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; img-src 'self' data: blob:; media-src data: blob:; font-src data:; frame-src 'none'; frame-ancestors 'none'; form-action 'none'; object-src 'none'; base-uri 'none'";

/** The composer's default hint in index.html. */
const DEFAULT_PLACEHOLDER = 'placeholder="Message the agent"';

/** Serves `agent` and the demo host on `port`. `placeholder` is the
 * composer's hint, for an agent that wants to say what to try. */
export async function serveSceneDemo(
  agent: { fetch(request: Request): Response | Promise<Response> },
  port: number,
  options: { placeholder?: string } = {},
): Promise<void> {
  const sdk = await bundleSdk();
  const server = Bun.serve({
    port,
    idleTimeout: 255,
    async fetch(request) {
      const { pathname } = new URL(request.url);
      if (pathname.startsWith("/portal.v1")) return agent.fetch(request);
      if (pathname === "/sdk.js")
        return new Response(sdk, {
          headers: { "content-type": "text/javascript; charset=utf-8" },
        });
      const entry = STATIC_FILES.get(pathname);
      if (entry === undefined)
        return new Response("not found", { status: 404 });
      const file = Bun.file(new URL(entry.file, import.meta.url));
      const hint = options.placeholder;
      const body =
        pathname === "/" && hint !== undefined
          ? (await file.text()).replace(
              DEFAULT_PLACEHOLDER,
              `placeholder="${hint.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;")}"`,
            )
          : file;
      return new Response(body, {
        headers: {
          "content-type": entry.type,
          "cache-control": "no-store",
          "content-security-policy": HOST_CSP,
          "x-content-type-options": "nosniff",
          "referrer-policy": "no-referrer",
        },
      });
    },
  });

  console.log(`scene demo: http://localhost:${server.port}`);
  console.log(`agent card: http://localhost:${server.port}/portal.v1/`);
}
