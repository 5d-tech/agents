// ContextProjector: one pass down to a lower mark when the threshold is crossed, a notice that stays put after it appears,
// and small write/publish receipts that keep their identity when cut to the receipt floor.

import { expect, test } from "bun:test";
import { z } from "zod";
import {
  ContextProjector,
  type ProjectionMessage,
  receiptKeepers,
} from "../src/model-results.ts";
import type { ChatMessage } from "../vendor/axe-kit/model.ts";
import { readWire } from "./wire-fixture.ts";

const MAX = 100000;
type ToolRound = [
  assistant: {
    role: "assistant";
    content: null;
    tool_calls: {
      id: string;
      type: string;
      function: { name: string; arguments: string };
    }[];
  },
  result: ProjectionMessage,
];
const round = (i: number, size: number): ToolRound => [
  {
    role: "assistant",
    content: null,
    tool_calls: [
      {
        id: `c${i}`,
        type: "function",
        function: { name: "execute_code", arguments: "{}" },
      },
    ],
  },
  {
    role: "tool",
    tool_call_id: `c${i}`,
    content: JSON.stringify({
      status: "completed",
      calls: [],
      savedResult: { id: `s${i}`, available: true },
      value: { pad: String(i % 10).repeat(size) },
    }),
  },
];
const isNotice = (m: ChatMessage | undefined) =>
  m?.role === "system" && String(m.content).startsWith("Context compaction");
// Everything but the notice, which sits at index 1 and is itself part of the stable prefix once it appears.
const body = (wire: ChatMessage[]) => wire.filter((m) => !isNotice(m));
const same = (a: ChatMessage[], b: ChatMessage[]) =>
  a.every((m, i) => JSON.stringify(m) === JSON.stringify(b[i]));

function replay(rounds = 60, size = 5000) {
  const projector = new ContextProjector(MAX);
  const messages: ProjectionMessage[] = [
    { role: "user", content: "Never send mail." },
  ];
  const stable: boolean[] = [];
  const sizes: number[] = [];
  let previous: ChatMessage[] = [];
  for (let i = 0; i < rounds; i++) {
    messages.push(...round(i, size));
    const wire = projector.project(messages);
    sizes.push(JSON.stringify(wire).length);
    // Exact prefix: the whole previous request is the start of this one, as a provider's prompt cache needs.
    const now = wire;
    stable.push(previous.length <= now.length && same(previous, now));
    previous = now;
    expect(wire[0]).toEqual(messages[0]);
  }
  return { stable, sizes };
}

test("after a crossing the following rounds only append: the prefix is byte-stable until the next crossing", () => {
  const { stable, sizes } = replay();
  const crossings = stable.filter((s) => !s).length;
  expect(crossings).toBeGreaterThanOrEqual(2); // the threshold really is crossed more than once
  expect(crossings).toBeLessThanOrEqual(12); // one-per-round shortening would rewrite the prefix about 60 times
  let run = 0,
    longest = 0;
  for (const s of stable) {
    run = s ? run + 1 : 0;
    longest = Math.max(longest, run);
  }
  expect(longest).toBeGreaterThanOrEqual(4);
  for (const size of sizes) expect(size).toBeLessThanOrEqual(MAX);
});

test("the notice sits right after the first message and appears exactly once", () => {
  const projector = new ContextProjector(MAX);
  const messages: ProjectionMessage[] = [
    { role: "system", content: "SYSTEM PROMPT" },
    { role: "user", content: "go" },
  ];
  for (let i = 0; i < 30; i++) messages.push(...round(i, 4000));
  const wire = projector.project(messages);
  expect(wire[0]).toEqual(messages[0]);
  expect(isNotice(wire[1])).toBe(true);
  expect(wire.filter(isNotice)).toHaveLength(1);
});

test("crossing the threshold shortens down to the lower mark in one pass, oldest results first", () => {
  const projector = new ContextProjector(MAX);
  const messages: ProjectionMessage[] = [{ role: "user", content: "go" }];
  let crossed: ChatMessage[] | undefined;
  for (let i = 0; i < 40 && !crossed; i++) {
    messages.push(...round(i, 4000));
    const wire = projector.project(messages);
    if (isNotice(wire[1])) crossed = wire;
  }
  expect(crossed).toBeDefined();
  // Well below the 70% line that triggered it, not just under it.
  expect(JSON.stringify(body(crossed!)).length).toBeLessThan(MAX * 0.6);
  const tools = body(crossed!)
    .filter((m) => m.role === "tool")
    .map((m) => JSON.parse(m.content!).modelTruncated === true);
  expect(tools.indexOf(false)).toBeGreaterThan(0); // the oldest are shortened...
  expect(tools.slice(tools.indexOf(false)).every((t) => !t)).toBe(true); // ...and the shortening stops at a boundary
});

test("replaying a whole history gives the same projection as projecting it round by round", () => {
  const messages: ProjectionMessage[] = [
    { role: "user", content: "Never send mail." },
  ];
  const projector = new ContextProjector(MAX);
  let last: ChatMessage[] = [];
  for (let i = 0; i < 70; i++) {
    messages.push(...round(i, 4000));
    last = projector.project(messages);
  }
  expect(new ContextProjector(MAX).project(messages)).toEqual(last);
});

const PUBLISH = {
  status: "completed",
  stdout: "",
  stderr: "",
  truncated: false,
  calls: [],
  value: {
    origLen: 19658,
    allExc: 12,
    r: {
      path: "q-1-contract-audit-revised.md",
      sha256: "6a3dcef2".repeat(8),
      size: 23085,
      mimeType: "text/markdown",
      published: true,
    },
  },
  approvals: [],
  savedResults: [],
  localWrites: [
    {
      op: "files.write",
      path: "q-1-contract-audit-revised.md",
      size: 23085,
      sha256: "6a3dcef2".repeat(8),
      mimeType: "text/markdown",
    },
  ],
  untrusted: true,
  savedResult: {
    id: "01a23031",
    source: "execute_code",
    chars: 614,
    bytes: 614,
    available: true,
    reason: null,
  },
};
const DENIED = {
  status: "completed",
  calls: [{ name: "send_mail", outcome: "denied" }],
  approvals: [{ name: "send_mail", outcome: "denied" }],
  savedResult: { id: "d-1", available: true },
};

test("a small publish receipt keeps localWrites, published and the file record when older results are cut to their floor", () => {
  const messages: ProjectionMessage[] = [
    { role: "user", content: "publish it" },
  ];
  for (const [i, receipt] of [PUBLISH, DENIED].entries()) {
    const text = JSON.stringify(receipt);
    expect(text.length).toBeLessThan(1500); // small: only its identity can be cut, never its body
    messages.push(
      {
        role: "assistant",
        content: null,
        tool_calls: [
          {
            id: `r${i}`,
            type: "function",
            function: { name: "execute_code", arguments: "{}" },
          },
        ],
      },
      { role: "tool", tool_call_id: `r${i}`, content: text },
    );
  }
  for (let i = 0; i < 60; i++) messages.push(...round(i, 4000));
  const wire = new ContextProjector(MAX).project(messages);
  const publish = JSON.parse(
    wire.find(
      (m) =>
        readWire(m, z.looseObject({ tool_call_id: z.string().optional() }))
          .tool_call_id === "r0",
    )!.content!,
  );
  expect(publish).toMatchObject({
    modelTruncated: true,
    savedResult: { id: "01a23031" },
  });
  expect(publish.preview).toBe(""); // it did reach the floor...
  expect(publish.kept).toMatchObject({
    published: true,
    localWrites: [
      {
        op: "files.write",
        path: "q-1-contract-audit-revised.md",
        size: 23085,
        sha256: "6a3dcef2".repeat(8),
      },
    ],
  }); // ...and still says what was written
  expect(JSON.stringify(publish.kept).length).toBeLessThanOrEqual(600);
  const denied = JSON.parse(
    wire.find(
      (m) =>
        readWire(m, z.looseObject({ tool_call_id: z.string().optional() }))
          .tool_call_id === "r1",
    )!.content!,
  );
  expect(denied).toMatchObject({
    approvals: [{ name: "send_mail", outcome: "denied" }],
    savedResult: { id: "d-1" },
  });
});

test("receiptKeepers is bounded, marks cut values and ignores results with nothing to keep", () => {
  expect(
    receiptKeepers(JSON.stringify({ status: "completed", value: "x" })),
  ).toBeUndefined();
  expect(receiptKeepers("not json")).toBeUndefined();
  const many = receiptKeepers(
    JSON.stringify({
      localWrites: Array.from({ length: 30 }, (_, i) => ({
        op: "files.write",
        path: `f${i}-${"p".repeat(120)}.md`,
        size: i,
        sha256: "a".repeat(64),
      })),
    }),
  )!;
  expect(JSON.stringify(many).length).toBeLessThanOrEqual(600);
  expect(JSON.stringify(many)).toContain('"total":30');
  const long = receiptKeepers(
    JSON.stringify({
      localWrites: [{ op: "files.write", path: "p".repeat(500), size: 1 }],
    }),
  )!;
  expect(JSON.stringify(long)).toContain('"truncated":true');
});

test("when what cannot be shortened (call arguments) already exceeds the threshold, passes are spaced out rather than repeated every round", () => {
  const projector = new ContextProjector(MAX);
  const messages: ProjectionMessage[] = [
    { role: "user", content: "Never send mail." },
  ];
  let previous: ChatMessage[] = [];
  const stable: boolean[] = [];
  for (let i = 0; i < 34; i++) {
    const [call, result] = round(i, 1500);
    // Code written into the call (a generated document) stays in the prompt whole: it is an argument, not a result.
    call.tool_calls[0]!.function.arguments = JSON.stringify({
      code: "x".repeat(2100),
    });
    messages.push(call, result);
    const wire = projector.project(messages);
    expect(JSON.stringify(wire).length).toBeLessThanOrEqual(MAX);
    if (i >= 18)
      stable.push(previous.length <= wire.length && same(previous, wire));
    previous = wire;
  }
  // Past the point where the floor alone is above 70%, every round used to rewrite the batch just read.
  expect(stable.filter(Boolean).length).toBeGreaterThanOrEqual(
    stable.length / 2,
  );
});

test("the re-armed trigger is capped at 90% of the budget: a pass still runs before the budget is reached", () => {
  const projector = new ContextProjector(MAX);
  const messages: ProjectionMessage[] = [
    { role: "user", content: "Never send mail." },
  ];
  for (let i = 0; i < 34; i++) {
    const [call, result] = round(i, 1500);
    call.tool_calls[0]!.function.arguments = JSON.stringify({
      code: "x".repeat(2100),
    });
    messages.push(call, result);
    const wire = projector.project(messages);
    // Without the cap the trigger rises past the budget and nothing is shortened until the emergency cut.
    expect(JSON.stringify(wire).length).toBeLessThanOrEqual(MAX * 0.92);
    expect(JSON.stringify(wire)).not.toContain("Emergency reduction");
  }
});

test("a new result entering the band stays whole while an older, already-read result is shortened", () => {
  // Argument-heavy chat: 15k of call arguments keep the total near the line, so what is cut matters.
  const call = (id: string, code: string): ProjectionMessage => ({
    role: "assistant",
    content: null,
    tool_calls: [
      {
        id,
        type: "function",
        function: { name: "execute_code", arguments: JSON.stringify({ code }) },
      },
    ],
  });
  const result = (id: string, size: number): ProjectionMessage => ({
    role: "tool",
    tool_call_id: id,
    content: JSON.stringify({
      status: "completed",
      savedResult: { id, available: true },
      value: "v".repeat(size),
    }),
  });
  const projector = new ContextProjector(30000);
  const messages: ProjectionMessage[] = [
    { role: "system", content: "s".repeat(500) },
    { role: "user", content: "u".repeat(200) },
    call("r", "c".repeat(15000)),
    result("r", 5000),
  ];
  const tool = (wire: ChatMessage[], id: string) =>
    String(
      wire.find(
        (m) =>
          readWire(m, z.looseObject({ tool_call_id: z.string().optional() }))
            .tool_call_id === id,
      )!.content,
    );
  projector.project(messages);
  messages.push(call("a", "a"), result("a", 2300));
  let wire = projector.project(messages);
  expect(tool(wire, "a")).toBe(
    readWire(messages.at(-1), z.looseObject({ content: z.string() })).content,
  ); // the new result is whole
  expect(JSON.parse(tool(wire, "r")).modelTruncated).toBe(true); // the older one gave way
  messages.push(call("b", "b"), result("b", 2800));
  wire = projector.project(messages);
  expect(tool(wire, "b")).toBe(
    readWire(messages.at(-1), z.looseObject({ content: z.string() })).content,
  );
  expect(JSON.parse(tool(wire, "a")).modelTruncated).toBe(true);
  expect(JSON.stringify(wire).length).toBeLessThanOrEqual(30000);
});

test("only a write result can have a publish flag, and only from the receipt paths", () => {
  // Article or CMS metadata in a read result is data, not a receipt.
  expect(
    receiptKeepers(
      JSON.stringify({
        status: "completed",
        value: { post: { published: "2024-03-01" } },
      }),
    ),
  ).toBeUndefined();
  expect(
    receiptKeepers(
      JSON.stringify({
        status: "completed",
        value: { doc: { published: false } },
      }),
    ),
  ).toBeUndefined();
  expect(
    receiptKeepers(
      JSON.stringify({
        status: "completed",
        calls: [{ name: "cms_read", outcome: "completed" }],
        value: { r: { published: true } },
      }),
    ),
  ).toBeUndefined();
  // With a write present, the receipt paths count, and a nested data field still does not.
  const write = { localWrites: [{ op: "files.write", path: "a.md", size: 1 }] };
  expect(
    receiptKeepers(
      JSON.stringify({ ...write, value: { r: { published: true } } }),
    ),
  ).toMatchObject({ published: true });
  expect(
    receiptKeepers(JSON.stringify({ ...write, result: { published: "yes" } })),
  ).toMatchObject({ published: "yes" });
  expect(
    receiptKeepers(
      JSON.stringify({
        ...write,
        value: { post: { published: "2024-03-01" } },
      }),
    ),
  ).not.toHaveProperty("published");
  expect(
    receiptKeepers(
      JSON.stringify({
        calls: [{ name: "drive_upload", outcome: "completed" }],
        published: true,
      }),
    ),
  ).toMatchObject({ published: true });
});

// Pilot 14: a 27k system prompt and about 11k of fresh result per round at the 120k cap. After the first pass the floor (system prompt,
// arguments, the unread batch) is above the lower mark, so the pass cannot do more; the next one must wait for the cap, not for 70%.
function pilot14Conversation(rounds: number) {
  const projector = new ContextProjector(120000);
  const messages: ProjectionMessage[] = [
    { role: "system", content: "s".repeat(27000) },
    { role: "user", content: "Audit every page." },
  ];
  const wires: ChatMessage[][] = [];
  for (let i = 0; i < rounds; i++) {
    const [call, result] = round(i, 11000);
    call.tool_calls[0]!.function.arguments = JSON.stringify({
      code: "x".repeat(600),
    });
    messages.push(call, result);
    wires.push(projector.project(messages));
  }
  return { wires, messages };
}

test("passes are spaced by what a pass can recover: a floor above the lower mark waits for the cap, and fresh results stay whole", () => {
  const { wires, messages } = pilot14Conversation(36);
  const breaks: number[] = [];
  wires.forEach((wire, i) => {
    if (
      i &&
      !(wires[i - 1]!.length <= wire.length && same(wires[i - 1]!, wire))
    )
      breaks.push(i);
    expect(JSON.stringify(wire).length).toBeLessThanOrEqual(120000);
    // The result the model just asked for is never the one cut.
    const fresh = wire.at(-1)!;
    expect(fresh.content).toBe(
      readWire(messages[2 * i + 3], z.looseObject({ content: z.string() }))
        .content,
    );
  });
  expect(breaks.length).toBeGreaterThanOrEqual(4);
  // A trigger at 70% fired every 2-3 rounds here; deferred to the cap it is every 4-5 (the floor rises as arguments accumulate).
  for (let k = 1; k < breaks.length; k++)
    expect(breaks[k]! - breaks[k - 1]!).toBeGreaterThanOrEqual(3);
  expect(
    (breaks.at(-1)! - breaks[0]!) / (breaks.length - 1),
  ).toBeGreaterThanOrEqual(4);
});

test("a pass that shortens nothing does not re-arm the trigger", () => {
  // One unread batch larger than the budget's 70% line and nothing older to shorten: the fresh-result bound must still
  // apply at 70%, not at the cap (large unread batches keep bounded previews rather than blank ones).
  const calls = Array.from({ length: 8 }, (_, i) => ({
    id: `b${i}`,
    type: "function" as const,
    function: { name: "execute_code", arguments: "{}" },
  }));
  const messages: ProjectionMessage[] = [
    { role: "user", content: "go" },
    { role: "assistant", content: null, tool_calls: calls },
    ...calls.map((c) => ({
      role: "tool" as const,
      tool_call_id: c.id,
      content: JSON.stringify({
        status: "completed",
        value: "important evidence ".repeat(1500),
      }),
    })),
  ];
  const wire = new ContextProjector(45000).project(messages);
  expect(JSON.stringify(wire).length).toBeLessThan(45000);
  expect(
    wire
      .filter((m) => m.role === "tool")
      .every(
        (m) =>
          JSON.parse(m.content!).modelTruncated === true ||
          m.content!.length < 2500,
      ),
  ).toBe(true);
});
