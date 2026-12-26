// A live session borrows the tools its agent asks for from Q's chat, and Agency handles approvals.
// A tool Agency does not gate runs as it does for Q. A gated call shows Agency's
// approval card in Q's chat as a session-level block, closed once the agent's retry gets a final result or the session ends.
// Real stand-in fork calling its runtime the way an Agency agent does; a fake of Agency's runtime stands in for Q's own.

import { afterAll, expect, setDefaultTimeout, test } from "bun:test";
import type { JsonValue } from "@portal-protocol/core/v1";
import { z } from "zod";
import { createSessionFixture } from "./fork-session-fixture.ts";
import { readWire } from "./wire-fixture.ts";

setDefaultTimeout(30_000);
const f = await createSessionFixture();
/** What the fake Agency does with web_search: run it (`none`), or park it on the owner until `decided` is set, then run it or deny it. */
let gate: "none" | "approve" | "deny" = "none";
let decided = false;
let approvals = 0;
const agency = Bun.serve({
  port: 0,
  async fetch(req) {
    const body = readWire(
      await req.json(),
      z.looseObject({ id: z.number(), method: z.string(), params: z.json() }),
    );
    const ok = <T>(result: T) =>
      Response.json({ jsonrpc: "2.0", id: body.id, result });
    if (body.method === "tools/list")
      return ok({
        tools: [
          {
            name: "web_search",
            description: "Search the web",
            inputSchema: { type: "object" },
            _meta: { "agency.rt/origin": "host" },
          },
        ],
      });
    if (body.method === "tools/call") {
      const params = readWire(
        body.params,
        z.object({
          arguments: z.object({ query: z.string() }),
          requestState: z.string().optional(),
        }),
      );
      const query = params.arguments.query;
      if (gate !== "none" && (!params.requestState || !decided)) {
        const state = params.requestState ?? `agency-approval-${++approvals}`;
        return ok({
          resultType: "input_required",
          requestState: state,
          _meta: { "agency.rt/card": { title: `Web search: ${query}` } },
        });
      }
      if (gate === "deny")
        return ok({
          isError: true,
          content: [{ type: "text", text: "The owner denied this call." }],
        });
      return ok({ content: [{ type: "text", text: `results for ${query}` }] });
    }
    return ok({});
  },
});
afterAll(() => agency.stop(true));
const runtime = {
  mcpUrl: `http://127.0.0.1:${agency.port}/mcp`,
  bearer: "q-runtime-secret",
};
const asked = { mcp: [], web: ["search"], memory: ["owned"] };
/** Q's chat blocks, as the Portal server would open and close them. */
function chatBlocks() {
  const opened: {
    chat: string;
    blockId: string;
    kind: string;
    payload: any;
  }[] = [];
  const closed: { chat: string; blockId: string; outcome: string }[] = [];
  return {
    opened,
    closed,
    blocks: {
      open: (chat: string, blockId: string, kind: string, payload: any) =>
        void opened.push({ chat, blockId, kind, payload }),
      close: (chat: string, blockId: string, outcome: string) =>
        void closed.push({ chat, blockId, outcome }),
    },
  };
}

test("a tool Agency does not gate runs on Q's runtime with no approval and no question of Q's", async () => {
  gate = "none";
  const b = chatBlocks();
  const m = f.manager({ runtime, blocks: b.blocks });
  const c = f.collector();
  m.setSink(c.sink, "chat-n");
  const { view } = await m.start({ ...f.params(), chatId: "chat-n", asked });
  expect(view.canBorrow).toEqual(["web search", "a scratch memory"]);
  const out = await f.within(
    "the fork's answer",
    m.send(view.sessionId, "search bad bunny", undefined, "chat-n"),
  );
  expect(out.answer).toContain("search said: results for bad bunny");
  expect(b.opened).toEqual([]);
  expect(
    c.customs.some((x) => x.name === "q.forkSession" && x.data.approvals),
  ).toBe(false);
  await m.stop(view.sessionId, "user", "chat-n");
});

for (const decision of ["approve", "deny"] as const)
  test(`a gated call opens Agency's approval card in Q's chat; once the user decides (${decision}) the agent's retry ${decision === "approve" ? "runs it" : "gets the denial"} and the card closes`, async () => {
    gate = decision;
    decided = false;
    const b = chatBlocks();
    const m = f.manager({ runtime, blocks: b.blocks });
    const c = f.collector();
    m.setSink(c.sink, "chat-g");
    const { view } = await m.start({ ...f.params(), chatId: "chat-g", asked });
    const sent = m.send(
      view.sessionId,
      "search bad bunny",
      undefined,
      "chat-g",
    );
    await f.waitFor(
      "Agency's approval in Q's chat",
      () => b.opened.length === 1,
    );
    const [block] = b.opened;
    // Agency's own approval, unchanged: its id and its card; Q writes no card of its own.
    expect(block).toEqual({
      chat: "chat-g",
      blockId: block!.blockId,
      kind: "approval",
      payload: {
        approvalId: block!.blockId,
        card: { title: "Web search: bad bunny" },
      },
    });
    expect(block!.blockId).toMatch(/^agency-approval-\d+$/);
    await f.waitFor("the window's pointer", () =>
      c.customs.some(
        (x) =>
          x.name === "q.forkSession" &&
          x.data.approvals?.[0]?.title === "Web search: bad bunny",
      ),
    );
    expect(
      c.customs.findLast((x) => x.name === "q.forkSession" && x.data.approvals)!
        .data.approvals,
    ).toEqual([{ tool: "web_search", title: "Web search: bad bunny" }]);
    // The agent's retries while the user has not decided open nothing more.
    await Bun.sleep(200);
    expect(b.opened.length).toBe(1);
    decided = true;
    const out = await f.within("the fork's answer", sent);
    expect(out.answer).toContain(
      decision === "approve"
        ? "search said: results for bad bunny"
        : "The owner denied this call.",
    );
    await f.waitFor("the card closed", () => b.closed.length === 1);
    expect(b.closed).toEqual([
      {
        chat: "chat-g",
        blockId: block!.blockId,
        outcome: decision === "approve" ? "completed" : "failed",
      },
    ]);
    expect(
      c.customs.findLast((x) => x.name === "q.forkSession")!.data.approvals,
    ).toBeUndefined();
    await m.stop(view.sessionId, "user", "chat-g");
  });

test("a session that stops while Agency's approval is open closes the card as expired", async () => {
  gate = "approve";
  decided = false;
  const b = chatBlocks();
  const m = f.manager({ runtime, blocks: b.blocks });
  const c = f.collector();
  m.setSink(c.sink, "chat-x");
  const { view } = await m.start({ ...f.params(), chatId: "chat-x", asked });
  void m
    .send(view.sessionId, "search j dilla", undefined, "chat-x")
    .catch(() => {});
  await f.waitFor("Agency's approval in Q's chat", () => b.opened.length === 1);
  await m.stop(view.sessionId, "user", "chat-x");
  expect(b.closed).toEqual([
    { chat: "chat-x", blockId: b.opened[0]!.blockId, outcome: "expired" },
  ]);
});

test("a session started without the agent's asks keeps the empty runtime: nothing to borrow", async () => {
  gate = "none";
  const m = f.manager({ runtime });
  const c = f.collector();
  m.setSink(c.sink, "chat-e");
  const { view } = await m.start({ ...f.params(), chatId: "chat-e" });
  expect(view.canBorrow).toBeUndefined();
  const out = await f.within(
    "the fork's answer",
    m.send(view.sessionId, "search x", undefined, "chat-e"),
  );
  expect(out.answer).toContain("no tools");
  await m.stop(view.sessionId, "user", "chat-e");
});
