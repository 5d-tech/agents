// Downloading an Open agent: the reference grammar, the Connect JSON lookup against a fake platform (a real HTTP server), no credential ever sent,
// and every way the answer or the bundle can be wrong: private or missing, rate limit, malformed contract, too large, wrong hash, cut off, unreachable.
import { afterAll, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import type { JsonObject } from "@portal-protocol/core/v1";
import { z } from "zod";
import {
  AgentDownloadError,
  downloadOpenAgent,
  OPEN_BUNDLE_LOOKUP_PATH,
  parseAgentRef,
} from "../src/agent-download.ts";
import { type FakeAgent, startFakePlatform } from "./fake-platform.ts";
import { readWire } from "./wire-fixture.ts";

const bytes = new TextEncoder().encode("pretend this is a bundle ".repeat(200));
const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
const agent = (over: Partial<FakeAgent> = {}): FakeAgent => ({
  owner: "sam",
  name: "alexi",
  version: "0.1.21",
  bytes,
  ...over,
});
const platforms: { stop(): void }[] = [];
afterAll(() =>
  platforms.forEach((p) => {
    p.stop();
  }),
);
const start = (agents: FakeAgent[]) => {
  const p = startFakePlatform(agents);
  platforms.push(p);
  return p;
};
const opts = (p: { url: string }, over: JsonObject = {}) => ({
  platformUrl: p.url,
  allowInsecure: true,
  maxBytes: 10_000_000,
  ...over,
});
const code = async (promise: Promise<unknown>) => {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(AgentDownloadError);
    return readWire(error, z.instanceof(AgentDownloadError)).code;
  }
  throw new Error("expected a refusal");
};

test("references: @owner/name, with a version inline or apart, an app.agency link, an agent id; anything else is refused", () => {
  expect(parseAgentRef("@sam/alexi")).toMatchObject({
    kind: "handle",
    owner: "sam",
    name: "alexi",
    display: "@sam/alexi",
  });
  expect(parseAgentRef("@sam/alexi@0.1.21")).toMatchObject({
    owner: "sam",
    name: "alexi",
    version: "0.1.21",
  });
  expect(parseAgentRef("@sam/alexi", "0.1.21")).toMatchObject({
    version: "0.1.21",
  });
  expect(parseAgentRef("@Sam/alexi")).toMatchObject({ owner: "sam" }); // handles are lowercase
  expect(parseAgentRef("https://app.agency/@sam/alexi")).toMatchObject({
    kind: "handle",
    owner: "sam",
    name: "alexi",
  });
  expect(parseAgentRef("https://app.agency/@sam/alexi/chat?x=1")).toMatchObject(
    { name: "alexi" },
  );
  const id = "10000000-0000-4000-8000-000000000001";
  expect(parseAgentRef(`https://app.agency/agents/${id}`)).toMatchObject({
    kind: "agent-id",
    agentId: id,
  });
  expect(parseAgentRef(`agency://agents/${id}@1.0.0`)).toMatchObject({
    kind: "agent-id",
    agentId: id,
    version: "1.0.0",
  });
  for (const bad of [
    "",
    "alexi",
    "@sam",
    "@sam/",
    "@/alexi",
    "@sam/a/b",
    "@sam/alexi@",
    "@bad name/x",
    "https://evil.example/@sam/alexi",
    "https://app.agency.evil.example/@sam/x",
    "https://user:pw@app.agency/@sam/x",
    "https://app.agency/",
    "https://app.agency/about",
    "agency://agents/not-a-uuid",
    "x".repeat(400),
  ])
    expect(() => parseAgentRef(bad)).toThrow(AgentDownloadError);
  expect(() => parseAgentRef("@sam/alexi", "bad version")).toThrow(
    AgentDownloadError,
  );
  expect(() => parseAgentRef("@sam/alexi@1.0.0", "2.0.0")).toThrow(/differ/u);
});

test("an Open agent is resolved and downloaded; the request is the Connect JSON wire and carries no credential, cookie or token", async () => {
  const p = start([agent()]);
  const got = await downloadOpenAgent(parseAgentRef("@sam/alexi"), opts(p));
  expect(got).toMatchObject({
    name: "alexi",
    version: "0.1.21",
    owner: "sam",
    sha256: sha(bytes),
    sizeBytes: bytes.length,
  });
  expect(got.agentId).toMatch(/^[0-9a-f-]{36}$/u);
  expect(Buffer.from(got.bytes).equals(Buffer.from(bytes))).toBe(true);
  const [resolve, download] = p.seen;
  expect(resolve!.path).toBe(OPEN_BUNDLE_LOOKUP_PATH);
  expect(resolve!.body).toEqual({
    handle: { owner: "sam", name: "alexi" },
    version: "",
  });
  expect(resolve!.headers["content-type"]).toBe("application/json");
  expect(resolve!.headers["connect-protocol-version"]).toBe("1");
  for (const r of [resolve!, download!])
    for (const h of [
      "authorization",
      "cookie",
      "x-api-key",
      "proxy-authorization",
    ])
      expect(r.headers[h]).toBeUndefined();
  // A version and an agent id go over the wire as the platform defines them.
  await downloadOpenAgent(parseAgentRef("@sam/alexi", "0.1.21"), opts(p));
  expect(p.seen.filter((s) => s.body).at(-1)!.body.version).toBe("0.1.21");
  await downloadOpenAgent(
    { kind: "agent-id", agentId: p.idOf(agent()).agentId, display: "id" },
    opts(p),
  );
  expect(p.seen.filter((s) => s.body).at(-1)!.body).toEqual({
    agentId: p.idOf(agent()).agentId,
    version: "",
  });
});

test("a private or missing agent is not found (the same answer), with a refusal that names no login and leaks no signed URL", async () => {
  const p = start([agent({ name: "secret", private: true })]);
  for (const name of ["secret", "nothing-here"]) {
    try {
      await downloadOpenAgent(parseAgentRef(`@sam/${name}`), opts(p));
      throw new Error("should refuse");
    } catch (error) {
      expect(readWire(error, z.instanceof(AgentDownloadError)).code).toBe(
        "not_found",
      );
      expect(readWire(error, z.instanceof(Error)).message).toContain("Open");
      expect(readWire(error, z.instanceof(Error)).message).not.toContain(
        "SECRET-SIGNATURE",
      );
    }
  }
  expect(p.seen.every((s) => s.path.endsWith("ResolveBundleDownload"))).toBe(
    true,
  ); // nothing was downloaded
  expect(
    await code(
      downloadOpenAgent(
        parseAgentRef("@sam/alexi", "9.9.9"),
        opts(start([agent()])),
      ),
    ),
  ).toBe("not_found"); // an unknown version
});

test("a rate limit, a rejected handle and a malformed answer are refused with their own codes", async () => {
  const p = start([agent()]);
  p.rateLimit(true);
  expect(
    await code(downloadOpenAgent(parseAgentRef("@sam/alexi"), opts(p))),
  ).toBe("rate_limited");
  p.rateLimit(false);
  const bad = (over: Partial<FakeAgent>) =>
    code(
      downloadOpenAgent(
        parseAgentRef("@sam/alexi"),
        opts(start([agent(over)])),
      ),
    );
  expect(await bad({ wrongSha: "not-a-hash" })).toBe("bad_contract");
  expect(await bad({ claimSize: 0 })).toBe("bad_contract");
  expect(await bad({ badUrl: "not a url" })).toBe("bad_contract");
  expect(await bad({ badUrl: "https://user:pw@example.test/x.axe" })).toBe(
    "bad_contract",
  );
  expect(
    await code(
      downloadOpenAgent(parseAgentRef("@sam/alexi"), {
        ...opts(start([agent()])),
        allowInsecure: false,
      }),
    ),
  ).toBe("bad_contract"); // http download refused in production
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: () => new Response("<html>", { status: 200 }),
  });
  expect(
    await code(
      downloadOpenAgent(
        parseAgentRef("@sam/alexi"),
        opts({ url: `http://127.0.0.1:${server.port}` }),
      ),
    ),
  ).toBe("bad_contract");
  server.stop(true);
});

test("the size limit applies to what the platform says and to what is actually sent; a wrong hash discards the bytes unread", async () => {
  expect(
    await code(
      downloadOpenAgent(
        parseAgentRef("@sam/alexi"),
        opts(start([agent()]), { maxBytes: 1000 }),
      ),
    ),
  ).toBe("too_large"); // declared too large: no download at all
  const declaredOnly = start([agent()]);
  await code(
    downloadOpenAgent(
      parseAgentRef("@sam/alexi"),
      opts(declaredOnly, { maxBytes: 1000 }),
    ),
  );
  expect(declaredOnly.seen.some((s) => s.path.startsWith("/dl/"))).toBe(false);
  // Claims a small size but sends more: stopped at the claim.
  expect(
    await code(
      downloadOpenAgent(
        parseAgentRef("@sam/alexi"),
        opts(start([agent({ claimSize: 500 })])),
      ),
    ),
  ).toBe("too_large");
  // Right size, other bytes: the hash catches it.
  const other = new Uint8Array(bytes.length).fill(7);
  expect(
    await code(
      downloadOpenAgent(
        parseAgentRef("@sam/alexi"),
        opts(start([agent({ swapBytes: other })])),
      ),
    ),
  ).toBe("hash_mismatch");
  // Advertises another hash.
  expect(
    await code(
      downloadOpenAgent(
        parseAgentRef("@sam/alexi"),
        opts(start([agent({ wrongSha: "a".repeat(64) })])),
      ),
    ),
  ).toBe("hash_mismatch");
  // Fewer bytes than promised, and a cut-off stream.
  expect(
    await code(
      downloadOpenAgent(
        parseAgentRef("@sam/alexi"),
        opts(start([agent({ claimSize: bytes.length + 10 })])),
      ),
    ),
  ).toBe("hash_mismatch");
  expect(
    await code(
      downloadOpenAgent(
        parseAgentRef("@sam/alexi"),
        opts(start([agent({ cutAt: 100 })])),
      ),
    ),
  ).toBe("unavailable");
});

test("an unreachable platform is unavailable, and each request is bounded in time", async () => {
  expect(
    await code(
      downloadOpenAgent(parseAgentRef("@sam/alexi"), {
        platformUrl: "http://127.0.0.1:1",
        allowInsecure: true,
        maxBytes: 1000,
      }),
    ),
  ).toBe("unavailable");
  const hang = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: () => new Promise<Response>(() => {}),
  });
  const t0 = Date.now();
  expect(
    await code(
      downloadOpenAgent(parseAgentRef("@sam/alexi"), {
        platformUrl: `http://127.0.0.1:${hang.port}`,
        allowInsecure: true,
        maxBytes: 1000,
        timeoutMs: 300,
      }),
    ),
  ).toBe("unavailable");
  expect(Date.now() - t0).toBeLessThan(3000);
  hang.stop(true);
});

test("a link with a malformed percent escape is a bad_ref refusal, not a URIError", () => {
  for (const link of [
    "https://app.agency/@a/%E0",
    "https://app.agency/@%E0/x",
    "https://app.agency/agents/%",
  ]) {
    try {
      parseAgentRef(link);
      throw new Error("should have been refused");
    } catch (error) {
      expect(error).toBeInstanceOf(AgentDownloadError);
      expect(readWire(error, z.instanceof(AgentDownloadError)).code).toBe(
        "bad_ref",
      );
    }
  }
});
