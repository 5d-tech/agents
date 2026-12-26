// Model projection limits: pure real serialization, no fakes. Accept bounded previews; reject oversized constraints/receipts.

import { expect, test } from "bun:test";
import { z } from "zod";
import { limits } from "../src/config.ts";
import {
  boundedResult,
  ContextProjector,
  modelMessages,
  RECEIPT_KEYS,
} from "../src/model-results.ts";
import type { ChatMessage } from "../vendor/axe-kit/model.ts";
import { readWire } from "./wire-fixture.ts";

test("large escaped results remain valid JSON with intact failure and approval receipts", () => {
  const receipts = {
    status: "timeout",
    calls: [{ name: "write", status: "unknown" }],
    approvals: [{ name: "write", outcome: "denied" }],
    error: "timeout",
    savedResult: { id: "execution-ref", available: true },
    savedResults: [{ id: "runtime-ref", available: true }],
  };
  const result = boundedResult(
    JSON.stringify({ ...receipts, stdout: '\n"\\'.repeat(20000) }),
  );
  expect(JSON.stringify(result).length).toBeLessThanOrEqual(
    limits.modelResultChars,
  );
  expect(JSON.parse(result)).toMatchObject({
    ...receipts,
    modelTruncated: true,
  });
  expect(JSON.parse(result).warning).toContain("Do not repeat writes");
});

test("explicit compaction preserves constraints and tool pairings", () => {
  const messages: ChatMessage[] = [
    { role: "user", content: "Never send email." },
  ];
  for (let i = 0; i < 16; i++)
    messages.push(
      {
        role: "assistant",
        content: null,
        tool_calls: [
          {
            id: String(i),
            type: "function",
            function: { name: "execute_code", arguments: "{}" },
          },
        ],
      },
      {
        role: "tool",
        tool_call_id: String(i),
        content: JSON.stringify({
          status: "completed",
          stdout: "x".repeat(60000),
          calls: [],
          approvals: [],
        }),
      },
    );
  const original = JSON.stringify(messages);
  const wire = modelMessages(messages);
  expect(wire[1]!.content).toContain("Context compaction");
  const projected = [wire[0]!, ...wire.slice(2)];
  expect(JSON.stringify(wire).length).toBeLessThanOrEqual(limits.contextChars);
  expect(projected[0]).toEqual(messages[0]);
  for (let i = 1; i < projected.length; i += 2) {
    expect(projected[i]).toEqual(messages[i]);
    expect(projected[i + 1]).toMatchObject({
      role: "tool",
      tool_call_id: String((i - 1) / 2),
    });
    expect(JSON.parse(projected[i + 1].content!)).toMatchObject({
      status: "completed",
      modelTruncated: true,
    });
  }
  expect(JSON.stringify(messages)).toBe(original);
});

test("small results remain exact and oversized constraints or receipts fail explicitly", () => {
  expect(boundedResult('{"status":"completed"}')).toBe(
    '{"status":"completed"}',
  );
  expect(() =>
    modelMessages([{ role: "user", content: "x".repeat(limits.contextChars) }]),
  ).toThrow("Conversation constraints");
  expect(() =>
    boundedResult(JSON.stringify({ calls: ["x".repeat(20000)] })),
  ).toThrow("Tool receipts exceed");
});

// Nine-call receipts exceed an equal per-result slice even while the overall budget has room.
test("receipt-heavy results borrow preview space without dropping outcomes or references", () => {
  const receipts = {
    status: "completed",
    calls: Array.from({ length: 9 }, (_, i) => ({
      name: `connector_read_${i}`,
      status: "completed",
    })),
    savedResults: Array.from({ length: 9 }, (_, i) => ({
      id: `saved-${i}-` + "a".repeat(70),
      source: "connector_read",
      available: true,
      chars: 50000,
    })),
  };
  const large = JSON.stringify({ ...receipts, value: "x".repeat(40000) });
  const messages: ChatMessage[] = [
    { role: "user", content: "Never write." },
    ...Array.from({ length: 60 }, (_, i) => ({
      role: "tool" as const,
      tool_call_id: String(i),
      content: i === 0 ? large : '{"status":"completed"}',
    })),
  ];
  const projected = modelMessages(messages);
  expect(projected[0]).toEqual(messages[0]);
  expect(JSON.parse(projected[1]!.content!)).toMatchObject(receipts);
  expect(JSON.stringify(projected).length).toBeLessThanOrEqual(
    limits.contextChars,
  );
});

// New regression: old equal-allocation projection changes prior results on every appended large result.
test("previews stay stable until explicit compaction and replay identically after reload", () => {
  const projector = new ContextProjector();
  const messages: ChatMessage[] = [
    { role: "user", content: "Never send mail." },
  ];
  let previous: ChatMessage[] = [];
  let boundaries = 0;
  for (let i = 0; i < 80; i++) {
    messages.push({
      role: "tool",
      tool_call_id: String(i),
      content: JSON.stringify({
        status: "unknown",
        calls: [{ name: "write", status: "unknown" }],
        savedResult: { id: `saved-${i}` },
        value: "x".repeat(30000),
      }),
    });
    const wire = projector.project(messages);
    expect(JSON.stringify(wire).length).toBeLessThanOrEqual(
      limits.contextChars,
    );
    expect(
      new ContextProjector().project(JSON.parse(JSON.stringify(messages))),
    ).toEqual(wire);
    const oldTools = previous.filter((m) => m.role === "tool");
    const newTools = wire.filter((m) => m.role === "tool");
    const changed = oldTools.some(
      (m, index) => JSON.stringify(m) !== JSON.stringify(newTools[index]),
    );
    if (changed) {
      boundaries++;
      expect(wire[1]!.content).toContain("Context compaction");
    }
    if (i < 5) expect(newTools.slice(0, oldTools.length)).toEqual(oldTools);
    for (const message of newTools)
      expect(JSON.parse(message.content!)).toMatchObject({
        status: "unknown",
        calls: [{ name: "write", status: "unknown" }],
        savedResult: { id: `saved-${message.tool_call_id}` },
      });
    expect(wire.some((m) => m.content === "Never send mail.")).toBe(true);
    previous = wire;
  }
  expect(boundaries).toBeGreaterThan(0);
  expect(JSON.stringify(messages)).not.toContain("Context compaction");
});

test("historical result markers never reach the model and user text is never compacted", () => {
  const messages = [
    { role: "user" as const, content: "Never send mail." },
    {
      role: "user" as const,
      result: true,
      content: JSON.stringify({ value: "x".repeat(40000) }),
    },
  ];
  const wire = new ContextProjector().project(messages);
  expect(wire[0]).toEqual({ role: "user", content: "Never send mail." });
  expect(JSON.stringify(wire)).not.toContain('"result":true');
  expect(wire[1]!.content!.length).toBeLessThan(12000);
  const invalid = [
    { role: "user" as const, content: "CONSTRAINT".repeat(20000) },
  ];
  expect(() => new ContextProjector().project(invalid)).toThrow(
    "Conversation constraints",
  );
});

// Completed-turn compaction regression: actual serialization, retained bodies external to this projection.
test("completed results omit large bodies while retaining every safety receipt", async () => {
  const { completedResult } = await import("../src/model-results.ts");
  const receipts = {
    status: "timeout",
    calls: [{ name: "write", status: "unknown" }],
    approvals: [{ outcome: "denied" }],
    error: "uncertain",
    warning: "Original provider caveat",
    stderr: "reconcile",
    truncated: true,
    savedResult: { id: "original", available: true },
    savedResults: [{ id: "source", available: true }],
  };
  const raw = JSON.stringify({
    ...receipts,
    stdout: "DETAIL".repeat(3000),
    value: { omitted: "important" },
  });
  const compact = completedResult(raw);
  expect(compact.length).toBeLessThan(2000);
  expect(JSON.parse(compact)).toMatchObject(receipts);
  expect(compact).not.toContain("important");
  expect(compact).toContain("never replay writes");
  expect(
    completedResult(
      JSON.stringify({
        ...receipts,
        savedResult: { id: "lost", available: false },
        value: "x".repeat(3000),
      }),
    ),
  ).toContain("x".repeat(3000));
  expect(completedResult('{"value":"small briefing"}')).toBe(
    '{"value":"small briefing"}',
  );
  expect(completedResult("invalid JSON")).toBe("invalid JSON");
  expect(
    completedResult(
      JSON.stringify({
        ...receipts,
        text: "unknown disposition",
        value: "x".repeat(3000),
      }),
    ),
  ).toContain("unknown disposition");
});

// Regression: pressure from retained arguments erased even a tiny fresh file receipt.
test("new retrieval and file receipts remain readable under context pressure", () => {
  const latest = JSON.stringify({
    status: "completed",
    value: {
      path: "audit.md",
      sha256: "abc",
      detail: "seal 8-AX-737",
      excerpt: "evidence ".repeat(100),
    },
  });
  const messages: ChatMessage[] = [
    {
      role: "user",
      content: "Never retry the denied send. " + "x".repeat(7300),
    },
    {
      role: "assistant",
      content: null,
      tool_calls: [
        {
          id: "read",
          type: "function",
          function: { name: "execute_code", arguments: "{}" },
        },
      ],
    },
    { role: "tool", tool_call_id: "read", content: latest },
  ];
  const projector = new ContextProjector(10000);
  expect(projector.project(messages).at(-1)!.content).toBe(latest);
  expect(
    new ContextProjector(10000)
      .project(JSON.parse(JSON.stringify(messages)))
      .at(-1)!.content,
  ).toBe(latest);
  expect(() => new ContextProjector(7500).project(messages)).toThrow(
    "Conversation constraints",
  );
});

test("large unread batches retain useful incomplete previews instead of blank results", () => {
  const calls = Array.from({ length: 8 }, (_, i) => ({
    id: `batch-${i}`,
    type: "function" as const,
    function: { name: "execute_code", arguments: "{}" },
  }));
  const messages: ChatMessage[] = [
    { role: "user", content: "Preserve denied actions." },
    { role: "assistant", content: null, tool_calls: calls },
    ...calls.map((call) => ({
      role: "tool" as const,
      tool_call_id: call.id,
      content: JSON.stringify({
        status: "completed",
        savedResult: { id: call.id, available: true },
        value: "important evidence ".repeat(1500),
      }),
    })),
  ];
  const projected = new ContextProjector(45000).project(messages);
  const outputs = projected
    .filter((m) => m.role === "tool")
    .map((m) => JSON.parse(m.content!));
  expect(outputs).toHaveLength(8);
  for (const output of outputs) {
    expect(output.savedResult.available).toBe(true);
    expect(output.preview ?? output.value).toContain("important evidence");
    if (output.preview) expect(output.modelTruncated).toBe(true);
  }
  expect(JSON.stringify(projected).length).toBeLessThan(45000);
});

// ---- Fix-verification additions (post build 04): fresh-result projection ----
/** A fresh unread batch: one assistant turn with `count` tool calls and their results. */
function freshBatch(prefix: ChatMessage[], bodies: string[]): ChatMessage[] {
  const calls = bodies.map((_, i) => ({
    id: `fresh-${i}`,
    type: "function" as const,
    function: { name: "execute_code", arguments: "{}" },
  }));
  return [
    ...prefix,
    { role: "assistant", content: null, tool_calls: calls },
    ...bodies.map((content, i) => ({
      role: "tool" as const,
      tool_call_id: `fresh-${i}`,
      content,
    })),
  ];
}
/** Old arguments make the transcript expensive so pressure trimming is active. */
const pressure = (): ChatMessage[] => {
  const out: ChatMessage[] = [
    { role: "user", content: "Never retry the denied send." },
  ];
  for (let i = 0; i < 6; i++)
    out.push(
      {
        role: "assistant",
        content: null,
        tool_calls: [
          {
            id: `old-${i}`,
            type: "function",
            function: {
              name: "execute_code",
              arguments: JSON.stringify({ code: "y".repeat(1500) }),
            },
          },
        ],
      },
      {
        role: "tool",
        tool_call_id: `old-${i}`,
        content: JSON.stringify({
          status: "completed",
          savedResult: { id: `old-${i}`, available: true },
          value: "z".repeat(9000),
        }),
      },
    );
  return out;
};

// Guard-then-fix: several small fresh receipts reach the next request byte-identical while old results are trimmed.
test("every small fresh receipt in an unread batch arrives intact while older results are trimmed", () => {
  const bodies = [
    JSON.stringify({
      status: "completed",
      value: { path: "report.md", sha256: "abc123", bytes: 900 },
    }),
    JSON.stringify({
      status: "completed",
      calls: [{ name: "drive_upload", status: "completed" }],
      value: { fileId: "F-77", downloadUrl: "https://files.example/F-77" },
    }),
  ];
  const messages = freshBatch(pressure(), bodies);
  const wire = new ContextProjector(30000).project(messages);
  const tools = wire.filter((m) => m.role === "tool");
  expect(tools.slice(-2).map((m) => m.content)).toEqual(bodies);
  expect(
    tools
      .slice(0, 6)
      .some((m) => JSON.parse(m.content!).modelTruncated === true),
  ).toBe(true);
  expect(wire[1]!.content).toContain("Context compaction");
});

// Regression: fresh large batches must not be cut to preview:"" - shortened previews keep at least 512 raw characters.
test("shortened fresh previews keep at least 512 raw characters and declare themselves incomplete", () => {
  const bodies = Array.from({ length: 8 }, (_, i) =>
    JSON.stringify({
      status: "completed",
      savedResult: { id: `s-${i}`, available: true },
      value: `${i}-` + "detail ".repeat(9000),
    }),
  );
  const wire = new ContextProjector(60000).project(
    freshBatch([{ role: "user", content: "Keep evidence." }], bodies),
  );
  const tools = wire
    .filter((m) => m.role === "tool")
    .map((m) => JSON.parse(m.content!));
  expect(tools).toHaveLength(8);
  let shortened = 0;
  for (const [i, t] of tools.entries()) {
    expect(t.savedResult).toEqual({ id: `s-${i}`, available: true });
    if (t.modelTruncated) {
      shortened++;
      expect(t.preview.length).toBeGreaterThanOrEqual(512);
      expect(t.originalChars).toBe(bodies[i]!.length);
      expect(t.warning).toContain("incomplete");
    }
  }
  expect(shortened).toBeGreaterThan(0);
});

// Regression: an arbitrary prefix lost the facts that matter. Late-in-body errors, file identity and download info must survive.
test("shortened previews keep status, error, file identity and download info that sit after the bulk body", () => {
  const essentials = {
    status: "failed",
    error: "upload rejected: quota",
    file: { path: "out/audit.md", sha256: "deadbeef", name: "audit.md" },
    download: { url: "https://files.example/audit.md", expires: "2026-12-01" },
    savedResult: { id: "up-1", available: true },
  };
  const bodies = Array.from({ length: 8 }, (_, i) =>
    JSON.stringify({
      stdout: "filler ".repeat(9000),
      ...(i === 3
        ? essentials
        : {
            status: "completed",
            savedResult: { id: `o-${i}`, available: true },
          }),
    }),
  );
  const wire = new ContextProjector(60000).project(
    freshBatch([{ role: "user", content: "Keep evidence." }], bodies),
  );
  const t = JSON.parse(wire.filter((m) => m.role === "tool")[3]!.content!);
  expect(t.modelTruncated).toBe(true);
  expect(t).toMatchObject({
    status: "failed",
    error: "upload rejected: quota",
    savedResult: { id: "up-1", available: true },
  });
  const text = JSON.stringify(t);
  for (const needle of [
    "out/audit.md",
    "deadbeef",
    "https://files.example/audit.md",
  ])
    expect(text).toContain(needle);
});

// Boundary: protection ends when the assistant answers. The same results then shrink under pressure.
test("a fresh batch is protected only until an assistant response exists, then older previews become trimmable", () => {
  const body = JSON.stringify({
    status: "completed",
    savedResult: { id: "r", available: true },
    value: "q".repeat(3000),
  });
  const projector = new ContextProjector(30000);
  const first = freshBatch(pressure(), [body]);
  const firstWire = projector.project(first);
  expect(firstWire.filter((m) => m.role === "tool").at(-1)!.content).toBe(body);
  // Assistant answers, then a new batch arrives: the earlier fresh result may now be shortened.
  const next: ChatMessage[] = [
    ...first,
    { role: "assistant", content: "read it" },
  ];
  next.push(
    ...freshBatch([], [body])
      .slice(0)
      .map((m, i) =>
        i === 0
          ? {
              ...m,
              tool_calls: [
                {
                  id: "later-0",
                  type: "function" as const,
                  function: { name: "execute_code", arguments: "{}" },
                },
              ],
            }
          : { ...m, tool_call_id: "later-0" },
      ),
  );
  const small = JSON.stringify({
    status: "completed",
    value: { path: "latest.md", sha256: "f00d" },
  });
  for (let i = 0; i < 3; i++)
    next.push(
      {
        role: "assistant",
        content: null,
        tool_calls: [
          {
            id: `more-${i}`,
            type: "function",
            function: {
              name: "execute_code",
              arguments: JSON.stringify({ code: "w".repeat(1500) }),
            },
          },
        ],
      },
      {
        role: "tool",
        tool_call_id: `more-${i}`,
        content: i === 2 ? small : body,
      },
    );
  const wire = projector.project(next);
  const byId = new Map(
    wire
      .filter((m) => m.role === "tool")
      .map((m) => [m.tool_call_id, m.content!]),
  );
  expect(byId.get("fresh-0")).not.toBe(body);
  expect(JSON.parse(byId.get("fresh-0")!)).toMatchObject({
    modelTruncated: true,
    savedResult: { id: "r", available: true },
  });
  expect(byId.get("more-2")).toBe(small);
  expect(JSON.stringify(wire).length).toBeLessThanOrEqual(30000);
});

// Review finding 5: file identity is useful but not a safety receipt; it must never raise the mandatory floor.
test("file identity never raises the receipt floor: it is added only while it fits", () => {
  const identity = {
    file: { path: "out/a.md", sha256: "ab".repeat(32), size: 5 },
  };
  const plain = JSON.stringify({
    status: "completed",
    savedResult: { id: "r", available: true },
    stdout: "x".repeat(20000),
  });
  const withId = JSON.stringify({ ...JSON.parse(plain), ...identity });
  // Tight budget: the plain receipts fit with no prefix, identity does not. Must not throw, must not exceed.
  const tight = JSON.stringify(boundedResult(plain, 700)).length;
  const out = boundedResult(withId, 700);
  expect(JSON.stringify(out).length).toBeLessThanOrEqual(700);
  expect(JSON.parse(out)).toMatchObject({
    status: "completed",
    savedResult: { id: "r" },
    modelTruncated: true,
  });
  expect(tight).toBeLessThanOrEqual(700);
  // Roomy budget: identity is present.
  expect(
    JSON.stringify(JSON.parse(boundedResult(withId, 4000)).fileIdentity),
  ).toContain("ab".repeat(32));
});

test("40 identity-bearing results shrink to the same receipt floor as identity-free ones", () => {
  const mk = (i: number, id: boolean) =>
    JSON.stringify(
      (() => {
        const payload = {
          status: "completed",
          savedResult: { id: `s-${i}`, available: true },
        };
        if (id)
          Object.assign(payload, {
            file: { path: `out/${i}.md`, sha256: "cd".repeat(32), size: i },
          });
        const payloadWithDetails = Object.assign(payload, {
          stdout: "z".repeat(9000),
        });
        return payloadWithDetails;
      })(),
    );
  for (let i = 0; i < 40; i++) {
    const floor = JSON.stringify(boundedResult(mk(i, false), 700)).length; // receipts only, floor-sized budget
    const withId = boundedResult(mk(i, true), floor);
    expect(JSON.stringify(withId).length).toBeLessThanOrEqual(floor);
    expect(JSON.parse(withId).fileIdentity).toBeUndefined();
    expect(JSON.parse(withId).savedResult).toEqual({
      id: `s-${i}`,
      available: true,
    });
  }
});

test("a result whose receipts alone are about 10.6k chars still previews without throwing", () => {
  const body = JSON.stringify({
    status: "failed",
    error: "e".repeat(10600),
    file: { path: "out/f.md", sha256: "ef".repeat(32), size: 1, name: "f.md" },
    download: { url: "https://files.example/" + "q".repeat(250) },
    stdout: "b".repeat(30000),
  });
  const out = boundedResult(body);
  expect(JSON.stringify(out).length).toBeLessThanOrEqual(
    limits.modelResultChars,
  );
  const parsed = JSON.parse(out);
  expect(parsed.error).toBe("e".repeat(10600));
  expect(parsed.modelTruncated).toBe(true);
});

// Review finding 6: identity is never cut without saying so.
test("an identity value over 300 chars is marked truncated, never silently cut", () => {
  const url = "https://files.example/sig?" + "s".repeat(1200);
  const out = JSON.parse(
    boundedResult(
      JSON.stringify({
        status: "completed",
        download: { url, expires: "2026-12-01" },
        stdout: "b".repeat(30000),
      }),
    ),
  );
  expect(out.fileIdentity.download.url).toEqual({
    truncated: true,
    chars: url.length,
  });
  expect(out.fileIdentity.download.expires).toBe("2026-12-01");
});

test("a 200-file array keeps 8 entries and states the total", () => {
  const files = Array.from({ length: 200 }, (_, i) => ({
    path: `out/${i}.md`,
    sha256: "01".repeat(32),
    size: i,
  }));
  const out = JSON.parse(
    boundedResult(
      JSON.stringify({ status: "completed", files, stdout: "b".repeat(30000) }),
    ),
  );
  expect(out.fileIdentity.files.items).toHaveLength(8);
  expect(out.fileIdentity.files.total).toBe(200);
  expect(out.fileIdentity.files.omittedItems).toBe(192);
});

test("keys removed by the identity budget are listed in omitted", () => {
  const big = (c: string) => ({
    path: c.repeat(250),
    name: c.repeat(250),
    url: c.repeat(250),
  });
  const out = JSON.parse(
    boundedResult(
      JSON.stringify({
        status: "completed",
        file: big("a"),
        artifact: big("b"),
        download: big("c"),
        downloads: big("d"),
        stdout: "b".repeat(30000),
      }),
    ),
  );
  expect(out.fileIdentity.omitted.length).toBeGreaterThan(0);
  for (const k of out.fileIdentity.omitted)
    expect(out.fileIdentity[k]).toBeUndefined();
});

test("RECEIPT_KEYS is exported and includes the singular savedResult", () => {
  expect(RECEIPT_KEYS).toEqual([
    "status",
    "calls",
    "approvals",
    "error",
    "savedResult",
    "savedResults",
  ]);
});

// Review-2 finding A: the floor (throw check and projector receipt-only floor) must exclude identity. Each test fails if identity is put back into it.
test("a budget exactly at the receipt floor does not throw when the result also carries identity", () => {
  const receipts = {
    status: "completed",
    savedResult: { id: "r", available: true },
  };
  const plain = JSON.stringify({ ...receipts, stdout: "x".repeat(20000) });
  const withId = JSON.stringify({
    ...receipts,
    file: { path: "out/a.md", sha256: "ab".repeat(32), size: 5, name: "a.md" },
    stdout: "x".repeat(20000),
  });
  let floor = 0;
  for (let b = 1; ; b++) {
    try {
      boundedResult(plain, b);
      floor = b;
      break;
    } catch {
      /* below floor */
    }
  }
  expect(() => boundedResult(withId, floor)).not.toThrow();
  expect(
    JSON.stringify(boundedResult(withId, floor)).length,
  ).toBeLessThanOrEqual(floor);
});

test("receipt-only projection of 40 identity-bearing results fits wherever identity-free ones fit", () => {
  const build = (id: boolean): ChatMessage[] => {
    const msgs: ChatMessage[] = [{ role: "user", content: "Keep evidence." }];
    for (let i = 0; i < 40; i++) {
      const body = JSON.stringify(
        (() => {
          const payload = {
            status: "completed",
            savedResult: { id: `s-${i}`, available: true },
          };
          if (id)
            Object.assign(payload, {
              file: { path: `out/${i}.md`, sha256: "cd".repeat(32), size: i },
            });
          const payloadWithDetails = Object.assign(payload, {
            stdout: "z".repeat(3000),
          });
          return payloadWithDetails;
        })(),
      );
      msgs.push(
        {
          role: "assistant",
          content: null,
          tool_calls: [
            {
              id: `old-${i}`,
              type: "function",
              function: { name: "execute_code", arguments: "{}" },
            },
          ],
        },
        { role: "tool", tool_call_id: `old-${i}`, content: body },
      );
    }
    msgs.push(
      ...freshBatch(
        [],
        [JSON.stringify({ status: "completed", value: "unread" })],
      ),
    );
    return msgs;
  };
  const fits = (id: boolean, max: number) => {
    try {
      new ContextProjector(max).project(build(id));
      return true;
    } catch {
      return false;
    }
  };
  let lo = 1000,
    hi = 400000;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (fits(false, mid)) hi = mid;
    else lo = mid + 1;
  }
  expect(fits(false, lo)).toBe(true);
  expect(fits(false, lo - 1)).toBe(false);
  expect(fits(true, lo)).toBe(true);
});

// Review-2 nits F: the trimmed identity, including its omitted list, stays in budget; dropped nesting is marked.
test("trimmed identity with its omitted list stays within the identity budget", () => {
  const big = (c: string) => ({
    path: c.repeat(250),
    name: c.repeat(250),
    url: c.repeat(250),
  });
  const out = JSON.parse(
    boundedResult(
      JSON.stringify({
        status: "completed",
        file: big("a"),
        artifact: big("b"),
        download: big("c"),
        downloads: big("d"),
        files: [big("e")],
        stdout: "b".repeat(30000),
      }),
    ),
  );
  expect(out.fileIdentity.omitted).toBeDefined();
  expect(JSON.stringify(out.fileIdentity).length).toBeLessThanOrEqual(1500);
});

test("nesting dropped inside list items is marked, not silently removed", () => {
  const out = JSON.parse(
    boundedResult(
      JSON.stringify({
        status: "completed",
        files: [
          { path: "a.md", sha256: "aa", download: { url: "https://x/y" } },
        ],
        stdout: "b".repeat(30000),
      }),
    ),
  );
  expect(out.fileIdentity.files[0].path).toBe("a.md");
  expect(out.fileIdentity.files[0].download).toEqual({ nestedOmitted: true });
});

// Regression (real-model pilot): a harness system note after the tool batch ended the unread walk-back, so the fresh
// file-write receipt was blanked under pressure and the model reported publication as unconfirmed.
test("a fresh tool batch followed by a harness note or user steer stays intact under pressure", () => {
  const receipt = JSON.stringify({
    status: "completed",
    savedResult: { id: "w", available: true },
    value: {
      path: "out/report.md",
      sha256: "f00d",
      size: 554,
      published: true,
    },
    pad: "q".repeat(3000),
  });
  for (const note of [
    { role: "system" as const, content: "Two tool rounds remain." },
    { role: "user" as const, content: "Actually, publish it as PDF too." },
  ]) {
    const wire = new ContextProjector(30000).project([
      ...freshBatch(pressure(), [receipt]),
      note,
      { role: "system", content: "Tool budget exhausted." },
    ]);
    expect(
      wire.find(
        (m) =>
          readWire(m, z.looseObject({ tool_call_id: z.string().optional() }))
            .tool_call_id === "fresh-0",
      )!.content,
    ).toBe(receipt);
    expect(wire.at(-2)).toMatchObject(note);
    expect(JSON.stringify(wire).length).toBeLessThanOrEqual(30000);
  }
});

// Guard: protection ends at the assistant response, even when a note trails that response.
test("a batch already answered by an assistant message stays trimmable when a note trails", () => {
  const body = JSON.stringify({
    status: "completed",
    savedResult: { id: "r", available: true },
    value: "q".repeat(3000),
  });
  const answered: ChatMessage[] = [
    ...freshBatch(pressure(), [body]),
    { role: "assistant", content: "read it" },
    { role: "system", content: "Two tool rounds remain." },
  ];
  for (let i = 0; i < 3; i++)
    answered.push(
      {
        role: "assistant",
        content: null,
        tool_calls: [
          {
            id: `m-${i}`,
            type: "function",
            function: {
              name: "execute_code",
              arguments: JSON.stringify({ code: "w".repeat(1500) }),
            },
          },
        ],
      },
      { role: "tool", tool_call_id: `m-${i}`, content: body },
    );
  const wire = new ContextProjector(30000).project(answered);
  expect(
    JSON.parse(
      wire.find(
        (m) =>
          readWire(m, z.looseObject({ tool_call_id: z.string().optional() }))
            .tool_call_id === "fresh-0",
      )!.content!,
    ),
  ).toMatchObject({ modelTruncated: true, savedResult: { id: "r" } });
  expect(JSON.stringify(wire).length).toBeLessThanOrEqual(30000);
});
