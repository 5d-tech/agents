// A fake Agency platform for the download tests: a real HTTP server speaking the Connect JSON wire of AppService.ResolveBundleDownload
// (checked against app.agency) plus a presigned-style download path. It records every request's headers so a test can prove
// that no credential is ever sent, and it can misbehave on purpose (private agent, wrong hash, oversized, cut-off, rate limit, malformed answers).
import { createHash, randomUUID } from "node:crypto";
import { OPEN_BUNDLE_LOOKUP_PATH } from "../src/agent-download.ts";

export interface FakeAgent {
  owner: string;
  name: string;
  version: string;
  bytes: Uint8Array;
  /** Private agents answer 404, like missing ones. */
  private?: boolean;
  /** Advertise this hash instead of the real one. */
  wrongSha?: string;
  /** Advertise this size instead of the real one. */
  claimSize?: number;
  /** Serve different bytes than the ones hashed (same length). */
  swapBytes?: Uint8Array;
  /** Cut the download after this many bytes. */
  cutAt?: number;
  badUrl?: string;
}

export function startFakePlatform(agents: FakeAgent[]) {
  const seen: { path: string; headers: Record<string, string>; body?: any }[] =
    [];
  let limited = false;
  const ids = new Map<string, { agentId: string; bundleId: string }>();
  const idOf = (a: FakeAgent) =>
    ids.get(`${a.owner}/${a.name}`) ??
    (ids.set(`${a.owner}/${a.name}`, {
      agentId: randomUUID(),
      bundleId: randomUUID(),
    }),
    ids.get(`${a.owner}/${a.name}`)!);
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req): Promise<Response> {
      const url = new URL(req.url);
      const headers = Object.fromEntries(req.headers.entries());
      if (url.pathname === OPEN_BUNDLE_LOOKUP_PATH) {
        const body = await req.json().catch(() => undefined);
        seen.push({ path: url.pathname, headers, body });
        if (limited)
          return Response.json(
            {
              code: "resource_exhausted",
              message: "bundle resolve rate limit exceeded",
            },
            { status: 429 },
          );
        if (!body?.handle && !body?.agentId)
          return Response.json(
            { code: "invalid_argument", message: "missing target" },
            { status: 400 },
          );
        const found = agents.find(
          (a) =>
            !a.private &&
            (body.handle
              ? a.owner === body.handle.owner && a.name === body.handle.name
              : idOf(a).agentId === body.agentId) &&
            (!body.version || a.version === body.version),
        );
        if (!found)
          return Response.json(
            { code: "not_found", message: "agent bundle not found" },
            { status: 404 },
          );
        const real = createHash("sha256").update(found.bytes).digest("hex");
        const { agentId, bundleId } = idOf(found);
        return Response.json({
          agentId,
          bundleId,
          name: found.name,
          version: found.version,
          sha256: found.wrongSha ?? real,
          sizeBytes: String(found.claimSize ?? found.bytes.length),
          downloadUrl:
            found.badUrl ??
            `http://127.0.0.1:${server.port}/dl/${found.owner}/${found.name}/${found.version}?sig=SECRET-SIGNATURE`,
          expiresAt: new Date(Date.now() + 60_000).toISOString(),
        });
      }
      if (url.pathname.startsWith("/dl/")) {
        seen.push({ path: url.pathname, headers });
        const [, , owner, name, version] = url.pathname.split("/");
        const a = agents.find(
          (x) => x.owner === owner && x.name === name && x.version === version,
        );
        if (!a) return new Response("gone", { status: 404 });
        const data = a.swapBytes ?? a.bytes;
        if (a.cutAt !== undefined) {
          return new Response(
            new ReadableStream({
              start(c) {
                c.enqueue(data.slice(0, a.cutAt));
                c.error(new Error("cut"));
              },
            }),
            { headers: { "content-length": String(data.length) } },
          );
        }
        return new Response(new Uint8Array(data));
      }
      return new Response("not found", { status: 404 });
    },
  });
  return {
    url: `http://127.0.0.1:${server.port}`,
    seen,
    rateLimit: (on: boolean) => {
      limited = on;
    },
    stop: () => server.stop(true),
    idOf,
  };
}
