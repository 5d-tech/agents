// The web search gate (place/search-gate.ts): granted, it searches and asks
// nothing; requestable, the globe asks once, one call asks the owner, and
// every other search waits on it; refused, it isn't asked again in the run.

import { beforeEach, expect, test } from "bun:test";
import type { RuntimeToolOutcome } from "@5d-tech/agent-core";
import type { JsonObject } from "@portal-protocol/core/v1";
import { webSearch } from "../place/live.ts";
import {
  forgetDecisions,
  type GateRuntime,
  type GateTurn,
  openWeb,
} from "../place/search-gate.ts";

const WAIT = { pollMs: 5, waitMs: 400 };
const ARGS = { query: "Lyon history", max_results: 8 };
const RESULT =
  '1. "Lyon" — https://example.org/lyon (2026-11-01)\n   "A city."';

/** A turn that records what the gate did. */
function turnOf() {
  const said: string[] = [];
  const events: string[] = [];
  const turn: GateTurn = {
    signal: new AbortController().signal,
    say: (line) => said.push(line),
    toolCall: (tool) => {
      events.push(`call ${tool}`);
      return {
        inProgress: () => events.push("inProgress"),
        complete: () => events.push("complete"),
        fail: () => events.push("fail"),
        block: (id: string, kind: string) => events.push(`block ${kind} ${id}`),
      };
    },
    unblock: (id, outcome) => {
      events.push(`unblock ${id} ${outcome}`);
    },
    waitForRecheck: async (_id, ms) => {
      await Bun.sleep(ms);
      return false;
    },
  };
  return { turn, said, events };
}

/** A runtime whose web search is listed as `listed`, and whose owner
 * decides (`decide`) after `waits` retries. */
function runtimeOf(
  listed: () => "granted" | "requestable" | undefined,
  decide: "approve" | "deny" | "never",
  waits = 2,
  grantOnApprove = true,
) {
  const calls: JsonObject[] = [];
  let retries = 0;
  let approved = false;
  const outcome = (o: Partial<RuntimeToolOutcome>): RuntimeToolOutcome => ({
    text: "",
    isError: false,
    awaitingApproval: false,
    ...o,
  });
  const tools = {
    callTool: async (_name: string, args: JsonObject) => {
      calls.push(args);
      if (approved || listed() === "granted") return outcome({ text: RESULT });
      if (calls.length > 1) retries++;
      if (decide === "never" || retries < waits)
        return outcome({ awaitingApproval: true, requestState: "rs-1" });
      if (decide === "deny") return outcome({ isError: true, text: "denied" });
      approved = grantOnApprove;
      return outcome({ text: RESULT });
    },
  };
  const rt: GateRuntime = {
    listing: async () => (approved ? "granted" : listed()),
    tools,
  };
  return { rt, calls };
}

beforeEach(() => forgetDecisions());

test("granted: no ask, no block", async () => {
  const { turn, said, events } = turnOf();
  const { rt, calls } = runtimeOf(() => "granted", "approve");
  const web = await openWeb("run", turn, rt, ARGS, "Mind?", undefined, WAIT);
  expect(web).toEqual({ state: "granted", asked: false });
  expect(said).toEqual([]);
  expect(calls).toEqual([]);
  expect(events).toEqual([]);
});

test("not listed: nothing", async () => {
  const { turn } = turnOf();
  const { rt } = runtimeOf(() => undefined, "approve");
  expect(
    (await openWeb("run", turn, rt, ARGS, "Mind?", undefined, WAIT)).state,
  ).toBe("none");
});

test("requestable: one line, one asking call blocked on approval, shared by every search", async () => {
  const { turn, said, events } = turnOf();
  const { rt, calls } = runtimeOf(() => "requestable", "approve");
  const [a, b, c] = await Promise.all([
    openWeb("run", turn, rt, ARGS, "Mind?", undefined, WAIT),
    openWeb("run", turn, rt, { query: "other" }, "Mind?", undefined, WAIT),
    openWeb("run", turn, rt, { query: "third" }, "Mind?", undefined, WAIT),
  ]);
  expect(said).toEqual(["Mind?"]);
  // the first call asked; the retries echo it until approved
  expect(calls.every((x) => x === ARGS || x.query === ARGS.query)).toBe(true);
  expect(events[0]).toBe("call web_search");
  expect(events[1]).toBe("block approval rs-1");
  expect(events.at(-1)).toBe("unblock rs-1 completed");
  for (const w of [a, b, c]) {
    expect(w.state).toBe("granted");
    expect(w.asked).toBe(true);
    expect(w.first?.text).toBe(RESULT);
  }
});

test("denied: no web, and the next pick doesn't ask again", async () => {
  const { turn, said, events } = turnOf();
  const { rt, calls } = runtimeOf(() => "requestable", "deny");
  const web = await openWeb("run", turn, rt, ARGS, "Mind?", undefined, WAIT);
  expect(web).toMatchObject({ state: "refused", asked: true });
  expect(web.answeredAt).toBeGreaterThan(0);
  expect(events.at(-1)).toBe("unblock rs-1 failed");
  const n = calls.length;
  const again = await openWeb("run", turn, rt, ARGS, "Mind?", undefined, WAIT);
  expect(again).toEqual({ state: "refused", asked: false });
  expect(calls.length).toBe(n);
  expect(said).toEqual(["Mind?"]);
});

test("no answer in time: the block expires, no web", async () => {
  const { turn, events } = turnOf();
  const { rt } = runtimeOf(() => "requestable", "never");
  const web = await openWeb("run", turn, rt, ARGS, "Mind?", undefined, {
    pollMs: 5,
    waitMs: 40,
  });
  expect(web.state).toBe("refused");
  expect(events.at(-1)).toBe("unblock rs-1 expired");
});

test("only that call approved: its results are used, no other search runs", async () => {
  const { turn } = turnOf();
  const { rt } = runtimeOf(() => "requestable", "approve", 1, false);
  const web = openWeb("run", turn, rt, ARGS, "Mind?", undefined, WAIT);
  expect((await web).state).toBe("once");
  // webSearch with that decision: the asked query from its result, the
  // other with nothing (and no call: this access has no real runtime)
  const found = await webSearch("finds", [ARGS, { query: "other" }], {
    access: { mcpUrl: "http://127.0.0.1:9/mcp", bearer: "t" },
    fetcher: () => {
      throw new Error("no call should be made");
    },
    web,
  });
  expect(found?.[0]?.[0]?.url).toBe("https://example.org/lyon");
  expect(found?.[1]).toEqual([]);
});

test("one call approved: the next pick goes without the web, and doesn't ask again", async () => {
  const { turn, said } = turnOf();
  const { rt, calls } = runtimeOf(() => "requestable", "approve", 1, false);
  expect(
    (await openWeb("run", turn, rt, ARGS, "Mind?", undefined, WAIT)).state,
  ).toBe("once");
  const before = calls.length;
  const again = await openWeb("run", turn, rt, ARGS, "Mind?", undefined, WAIT);
  expect(again).toEqual({ state: "refused", asked: false });
  expect(said).toEqual(["Mind?"]);
  expect(calls.length).toBe(before);
});
