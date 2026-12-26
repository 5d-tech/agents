// Model-history regression guards: raw audit inputs/results stay private to audit; uncertain effects survive cancellation.
import { expect, test } from "bun:test";
import type { AgentEvent } from "@portal-protocol/core/v1";
import { modelHistoryEvents } from "../src/history.ts";

/** Build typed durable events without a model or a real side effect. */
function event(payload: AgentEvent["payload"], sequence: number): AgentEvent {
  return {
    sessionId: "synthetic",
    createdAt: "2026-01-01T00:00:00Z",
    sequence,
    sender: { kind: "agent" },
    payload,
  };
}

test("interrupted nested calls keep an unknown-write warning without replaying arguments", () => {
  const events = [
    event(
      {
        type: "toolCall",
        turnId: "t",
        toolCallId: "nested",
        toolName: "write",
        status: "inProgress",
        input: { secret: "AUDIT_ARGUMENT_ONLY" },
      },
      1,
    ),
  ];
  const before = JSON.stringify(events);
  const projected = JSON.stringify(modelHistoryEvents(events));
  expect(projected).not.toContain("AUDIT_ARGUMENT_ONLY");
  expect(projected).toContain("unknown after interruption");
  expect(projected).toContain(
    "Reconcile possible side effects before retrying",
  );
  expect(JSON.stringify(events)).toBe(before);
});

test("approval denial and cancellation survive projection without their raw result payloads", () => {
  for (const outcome of ["denied", "cancelled", "unknown"]) {
    const events = [
      event(
        {
          type: "unblocked",
          blockId: "approval",
          kind: "approval",
          toolCallId: "nested",
          toolName: "write",
          outcome,
          result: { output: { raw: "AUDIT_RESULT_ONLY" }, isError: true },
        },
        1,
      ),
    ];
    const projected = JSON.stringify(modelHistoryEvents(events));
    expect(projected).not.toContain("AUDIT_RESULT_ONLY");
    expect(projected).toContain(outcome);
    expect(projected).toContain("reconcile any uncertain write");
    expect(JSON.stringify(events)).toContain("AUDIT_RESULT_ONLY");
  }
});

// Actual durable-history projection uses result markers, so restart cannot silently turn previews into constraints.
test("historical large previews remain stable when another result is appended", async () => {
  const { history } = await import("../src/harness.ts");
  const { SavedResults } = await import("../src/saved-results.ts");
  const { ContextProjector } = await import("../src/model-results.ts");
  const events: AgentEvent[] = [];
  // Stay below the explicit compaction threshold even as helper instructions grow.
  for (let i = 0; i < 4; i++) {
    events.push({
      ...event(
        {
          type: "echoCommand",
          command: {
            type: "prompt",
            turnId: `t${i}`,
            content: [{ type: "text", text: `Question ${i}` }],
          },
        },
        i * 2 + 1,
      ),
      sender: { kind: "user" },
    });
    events.push(
      event(
        {
          type: "toolCall",
          turnId: `t${i}`,
          toolCallId: `c${i}`,
          toolName: "execute_code",
          title: "Code mode: execute_code",
          status: "completed",
          input: { code: "return 42" },
          content: [
            {
              type: "text",
              text: JSON.stringify({
                value: "x".repeat(30000),
                calls: [{ name: "write", status: "unknown" }],
              }),
            },
          ],
        },
        i * 2 + 2,
      ),
    );
  }
  const project = (log: AgentEvent[]) =>
    new ContextProjector().project(
      history({ history: log, fileBase: [] }, new SavedResults(log)),
    );
  const first = project(events.slice(0, 6));
  const second = project(events);
  expect(JSON.stringify(second)).not.toContain("Context compaction");
  expect(second.slice(0, first.length)).toEqual(first);
  expect(project(JSON.parse(JSON.stringify(events)))).toEqual(second);
  expect(JSON.stringify(second)).toContain("unknown");
  expect(JSON.stringify(second)).not.toContain('"result":true');
});

// Real history projection pins the completed-turn boundary; active/unavailable evidence is retained.
test("only ended turns compact retrievable results and replay deterministically", async () => {
  const { history } = await import("../src/harness.ts");
  const { SavedResults } = await import("../src/saved-results.ts");
  const make = (id: string) =>
    event(
      {
        type: "toolCall",
        turnId: id,
        toolCallId: id,
        toolName: "execute_code",
        title: "Code mode: execute_code",
        status: "completed",
        input: { code: "return source" },
        content: [
          {
            type: "text",
            text: JSON.stringify({
              status: "completed",
              value: "SOURCE_DETAIL".repeat(500),
              calls: [{ name: "write", status: "unknown" }],
              approvals: [{ outcome: "denied" }],
            }),
          },
        ],
      },
      1,
    );
  const events = [
    make("ended"),
    event({ type: "turnEnd", turnId: "ended", stopReason: "endTurn" }, 2),
    make("active"),
  ];
  const original = JSON.stringify(events);
  const project = (es: AgentEvent[]) =>
    history({ history: es, fileBase: [] }, new SavedResults(es));
  const messages = project(events);
  const results = messages.filter((m) => m.result);
  expect(results).toHaveLength(2);
  expect(results[0]!.content).toContain("completedTurnCompacted");
  expect(results[0]!.content).not.toContain("SOURCE_DETAIL");
  expect(results[0]!.content).toContain("unknown");
  expect(results[0]!.content).toContain("denied");
  expect(results[1]!.content).toContain("SOURCE_DETAIL");
  expect(project(JSON.parse(original))).toEqual(messages);
  expect(JSON.stringify(events)).toBe(original);
  const extended = project([...events, make("next")]);
  expect(extended.filter((m) => m.result).slice(0, results.length)).toEqual(
    results,
  );
});

// Regression: error turns retained huge generated arguments and could never accept another prompt.
test("failed turns recover under the context cap and retain exact evidence after restart", async () => {
  const { history } = await import("../src/harness.ts");
  const { SavedResults } = await import("../src/saved-results.ts");
  const { modelMessages } = await import("../src/model-results.ts");
  const { limits } = await import("../src/config.ts");
  const { uncertainCalls, callKey } = await import("../src/recovery.ts");
  const code =
    "// " +
    "generated source ".repeat(12000) +
    '\nreturn "ORIGINAL_ARGUMENT_DETAIL";';
  const receipts = {
    status: "failed",
    calls: [{ name: "write", status: "unknown" }],
    approvals: [{ outcome: "denied" }],
    error: "interrupted",
    warning: "partial source",
    truncated: true,
  };
  const output = JSON.stringify({
    ...receipts,
    value:
      "raw evidence ".repeat(1000) +
      " OMITTED_DETAIL: deadline Friday; page 2 remains unread",
  });
  const events = [
    event(
      {
        type: "echoCommand",
        command: {
          type: "prompt",
          turnId: "t",
          content: [
            {
              type: "text",
              text: "Never send email. Preserve partial coverage.",
            },
          ],
        },
      },
      1,
    ),
    event(
      {
        type: "toolCall",
        turnId: "t",
        toolCallId: "root",
        toolName: "execute_code",
        title: "Code mode: execute_code",
        status: "completed",
        input: { code },
        content: [{ type: "text", text: output }],
      },
      2,
    ),
    event(
      {
        type: "toolCall",
        turnId: "t",
        toolCallId: "nested",
        toolName: "write",
        status: "inProgress",
        input: { id: "sensitive" },
      },
      3,
    ),
    event({ type: "turnEnd", turnId: "t", stopReason: "error" }, 4),
  ];
  const original = JSON.stringify(events);
  const restarted: AgentEvent[] = JSON.parse(original);
  const saved = new SavedResults(restarted);
  const projected = history({ history: restarted, fileBase: [] }, saved);
  const wire = modelMessages(projected);
  expect(JSON.stringify(wire).length).toBeLessThan(limits.contextChars);
  expect(JSON.stringify(wire)).not.toContain("ORIGINAL_ARGUMENT_DETAIL");
  expect(JSON.stringify(wire)).not.toContain("OMITTED_DETAIL");
  expect(JSON.stringify(wire)).toContain(
    "Never send email. Preserve partial coverage.",
  );
  const result = projected.find(
    (m) => m.result && m.content?.includes("completedTurnCompacted"),
  )!;
  expect(JSON.parse(result.content!)).toMatchObject(receipts);
  expect(saved.text("root")).toBe(output);
  expect(
    saved.call("search", { id: "root", query: "OMITTED_DETAIL" }).text,
  ).toContain("page 2 remains unread");
  expect(saved.text("root", "input")).toBe(JSON.stringify({ code }));
  expect(
    saved.call("search", {
      id: "root",
      part: "input",
      query: "ORIGINAL_ARGUMENT_DETAIL",
    }).text,
  ).toContain("ORIGINAL_ARGUMENT_DETAIL");
  expect(uncertainCalls(restarted)).toEqual(
    new Set([callKey("write", { id: "sensitive" })]),
  );
  expect(
    history({ history: events, fileBase: [] }, new SavedResults(events)),
  ).toEqual(projected);
  expect(JSON.stringify(events)).toBe(original);
  // Active turn stays intact; compaction cannot make currently running code disappear.
  const active = history(
    { history: events.slice(0, -1), fileBase: [] },
    new SavedResults(events),
  );
  expect(JSON.stringify(active)).toContain("ORIGINAL_ARGUMENT_DETAIL");
  // If no audit input is available, preserve the original transcript instead of a broken pointer.
  const missing = history(
    { history: events, fileBase: [] },
    new SavedResults([]),
  );
  expect(JSON.stringify(missing)).toContain("ORIGINAL_ARGUMENT_DETAIL");
});

test("scene bootstrap is not user work; real prompts and the audit survive", () => {
  const bootstrap: AgentEvent = {
    ...event(
      {
        type: "echoCommand",
        command: {
          type: "prompt",
          turnId: "opening",
          content: [
            { type: "text", text: "Initialize the read-only terminal." },
          ],
        },
      },
      1,
    ),
    sender: { kind: "system", handle: "runtime" },
  };
  const user = event(
    {
      type: "echoCommand",
      command: {
        type: "prompt",
        turnId: "real",
        content: [{ type: "text", text: "Initialize my terminal." }],
      },
    },
    2,
  );
  const events = [bootstrap, user];
  const before = JSON.stringify(events);
  expect(modelHistoryEvents(events)).toEqual([user]);
  expect(JSON.stringify(events)).toBe(before);
});

// Regression: many small, ended operations exhausted replay with repeated reference metadata.
test("many ended operations recover without discarding dispositions or original results", async () => {
  const { history } = await import("../src/harness.ts");
  const { SavedResults } = await import("../src/saved-results.ts");
  const { modelMessages } = await import("../src/model-results.ts");
  const { limits } = await import("../src/config.ts");
  const events: AgentEvent[] = [
    event(
      {
        type: "echoCommand",
        command: {
          type: "prompt",
          turnId: "t",
          content: [
            {
              type: "text",
              text:
                "Preserve these constraints. " +
                "User supplied requirements. ".repeat(2100),
            },
          ],
        },
      },
      1,
    ),
  ];
  for (let i = 0; i < 75; i++)
    events.push(
      event(
        {
          type: "toolCall",
          turnId: "t",
          toolCallId: `operation-${i}`,
          toolName: "schedule_resume",
          status: "completed",
          input: { at: `date-${i}` },
          output: {
            runtimeOutcome: {
              text: `Receipt ${i}: reminder-id-${i}; original detail`,
              isError: false,
            },
          },
        },
        i + 2,
      ),
    );
  events.push(
    event(
      {
        type: "toolCall",
        turnId: "t",
        toolCallId: "uncertain",
        toolName: "write",
        status: "inProgress",
        input: { id: "do-not-repeat" },
      },
      80,
    ),
    event(
      {
        type: "unblocked",
        blockId: "approval",
        toolCallId: "denied",
        toolName: "write",
        kind: "approval",
        outcome: "denied",
        result: { isError: true },
      },
      81,
    ),
    event({ type: "turnEnd", turnId: "t", stopReason: "error" }, 82),
  );
  const original = JSON.stringify(events);
  const restarted: AgentEvent[] = JSON.parse(original);
  const saved = new SavedResults(restarted);
  const wire = modelMessages(
    history({ history: restarted, fileBase: [] }, saved),
  );
  const text = JSON.stringify(wire);
  expect(text.length).toBeLessThan(limits.contextChars);
  expect(text).toContain("Preserve these constraints.");
  expect(text).toContain("unknown after interruption");
  expect(text).toContain("denied");
  for (let i = 0; i < 75; i++) {
    expect(text).toContain(`operation-${i}`);
    expect(saved.text(`operation-${i}`)).toContain(`reminder-id-${i}`);
  }
  expect(JSON.stringify(events)).toBe(original);
  expect(
    modelMessages(
      history({ history: events, fileBase: [] }, new SavedResults(events)),
    ),
  ).toEqual(wire);
});

test("ended reference compaction retains access, unavailable reasons and unknown safety fields", async () => {
  const { compactReferences } = await import("../src/model-results.ts");
  const ref = {
    id: "evidence",
    source: "tool",
    chars: 100,
    bytes: 110,
    available: false,
    reason: "retention limit",
    format: "mixed",
    access: "results.read",
    partial: true,
  };
  const input = {
    savedResult: ref,
    savedResults: [ref],
    calls: [{ status: "unknown" }],
    approvals: [{ outcome: "denied" }],
    error: "interrupted",
    truncated: true,
    value: { savedResult: ref },
  };
  const result = JSON.parse(compactReferences(JSON.stringify(input)));
  const { source, chars, bytes, ...retained } = ref;
  expect(result.savedResult).toEqual(retained);
  expect(result.savedResults).toEqual([retained]);
  expect(result.calls).toEqual(input.calls);
  expect(result.approvals).toEqual(input.approvals);
  expect(result.error).toBe("interrupted");
  expect(result.truncated).toBe(true);
  expect(result.value).toEqual(input.value);
  expect(compactReferences("not JSON")).toBe("not JSON");
});
