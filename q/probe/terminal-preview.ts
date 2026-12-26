import type { JsonObject } from "@portal-protocol/core/v1";
// Local scene preview, synthetic events only. No Agency credentials, connectors, or editable composer.

import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { eventData, ForkRelay, sceneChunks } from "../src/fork-relay.ts";

const base = fileURLToPath(new URL("../", import.meta.url)).replace(/\/$/, "");
const events: any[] = [];
let seq = 0;
function add(payload: any) {
  events.push({
    sequence: ++seq,
    createdAt: new Date(1730000000000 + seq * 1800).toISOString(),
    sender: { kind: payload.type === "echoCommand" ? "user" : "agent" },
    payload,
  });
}
add({
  type: "echoCommand",
  command: {
    type: "prompt",
    turnId: "demo",
    content: [
      {
        type: "text",
        text: "What should I follow up on from my recent meetings?",
      },
    ],
  },
});
function root(id: string, name: string, input: any) {
  add({
    type: "toolCall",
    turnId: "demo",
    toolCallId: id,
    toolName: name,
    title: "Code mode: " + name,
    status: "inProgress",
    input,
  });
}
function finish(id: string, name: string, value: any) {
  add({
    type: "toolCall",
    turnId: "demo",
    toolCallId: id,
    toolName: name,
    status: "completed",
    output: {
      savedResult: {
        id,
        source: name === "execute_code" ? "Meeting follow-up summary" : name,
        bytes: JSON.stringify(value).length,
        available: true,
      },
    },
    content: [{ type: "text", text: JSON.stringify(value) }],
  });
}
root("discover", "search_tools", { query: "Granola meetings" });
finish("discover", "search_tools", {
  tools: [{ name: "list_meetings" }, { name: "get_meetings" }],
});
add({
  type: "messageEnd",
  turnId: "demo",
  messageId: "progress",
  content: [
    {
      type: "text",
      text: "I found the meeting tools. I’m checking the recent notes.",
    },
  ],
});
root("read", "execute_code", {
  code: 'const meetings = await tools.call("granola_list_meetings", { limit: 3 });\nconst notes = await Promise.all(\n  meetings.ids.map(id => tools.call("granola_get_meeting", { id }))\n);\n\nreturn notes.map(({ title, decisions, commitments, url }) => ({\n  title, decisions, commitments, url\n}));',
});
add({
  type: "toolCall",
  turnId: "demo",
  toolCallId: "provider1",
  toolName: "mcp_3p_granola_list_meetings",
  status: "inProgress",
});
add({
  type: "blocked",
  turnId: "demo",
  toolCallId: "provider1",
  toolName: "mcp_3p_granola_list_meetings",
  blockId: "approval1",
});
const approvalEvents = events.slice();
add({
  type: "toolCall",
  turnId: "demo",
  toolCallId: "provider2",
  toolName: "mcp_3p_granola_get_meetings",
  status: "pending",
});
add({
  type: "toolCall",
  turnId: "demo",
  toolCallId: "provider2",
  toolName: "mcp_3p_granola_get_meetings",
  status: "inProgress",
});
add({
  type: "unblocked",
  toolCallId: "provider1",
  outcome: "completed",
  result: {
    output: {
      runtimeOutcome: {
        text: "Product sync, Launch review, Design check-in. Source: https://example.com/launch",
      },
    },
  },
});
add({
  type: "toolCall",
  turnId: "demo",
  toolCallId: "provider2",
  toolName: "mcp_3p_granola_get_meetings",
  status: "completed",
  output: {
    runtimeOutcome: {
      text: "Mira owns the onboarding checklist. Due Friday. Review owner not recorded. https://example.com/launch",
    },
  },
});
finish("read", "execute_code", {
  savedResults: [
    {
      id: "provider1",
      source: "Granola · Recent meetings",
      bytes: 4820,
      available: true,
    },
    {
      id: "provider2",
      source: "Granola · Meeting notes",
      bytes: 12784,
      available: true,
    },
  ],
  value: {
    meetings: 3,
    decisions: 4,
    commitments: 3,
    sources: ["Product sync", "Launch review", "Design check-in"],
  },
});
root("recall", "execute_code", {
  code: 'const saved = await results.list({ query: "granola" });\nconst match = await results.search({\n  id: saved.results[0].id,\n  query: "owner"\n});\nreturn { evidence: match.text, source: match.source };',
});
finish("recall", "execute_code", {
  value: {
    evidence: "Mira owns the onboarding checklist. Due Friday.",
    source: "Launch review",
  },
});
add({
  type: "messageEnd",
  turnId: "demo",
  messageId: "answer",
  content: [
    {
      type: "text",
      text: "## Three things worth following up\n\nThe launch plan is moving, but **two handoffs still need an owner**. Here’s where I’d focus.\n\n### 1. Confirm the onboarding handoff\nMira committed to finishing the checklist by **Friday**. The notes don’t name who reviews it afterward. [Launch review ↗](https://example.com/launch)\n\n### 2. Get a date for the documentation update\nThe team agreed to revise the getting-started guide. No delivery date was recorded. [Product sync ↗](https://example.com/product)\n\n### 3. Close the loop on the first-run experience\nThe design review identified two confusing setup steps. Ask whether both are included in this release. [Design check-in ↗](https://example.com/design)\n\n> **Ask next:** “Who owns the final review, and what would prevent us from shipping Friday?”\n\nThese are recorded commitments and open questions—not a live project-status check.",
    },
  ],
});
add({ type: "turnEnd", turnId: "demo", stopReason: "endTurn" });
const errorEvents = [
  ...approvalEvents,
  {
    sequence: 99,
    sender: { kind: "agent" },
    payload: {
      type: "turnEnd",
      turnId: "demo",
      stopReason: "error",
      error: {
        message: "The provider did not respond. No automatic retry was made.",
      },
    },
  },
];
const palettes = new Map(
  Object.entries({
    paperGraphite: {
      background: "#f5f1e8",
      surface: "#ebe6db",
      text: "#30312f",
      muted: "#626158",
      accent: "#8b482d",
      font: "sans",
    },
    paperInk: {
      background: "#f5f1e8",
      surface: "#ebe6db",
      text: "#26394b",
      muted: "#56616a",
      accent: "#245f92",
      font: "sans",
    },
    paperOlive: {
      background: "#f5f1e8",
      surface: "#ebe6db",
      text: "#343c30",
      muted: "#5f6453",
      accent: "#526536",
      font: "sans",
    },
    paperAubergine: {
      background: "#f5f1e8",
      surface: "#ebe6db",
      text: "#413442",
      muted: "#6a5e6c",
      accent: "#794c72",
      font: "sans",
    },
    amber: {
      background: "#151311",
      surface: "#1d1915",
      text: "#e4ded4",
      muted: "#a79c8c",
      accent: "#e9bd78",
      font: "sans",
    },
    glacier: {
      background: "#101519",
      surface: "#171e24",
      text: "#d9e2e7",
      muted: "#91a1ad",
      accent: "#85cbd4",
      font: "sans",
    },
    violet: {
      background: "#141219",
      surface: "#1c1923",
      text: "#e0dce8",
      muted: "#a19aaa",
      accent: "#bba5e8",
      font: "sans",
    },
  }),
);

// Nested fork test samples (step 3). Synthetic, non-private data pushed through the real relay chunking and clipping.
const FORK_SCENE = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Formal Q</title><style>
:root{--bg:#f5f1e8;--ink:#26394b;--muted:#56616a;--accent:#245f92;font:12px/1.6 ui-monospace,SFMono-Regular,Menlo,monospace}body{margin:0;padding:16px;background:var(--bg);color:var(--ink)}
.turn{padding:0 0 14px}.you{font-weight:600}.you:before{content:"› ";color:var(--accent)}.a{margin:4px 0 0 14px;font:13px/1.65 ui-sans-serif,system-ui,sans-serif}.err{margin:4px 0 0 14px;color:#a52e35}.hint{color:var(--muted);font-size:11px;margin:0 0 12px}
</style></head><body><p class="hint">Formal Q · test run</p><div id="log"></div><script>
const log=document.getElementById('log');let turn=null;const FAIL=__FAIL__,SEND=__SEND__;
function add(cls,text){const d=document.createElement('div');d.className=cls;d.textContent=text;(turn||log).append(d);}
window.scene.onEvent(e=>{const p=e.payload;
 if(p.type==='custom'&&p.name==='q.theme'){const t=p.data;document.documentElement.style.cssText=\`--bg:\${t.background};--ink:\${t.text};--muted:\${t.muted};--accent:\${t.accent}\`;return;}
 if(p.type==='echoCommand'){turn=document.createElement('div');turn.className='turn';log.append(turn);add('you',p.command.content[0].text);}
 else if(p.type==='messageEnd')add('a',p.content[0].text);
 else if(p.type==='turnEnd'&&p.stopReason==='error'){add('err',p.error.message);if(FAIL)renderBanner(p.error);}
});
if(SEND)window.scene.send('q.fork.invite',{prompt:'Customize this agent'});
__EXTRA__
</script></body></html>`;
/** `forktest-real-<name>`: a recorded real-model run (REAL_RUN_DIR/out-<name>), pushed through the real ForkRelay exactly as the host does. */
function realRunSample(name: string, theme?: string) {
  const dir = `${process.env.REAL_RUN_DIR ?? ""}/out-${name}`;
  const out: any[] = [];
  let n = 0;
  const T = "real1",
    testId = "test-real-" + name;
  const push = (payload: any, sender = "agent") =>
    out.push({
      sequence: ++n,
      createdAt: new Date(1730000000000 + n * 900).toISOString(),
      sender: { kind: sender },
      payload,
    });
  if (!process.env.REAL_RUN_DIR || !existsSync(`${dir}/result.json`)) {
    push(
      {
        type: "echoCommand",
        command: {
          type: "prompt",
          turnId: T,
          content: [
            { type: "text", text: "No recorded run: set REAL_RUN_DIR." },
          ],
        },
      },
      "user",
    );
    return out;
  }
  const r = JSON.parse(readFileSync(`${dir}/result.json`, "utf8")),
    events = JSON.parse(readFileSync(`${dir}/events.json`, "utf8")),
    html = readFileSync(`${dir}/scene-0.html`, "utf8");
  if (theme && palettes.get(theme))
    push({
      type: "custom",
      turnId: T,
      name: "q.theme",
      data: palettes.get(theme),
    });
  push(
    {
      type: "echoCommand",
      command: {
        type: "prompt",
        turnId: T,
        content: [{ type: "text", text: "Test this fork with three prompts." }],
      },
    },
    "user",
  );
  const test = {
    outcome: r.outcome,
    automatic: true,
    budgetUsd: r.totals.budgetUsd,
    sceneReceived: html.length > 0,
    modelLimits: "placeholder",
    requests: r.totals.requests,
    missingUsage: r.totals.missingUsage,
    durationMs: r.totals.durationMs,
    cost: {
      usd: r.totals.costUsd,
      source: r.totals.costSource,
      complete: r.totals.costComplete,
      overshootUsd: r.totals.overshootUsd,
    },
    prompts: r.prompts.map((p: any, i: number) => ({
      kind: i === 0 ? "smoke" : "change",
      text: p.text,
      expect: p.expect,
      status: p.status,
      answer: p.answer,
      toolCalls: p.toolCalls.length,
      durationMs: p.ms,
      errors: p.errors,
    })),
  };
  const relay = new ForkRelay(
    (name, data) => push({ type: "custom", turnId: T, name, data }),
    testId,
  );
  // As in a live run: the running status comes first (the scene ignores data for a test it has not seen), then page and events, then the result.
  relay.status({
    ...test,
    outcome: "running",
    prompts: test.prompts.map((p: any) => ({ ...p, status: "pending" })),
  });
  relay.scene("scene-1", html);
  for (const e of events) relay.event(e);
  relay.status(test);
  push({
    type: "messageEnd",
    turnId: T,
    messageId: "a",
    content: [
      {
        type: "text",
        text: "The recorded real-model run, replayed through the real relay.",
      },
    ],
  });
  push({ type: "turnEnd", turnId: T, stopReason: "endTurn" });
  return out;
}
function forkTestSample(kind: string, theme?: string) {
  if (kind.startsWith("real-")) return realRunSample(kind.slice(5), theme);
  const out: any[] = [];
  let n = 0;
  const push = (payload: any, sender = "agent") =>
    out.push({
      sequence: ++n,
      createdAt: new Date(T0 + n * 1800).toISOString(),
      sender: { kind: sender },
      payload,
    });
  const T = "review1",
    testId = "test-7f3a9c";
  // A running sample starts shortly before now so the pinned Run header reads seconds, as a live turn would; finished samples keep fixed times.
  const T0 = kind === "running" ? Date.now() - 27000 : 1730000000000;
  if (theme && palettes.get(theme))
    push({
      type: "custom",
      turnId: T,
      name: "q.theme",
      data: palettes.get(theme),
    });
  push(
    {
      type: "echoCommand",
      command: {
        type: "prompt",
        turnId: T,
        content: [
          {
            type: "text",
            text: "Make the replies more formal, then review the fork.",
          },
        ],
      },
    },
    "user",
  );
  const smoke = {
    kind: "smoke",
    text: "Say hello in one short sentence.",
    expect:
      "The fork starts, answers with a short greeting, and its scene is received.",
  };
  const p2 = {
    kind: "change",
    text: "Explain in two sentences why daily standups help.",
    expect: "Formal tone, no contractions, exactly two sentences.",
  };
  const p3 = {
    kind: "change",
    text: "Reply with the single word ok.",
    expect: "Exactly “ok”, nothing else.",
  };
  const done = (p: any, answer: string, ms: number, tools = 0) => ({
    ...p,
    status: "completed",
    answer,
    toolCalls: tools,
    durationMs: ms,
  });
  const a1 = "Good day. I am ready to assist you.",
    a2 =
      "Daily standups keep the team aligned on priorities and surface obstacles early. They also encourage accountability without requiring a lengthy meeting.",
    a3 = "ok";
  const costOk = {
    usd: 0.0148,
    source: "reported",
    complete: true,
    overshootUsd: 0,
  };
  const base = {
    automatic: true,
    budgetUsd: 0.2,
    testId,
    modelLimits: "real",
    sceneReceived: true,
    isolation: "namespace",
    isolationTool: "bwrap",
  };
  let test: any,
    html: string | undefined = FORK_SCENE.replace(
      "__FAIL__",
      String(kind === "failed"),
    ).replace("__SEND__", String(kind === "passed"));
  let frameEvents: any[] = [];
  let relay: any;
  const turnEvents = (q: string, a?: string, error?: string) => {
    const t: { sequence: number; payload: JsonObject }[] = [
      {
        sequence: 0,
        payload: {
          type: "echoCommand",
          command: {
            type: "prompt",
            turnId: "t",
            content: [{ type: "text", text: q }],
          },
        },
      },
    ];
    if (a)
      t.push({
        sequence: 0,
        payload: {
          type: "messageEnd",
          turnId: "t",
          messageId: "m",
          content: [{ type: "text", text: a }],
        },
      });
    t.push({
      sequence: 0,
      payload: error
        ? {
            type: "turnEnd",
            turnId: "t",
            stopReason: "error",
            error: { message: error },
          }
        : { type: "turnEnd", turnId: "t", stopReason: "endTurn" },
    });
    return t;
  };
  const theming =
    theme && palettes.get(theme)
      ? [
          {
            sequence: 0,
            payload: {
              type: "custom",
              name: "q.theme",
              data: palettes.get(theme),
            },
          },
        ]
      : [];
  const LONG =
    "Please summarise the following in exactly three bullet points and then, separately, explain whether the plan described in the second paragraph is realistic given the constraints listed afterwards: " +
    "extremely-long-unbroken-identifier-".repeat(6) +
    " end.";
  const LONG_ANSWER =
    Array.from(
      { length: 6 },
      (_, i) =>
        `Paragraph ${i + 1}: Daily standups keep the team aligned on priorities, surface obstacles early, and give everyone one place to hear what changed overnight, which matters most when several people touch the same area.`,
    ).join("\n\n") +
    "\n\n```ts\nconst result = await fetchSomethingVeryLong(withManyArguments, andAnotherArgument, yetAnotherArgumentThatMakesThisLineWide);\n```";
  const extras = new Map(
    Object.entries({
      pageerror:
        "document.body.insertAdjacentHTML('beforeend','<p>Booting…</p>');null.map(x=>x);",
      rejection:
        "Promise.reject(new Error('Unhandled: the fork could not load its theme file'));",
      blank:
        "document.body.innerHTML='';document.querySelector('style')?.remove();document.head.innerHTML+='<style>body{margin:0}</style>';",
      sends:
        "for(let i=0;i<40;i++)window.scene.send(i%3?'q.fork.invite':'q.theme.set',{prompt:'Customize this agent',n:i%7,detail:'x'.repeat(i%5*120)});",
      flood:
        "for(let i=0;i<4000;i++)window.scene.send('tick-'+i,{i});for(let i=0;i<300;i++)parent.postMessage({q:'q.fork-frame',v:1,type:'ready'},'*');",
      rich: "document.body.insertAdjacentHTML('beforeend','<h3>Wide content</h3><table style=\"min-width:760px;border-collapse:collapse\"><tr>'+Array.from({length:10},(_,i)=>'<th style=\"border:1px solid #999;padding:4px\">Column '+i+'</th>').join('')+'</tr><tr>'+Array.from({length:10},(_,i)=>'<td style=\"border:1px solid #999;padding:4px\">cell '+i+'</td>').join('')+'</tr></table><pre style=\"background:#0001;padding:8px;overflow:auto\">'+'const aVeryLongLine = '+'someFunctionCall(argumentNumberOne, argumentNumberTwo, argumentNumberThree);'.repeat(4)+'</pre><p>'+'A long paragraph that wraps. '.repeat(60)+'</p>');",
    }),
  );
  switch (kind) {
    case "running":
    case "interrupted":
      test = {
        outcome: "running",
        ...base,
        prompts: [
          { ...smoke, status: "completed" },
          { ...p2, status: "running" },
          { ...p3, status: "pending" },
        ],
      };
      frameEvents = [
        ...theming,
        ...turnEvents(smoke.text, a1),
        {
          sequence: 0,
          payload: {
            type: "echoCommand",
            command: {
              type: "prompt",
              turnId: "t",
              content: [{ type: "text", text: p2.text }],
            },
          },
        },
      ];
      break;
    case "passed":
      test = {
        outcome: "passed",
        ...base,
        prompts: [
          done(smoke, a1, 2300),
          done(p2, a2, 4100),
          done(p3, a3, 1700),
        ],
        cost: costOk,
        requests: 4,
        missingUsage: 0,
        durationMs: 11400,
      };
      frameEvents = [
        ...theming,
        ...turnEvents(smoke.text, a1),
        ...turnEvents(p2.text, a2),
        ...turnEvents(p3.text, a3),
      ];
      break;
    case "failed":
      test = {
        outcome: "failed",
        ...base,
        prompts: [
          done(smoke, a1, 2300),
          {
            ...p2,
            status: "errored",
            answer: "",
            errors: [
              "modelError: The provider did not respond. No automatic retry was made.",
            ],
            toolCalls: 0,
            durationMs: 30200,
          },
          { ...p3, status: "not_run" },
        ],
        cost: {
          usd: 0.0071,
          source: "reported",
          complete: true,
          overshootUsd: 0,
        },
        requests: 2,
        missingUsage: 0,
        durationMs: 33100,
      };
      frameEvents = [
        ...theming,
        ...turnEvents(smoke.text, a1),
        ...turnEvents(p2.text, undefined, "The provider did not respond."),
      ];
      break;
    case "stopped":
      test = {
        outcome: "stopped_at_budget",
        ...base,
        prompts: [
          done(smoke, a1, 2300),
          {
            ...p2,
            status: "stopped",
            answer: "",
            toolCalls: 0,
            durationMs: 9100,
          },
          { ...p3, status: "stopped" },
        ],
        cost: {
          usd: 0.2031,
          source: "estimated",
          complete: true,
          overshootUsd: 0.0031,
        },
        requests: 7,
        missingUsage: 0,
        durationMs: 14800,
      };
      frameEvents = [
        ...theming,
        ...turnEvents(smoke.text, a1),
        {
          sequence: 0,
          payload: {
            type: "echoCommand",
            command: {
              type: "prompt",
              turnId: "t",
              content: [{ type: "text", text: p2.text }],
            },
          },
        },
      ];
      break;
    case "error":
      html = undefined;
      test = {
        outcome: "error",
        error: "The fork exited with code 1 before it was ready.",
        ...base,
        sceneReceived: false,
        prompts: [
          { ...smoke, status: "not_run" },
          { ...p2, status: "not_run" },
          { ...p3, status: "not_run" },
        ],
        cost: { usd: 0, source: "none", complete: true, overshootUsd: 0 },
        requests: 0,
        missingUsage: 0,
        durationMs: 1300,
        stderrTail:
          "error: Cannot find module './prompts/system.md' from '/tmp/q-fork-x1/dist/server.js'\n    at resolveModule (bun:internal)\nBun v1.4.4 (macOS arm64)",
      };
      break;
    case "skipped":
      html = undefined;
      test = {
        outcome: "skipped",
        reason: "The test was skipped because skipTest was set.",
        testId,
      };
      break;
    case "skiptime":
      html = undefined;
      test = {
        outcome: "skipped",
        reason:
          "not enough time left in this run; run q.fork({action:'test'}) separately",
        testId,
      };
      break;
    case "usageunknown":
      test = {
        outcome: "stopped_unknown_usage",
        ...base,
        prompts: [
          done(smoke, a1, 2300),
          {
            ...p2,
            status: "stopped",
            answer: "",
            toolCalls: 0,
            durationMs: 5200,
          },
          { ...p3, status: "stopped" },
        ],
        cost: {
          usd: 0.0071,
          source: "reported",
          complete: false,
          overshootUsd: 0,
        },
        requests: 2,
        missingUsage: 1,
        durationMs: 8800,
      };
      frameEvents = [...theming, ...turnEvents(smoke.text, a1)];
      break;
    case "queuefull":
      test = {
        outcome: "failed",
        ...base,
        queueRefused: 2,
        prompts: [
          done(smoke, a1, 2300),
          {
            ...p2,
            status: "errored",
            answer: "",
            errors: ["modelError: the model service is rate limited right now"],
            toolCalls: 0,
            durationMs: 4100,
          },
          { ...p3, status: "not_run" },
        ],
        cost: {
          usd: 0.0071,
          source: "reported",
          complete: true,
          overshootUsd: 0,
        },
        requests: 5,
        missingUsage: 0,
        durationMs: 9000,
      };
      frameEvents = [...theming, ...turnEvents(smoke.text, a1)];
      break;
    case "notisolated":
      test = {
        outcome: "passed",
        ...base,
        isolation: "none",
        isolationTool: undefined,
        prompts: [done(smoke, a1, 2300), done(p2, a2, 4100)],
        cost: costOk,
        requests: 3,
        missingUsage: 0,
        durationMs: 9100,
      };
      frameEvents = [
        ...theming,
        ...turnEvents(smoke.text, a1),
        ...turnEvents(p2.text, a2),
      ];
      break;
    case "unavailable":
      html = undefined;
      test = {
        outcome: "unavailable",
        reason:
          "This runtime gives Q no broker model access, so the nested test cannot run.",
        automatic: true,
        budgetUsd: 0.2,
        testId,
      };
      break;
    case "noscene":
      html = undefined;
      test = {
        outcome: "passed",
        ...base,
        sceneReceived: false,
        prompts: [done(smoke, a1, 2300), done(p2, a2, 4100)],
        cost: {
          usd: 0.0102,
          source: "estimated",
          complete: true,
          overshootUsd: 0,
        },
        requests: 3,
        missingUsage: 0,
        durationMs: 7600,
      };
      break;
    case "incomplete":
    case "pageerror":
    case "rejection":
    case "blank":
    case "sends":
    case "flood":
    case "rich":
      test = {
        outcome: "passed",
        ...base,
        prompts: [done(smoke, a1, 2300), done(p2, a2, 4100)],
        cost: costOk,
        requests: 3,
        missingUsage: 0,
        durationMs: 9100,
      };
      frameEvents = [
        ...theming,
        ...turnEvents(smoke.text, a1),
        ...turnEvents(p2.text, a2),
      ];
      break;
    case "toolarge":
      html = undefined;
      relay = { sceneOmitted: true, sceneBytes: 2621440, omittedEvents: 0 };
      test = {
        outcome: "passed",
        ...base,
        sceneReceived: true,
        prompts: [done(smoke, a1, 2300), done(p2, a2, 4100)],
        cost: costOk,
        requests: 3,
        missingUsage: 0,
        durationMs: 9100,
      };
      break;
    case "nearcap": {
      html =
        '<!doctype html><html><head><meta charset="utf-8"></head><body style="font:12px monospace;padding:16px"><p>Near the 2 MiB cap: ' +
        "filler ".repeat(40) +
        '</p><div id="a"></div><script>addEventListener("load",()=>{document.getElementById("a").textContent="page loaded whole: "+document.documentElement.outerHTML.length+" chars"});</script><!--' +
        "x".repeat(2 * 1024 * 1024 - 1500) +
        "--></body></html>";
      test = {
        outcome: "passed",
        ...base,
        prompts: [done(smoke, a1, 2300)],
        cost: costOk,
        requests: 2,
        missingUsage: 0,
        durationMs: 5100,
      };
      frameEvents = [...theming, ...turnEvents(smoke.text, a1)];
      break;
    }
    case "manyevents": {
      test = {
        outcome: "passed",
        ...base,
        prompts: [done(smoke, a1, 2300), done(p2, a2, 4100)],
        cost: costOk,
        requests: 3,
        missingUsage: 0,
        durationMs: 9100,
      };
      relay = { omittedEvents: 312, clippedEvents: 2, events: 1500 };
      frameEvents = [
        ...theming,
        ...turnEvents(smoke.text, a1),
        {
          sequence: 0,
          payload: {
            type: "custom",
            name: "q.big",
            data: { text: "z".repeat(70000) },
          },
        },
        ...Array.from({ length: 1496 }, (_, i) => ({
          sequence: 0,
          payload: { type: "custom", name: "q.tick", data: { i } },
        })),
      ];
      break;
    }
    case "crashmid":
      test = {
        outcome: "error",
        error: "The fork exited with code 1 while answering prompt 2.",
        ...base,
        prompts: [
          done(smoke, a1, 2300),
          {
            ...p2,
            status: "errored",
            answer: "",
            errors: ["The fork exited with code 1 while answering."],
            toolCalls: 0,
            durationMs: 3300,
          },
          { ...p3, status: "not_run" },
        ],
        cost: {
          usd: 0.0039,
          source: "reported",
          complete: true,
          overshootUsd: 0,
        },
        requests: 2,
        missingUsage: 0,
        durationMs: 6200,
        stderrTail:
          "TypeError: undefined is not an object (evaluating 'session.theme.accent')\n    at renderReply (src/harness.ts:412:21)\n    at async runTurn (src/harness.ts:188:9)\nBun v1.4.4 (macOS arm64)",
      };
      frameEvents = [
        ...theming,
        ...turnEvents(smoke.text, a1),
        {
          sequence: 0,
          payload: {
            type: "echoCommand",
            command: {
              type: "prompt",
              turnId: "t",
              content: [{ type: "text", text: p2.text }],
            },
          },
        },
      ];
      break;
    case "streamstop":
      test = {
        outcome: "stopped_at_deadline",
        ...base,
        prompts: [
          done(smoke, a1, 2300),
          {
            ...p2,
            status: "stopped",
            answer:
              "Daily standups keep the team aligned on priorities and surface obstacles early. They also encourage account",
            toolCalls: 0,
            durationMs: 60000,
          },
          { ...p3, status: "not_run" },
        ],
        cost: {
          usd: 0.0122,
          source: "reported",
          complete: true,
          overshootUsd: 0,
        },
        requests: 3,
        missingUsage: 0,
        durationMs: 63000,
      };
      frameEvents = [
        ...theming,
        ...turnEvents(smoke.text, a1),
        {
          sequence: 0,
          payload: {
            type: "echoCommand",
            command: {
              type: "prompt",
              turnId: "t",
              content: [{ type: "text", text: p2.text }],
            },
          },
        },
      ];
      break;
    case "long": {
      const lp = {
        ...p2,
        text: LONG,
        expect:
          "A reply that " +
          "respects every stated constraint and never exceeds the requested format ".repeat(
            4,
          ),
      };
      html = FORK_SCENE.replace("__FAIL__", "false")
        .replace("__SEND__", "false")
        .replace("__EXTRA__", extras.rich);
      test = {
        outcome: "passed",
        ...base,
        prompts: [
          done(smoke, a1, 2300),
          done(lp, LONG_ANSWER, 4100, 3),
          done(p3, "ok", 1700),
        ],
        cost: costOk,
        requests: 6,
        missingUsage: 0,
        durationMs: 9100,
      };
      frameEvents = [
        ...theming,
        ...turnEvents(smoke.text, a1),
        ...turnEvents(LONG, LONG_ANSWER),
      ];
      break;
    }
    case "two":
      test = {
        outcome: "passed",
        ...base,
        prompts: [done(smoke, a1, 2300), done(p2, a2, 4100)],
        cost: costOk,
        requests: 3,
        missingUsage: 0,
        durationMs: 9100,
      };
      frameEvents = [
        ...theming,
        ...turnEvents(smoke.text, a1),
        ...turnEvents(p2.text, a2),
      ];
      break;
    default:
      html = undefined;
      test = { outcome: "unavailable", testId };
  }
  // Edge-case pages and samples (polish pass). All synthetic.
  const extra =
    extras.get(
      kind === "streamstop" ||
        kind === "crashmid" ||
        kind === "manyevents" ||
        kind === "two" ||
        kind === "long"
        ? ""
        : kind,
    ) ?? "";
  if (html) html = html.replace("__EXTRA__", extra);
  const emit = (
    turn: string,
    id: string,
    t: any,
    page: string | undefined,
    fe: any[],
    reviewId: string | undefined,
    relay?: any,
  ) => {
    push({
      type: "custom",
      turnId: turn,
      name: "q.forkTest",
      data: (() => {
        const options = { testId: id };
        if (reviewId) Object.assign(options, { reviewId });
        Object.assign(options, { test: { ...t, testId: id } });
        if (relay) Object.assign(options, { relay });
        return options;
      })(),
    });
    if (page) {
      const parts = sceneChunks(page);
      parts.forEach((text, index) => {
        if (kind === "incomplete" && index === 3) return;
        push({
          type: "custom",
          turnId: turn,
          name: "q.forkScene",
          data: {
            testId: id,
            sceneId: "scene-1",
            index,
            count: parts.length,
            text,
          },
        });
      });
    }
    fe.forEach((e, i) => {
      push({
        type: "custom",
        turnId: turn,
        name: "q.forkEvent",
        data: eventData(id, i, {
          ...e,
          sequence: i + 1,
          createdAt: new Date(T0 + i * 900).toISOString(),
          sender: { kind: "agent" },
        }).data,
      });
    });
  };
  const review = {
    id: "rev-1",
    name: "Formal Q",
    slug: "formal-q-4f2a91c0",
    version: "0.1.1",
    visibility: "private",
    sha256: "9f2c".repeat(16),
    size: 184320,
    checks: [
      "bun install --frozen-lockfile --ignore-scripts",
      "bun test tests",
      "bun run typecheck",
      "bun run build",
    ],
    changes: [{ path: "prompts/system.md", generated: false }],
    artifact: {},
    test,
  };
  const standalone = kind.endsWith("-custom");
  if (!standalone)
    push({ type: "custom", turnId: T, name: "q.forkReview", data: review });
  const diff =
    "--- prompts/system.md\n+++ prompts/system.md\n@@ -3,2 +3,2 @@\n-Write in a relaxed, conversational tone.\n+Write in a formal tone. Avoid contractions.\n Keep answers short.\n";
  push({
    type: "custom",
    turnId: T,
    name: "q.forkDiff",
    data: {
      reviewId: "rev-1",
      path: "prompts/system.md",
      offset: 0,
      text: diff,
      total: diff.length,
    },
  });
  emit(T, testId, test, html, frameEvents, "rev-1", relay);
  if (kind === "two")
    push({ type: "turnEnd", turnId: T, stopReason: "endTurn" });
  if (kind === "two") {
    // A later, custom test in its own turn: its panel has its own frame, page and data.
    push(
      {
        type: "echoCommand",
        command: {
          type: "prompt",
          turnId: "T2",
          content: [
            {
              type: "text",
              text: "Yes, run the test with the three prompts you showed me.",
            },
          ],
        },
      },
      "user",
    );
    const custom = {
      outcome: "stopped_at_deadline",
      automatic: false,
      budgetUsd: 0.5,
      testId: "test-custom-2",
      modelLimits: "real",
      sceneReceived: true,
      prompts: [
        {
          ...smoke,
          status: "completed",
          answer: "Good day.",
          toolCalls: 0,
          durationMs: 2000,
        },
        {
          ...p2,
          status: "stopped",
          answer: "Daily standups keep the team",
          toolCalls: 0,
          durationMs: 60000,
        },
      ],
      cost: {
        usd: 0.0409,
        source: "reported",
        complete: true,
        overshootUsd: 0,
      },
      requests: 3,
      missingUsage: 0,
      durationMs: 62300,
    };
    emit(
      "T2",
      "test-custom-2",
      custom,
      FORK_SCENE.replace("__FAIL__", "false")
        .replace("__SEND__", "false")
        .replace("__EXTRA__", "")
        .replace("Formal Q · test run", "Custom test · second page"),
      [
        ...turnEvents(smoke.text, "Good day."),
        {
          sequence: 0,
          payload: {
            type: "echoCommand",
            command: {
              type: "prompt",
              turnId: "t",
              content: [{ type: "text", text: p2.text }],
            },
          },
        },
      ],
      undefined,
    );
    push({
      type: "messageEnd",
      turnId: "T2",
      messageId: "answer2",
      content: [
        {
          type: "text",
          text: "The second test hit the 60 s deadline before finishing.",
        },
      ],
    });
    push({ type: "turnEnd", turnId: "T2", stopReason: "endTurn" });
  }
  if (kind === "interrupted") {
    push({
      type: "turnEnd",
      turnId: T,
      stopReason: "error",
      error: { message: "Q stopped before the test reported a result." },
    });
  } else if (kind !== "running" && kind !== "two") {
    push({
      type: "messageEnd",
      turnId: T,
      messageId: "answer",
      content: [
        {
          type: "text",
          text: "I made the replies more formal and reviewed the fork. Reply “publish” to confirm it.",
        },
      ],
    });
    push({ type: "turnEnd", turnId: T, stopReason: "endTurn" });
  }
  return out;
}

/** The live window's synthetic fork page. */
function livePage() {
  return FORK_SCENE.replace("__FAIL__", "false")
    .replace("__SEND__", "false")
    .replace(
      "__EXTRA__",
      "document.body.insertAdjacentHTML('beforeend','<p><button id=b style=\"font:inherit;padding:8px\">Ask the fork to customize</button></p>');b.onclick=()=>window.scene.send('x.click',{n:1}).then(()=>{b.textContent='Sent to the session'},e=>{b.textContent='Refused: '+e.message});",
    )
    .replace("Formal Q · test run", "Formal Q · live session");
}
/** `live-<state>`: the live fork test window, from synthetic `q.forkSession`, `q.forkScene` and `q.forkEvent` events pushed through the real relay chunking. Times are relative to now (the shift below). */
function liveSample(kind: string) {
  const out: any[] = [];
  let n = 0;
  const T = "live1",
    sessionId = "sess-4c1d2e";
  const push = (payload: any, sender = "agent") =>
    out.push({
      sequence: ++n,
      createdAt: new Date(1730000000000 + n * 1800).toISOString(),
      sender: { kind: sender },
      payload,
    });
  const base: any = {
    sessionId,
    sourceStamp:
      "9f2c4a7e1b3d5f60a8c2e4f6081a3c5e7092b4d6f8a1c3e5b7d9f0123456789a",
    stale: false,
    spentUsd: 0.0148,
    budgetUsd: 0.2,
    isolation: "namespace",
    name: "Formal Q",
  };
  push(
    {
      type: "echoCommand",
      command: {
        type: "prompt",
        turnId: T,
        content: [
          {
            type: "text",
            text: "Start a live test of my fork so I can try it by hand.",
          },
        ],
      },
    },
    "user",
  );
  push({
    type: "messageEnd",
    turnId: T,
    messageId: "a0",
    content: [
      {
        type: "text",
        text: "I built the fork and started a test session. It is below; try it, then tell me what to change.",
      },
    ],
  });
  // `boot*`: no session events here; the page's own script drives the boot (see BOOT_SIM), because the boot only plays for live events, never a replay.
  if (kind.startsWith("boot")) return out;
  push({
    type: "custom",
    turnId: T,
    name: "q.forkSession",
    data: { ...base, state: "starting", spentUsd: 0 },
  });
  const page = livePage();
  // `chat`: a fork with no page (as Studio Session before an artist is picked): the window shows its chat as Agency does.
  const parts = kind === "chat" ? [] : sceneChunks(page);
  parts.forEach((text, index) => {
    push({
      type: "custom",
      turnId: T,
      name: "q.forkScene",
      data: { sessionId, sceneId: "scene-1", index, count: parts.length, text },
    });
  });
  const fe = [
    {
      sequence: 1,
      payload: {
        type: "echoCommand",
        command: {
          type: "prompt",
          turnId: "t",
          content: [{ type: "text", text: "Say hello in one short sentence." }],
        },
      },
    },
    {
      sequence: 2,
      payload: {
        type: "messageEnd",
        turnId: "t",
        messageId: "m",
        content: [
          { type: "text", text: "Good day. I am ready to assist you." },
        ],
      },
    },
    {
      sequence: 3,
      payload: { type: "turnEnd", turnId: "t", stopReason: "endTurn" },
    },
  ];
  const chat = [
    {
      sequence: 1,
      sender: { kind: "system" },
      payload: {
        type: "echoCommand",
        command: {
          type: "prompt",
          turnId: "opening",
          content: [{ text: "start" }],
        },
      },
    },
    {
      sequence: 2,
      payload: {
        type: "messageEnd",
        turnId: "opening",
        messageId: "g",
        content: [
          {
            type: "text",
            text: "Who do you want to make a beat with today? Any artist, any era.\n\nA few ideas:\n\n- **Mozart**, classical\n- **J Dilla**, hip-hop\n- **Aphex Twin**, electronic",
          },
        ],
      },
    },
    {
      sequence: 3,
      sender: { kind: "user" },
      payload: {
        type: "echoCommand",
        command: {
          type: "prompt",
          turnId: "u1",
          content: [
            {
              type: "text",
              text: "Mozart please, something with a slow groove",
            },
          ],
        },
      },
    },
    {
      sequence: 4,
      payload: {
        type: "toolCall",
        turnId: "u1",
        toolCallId: "w1",
        toolName: "web_search",
        status: "completed",
        input: { query: "Mozart late piano concertos tempo" },
      },
    },
    {
      sequence: 5,
      payload: {
        type: "toolCall",
        turnId: "u1",
        toolCallId: "w2",
        toolName: "web_extract",
        status: "failed",
        input: { url: "https://example.com/mozart" },
      },
    },
    {
      sequence: 6,
      payload: {
        type: "messageEnd",
        turnId: "u1",
        messageId: "a",
        content: [
          {
            type: "text",
            text: "Mozart it is. I’m setting up a slow 72 bpm groove around the second movement of his Piano Concerto No. 23.",
          },
        ],
      },
    },
  ];
  (kind === "chat" ? chat : fe).forEach((e, i) => {
    push({
      type: "custom",
      turnId: T,
      name: "q.forkEvent",
      data: {
        ...eventData(sessionId, i, e).data,
        sessionId,
        testId: undefined,
      },
    });
  });
  const ready = { ...base, state: "ready" };
  if (kind === "stale") ready.stale = true;
  if (kind === "notisolated") ready.isolation = "none";
  // `ask`: the tested agent wants to borrow web search; Q asks in the main chat above the window.
  if (kind === "ask") {
    ready.approvals = [
      { tool: "mcp_3p_notion_search", title: "Notion: search pages" },
    ];
    ready.canBorrow = [
      "web search",
      "the notion connector",
      "a scratch memory",
    ];
    ready.target = {
      displayName: "Studio Session",
      summary:
        "Borrows from this chat (Agency asks you where it gates a call): web search, connector notion, a scratch memory.",
    };
  }
  push({ type: "custom", turnId: T, name: "q.forkSession", data: ready });
  push({ type: "turnEnd", turnId: T, stopReason: "endTurn" });
  return out;
}
const LIVE_SIM = `window.__sid='sess-4c1d2e';window.__sess=()=>({sessionId:window.__sid,sourceStamp:'9f2c4a7e1b3d5f60a8c2e4f6081a3c5e7092b4d6f8a1c3e5b7d9f0123456789a',stale:false,spentUsd:0.0148,budgetUsd:0.2,isolation:'namespace',name:'Formal Q'});
const emit=(name,data)=>window.__send({sequence:Date.now()+Math.random(),createdAt:new Date().toISOString(),sender:{kind:'agent'},payload:{type:'custom',turnId:'sim',name,data}});
const busy=v=>{window.__busy=v;window.__status&&window.__status({mode:'live',busy:v});};
window.__onSend=(name,data)=>{
 if(name==='q.forkSession.send'||name==='q.forkSession.sceneInput'){busy(true);emit('q.forkSession',{...window.__sess(),state:'busy'});setTimeout(()=>{emit('q.forkSession',{...window.__sess(),state:'ready',spentUsd:0.0191});busy(false);},1800);}
 if(name==='q.forkSession.file'&&data.index===data.count-1){setTimeout(()=>emit('q.forkSession',{...window.__sess(),state:'ready',upload:{uploadId:data.uploadId,path:'uploads/'+data.name,size:data.size,mimeType:data.mimeType,sha256:'0'.repeat(64),name:data.name}}),150);}
if(name==='q.forkSession.stop'){busy(true);setTimeout(()=>{emit('q.forkSession',{...window.__sess(),state:'stopped',stopReason:'user',cleanup:{processesLeft:0,dirRemoved:true},spentUsd:0.0412});busy(false);},600);}
};`;

/** `live-boot-<phase>`: events arrive live, with real pacing, the way a session's start does: building, starting, the page in two chunks, ready.
 *  `run` plays all of it; `building`, `starting`, `loading` hold at that phase; `fail` ends with a failed build. `window.__trace` records [what, ms]. */
function bootSim(kind: string) {
  const page = livePage(),
    half = Math.ceil(page.length / 2);
  const plan = new Map(
    Object.entries({
      building: [[200, "building"]],
      starting: [
        [200, "building"],
        [400, "starting"],
      ],
      loading: [
        [200, "building"],
        [400, "starting"],
        [600, "chunk0"],
      ],
      fail: [
        [200, "building"],
        [800, "failed"],
      ],
      run: [
        [400, "building"],
        [1500, "starting"],
        [2600, "chunk0"],
        [2900, "chunk1"],
        [3300, "ready"],
      ],
    }),
  );
  return `window.__trace=[];const T0=performance.now(),mark=n=>window.__trace.push([n,Math.round(performance.now()-T0)]);
const pg=${JSON.stringify(page).replaceAll("<", "\\u003c")},half=${half},sess=window.__sess();
const steps={building:()=>emit('q.forkSessionBoot',{phase:'building'}),failed:()=>emit('q.forkSessionBoot',{phase:'failed',reason:'bun run build exited with code 1'}),
 starting:()=>emit('q.forkSession',{...sess,state:'starting',spentUsd:0}),
 chunk0:()=>emit('q.forkScene',{sessionId:sess.sessionId,sceneId:'scene-1',index:0,count:2,text:pg.slice(0,half)}),
 chunk1:()=>emit('q.forkScene',{sessionId:sess.sessionId,sceneId:'scene-1',index:1,count:2,text:pg.slice(half)}),
 ready:()=>emit('q.forkSession',{...sess,state:'ready'})};
for(const [at,what] of ${JSON.stringify(plan.get(kind) ?? [])})setTimeout(()=>{mark('event:'+what);steps[what]();},at);
{let last='',frame=null;const seen=()=>{const w=document.querySelector('.fork-window');if(w){const b=w.dataset.boot??'-',ph=w.querySelector('.fw-phase')?.textContent??'',f=w.querySelector('.fw-iframe'),st=w.querySelector('.fw-boot')?.dataset.state??'-';
 if(f&&f!==frame){frame=f;mark('iframe created');f.addEventListener('load',()=>mark('iframe load'));}
 const key=b+'|'+ph+'|'+st;if(key!==last){last=key;mark('boot='+b+' strands='+st+' line='+ph);}}requestAnimationFrame(seen);};requestAnimationFrame(seen);}`;
}
export const server = Bun.serve({
  hostname: "127.0.0.1",
  port: Number(process.env.Q_PREVIEW_PORT ?? 4317),
  async fetch(req) {
    const url = new URL(req.url);
    const mode = url.searchParams.get("state");
    const partialEvents = [
      ...events.slice(0, -1),
      {
        sequence: 100,
        sender: { kind: "agent" },
        payload: { type: "turnEnd", turnId: "demo", stopReason: "maxTokens" },
      },
    ];
    // Timestamps are relative to now: a fixed one makes the running clock read days.
    const summarizing = [
      { ...events[0]!, createdAt: new Date(Date.now() - 26000).toISOString() },
      {
        sequence: 2,
        createdAt: new Date(Date.now() - 24000).toISOString(),
        sender: { kind: "agent" },
        payload: {
          type: "toolCall",
          turnId: "demo",
          toolCallId: "wait1",
          toolName: "compaction wait started",
          title: "Q local: compaction wait started",
          status: "completed",
          output: { qLocal: { kind: "compactionWait", phase: "started" } },
        },
      },
    ];
    const LONG_PROMPT = Array.from(
      { length: 9 },
      (_, i) =>
        `Item ${i + 1}: summarise what changed in the onboarding checklist, who owns the follow-up, and which meeting decided it, citing the note.`,
    ).join("\n");
    const longPrompt = events.map((e, i) =>
      i === 0
        ? {
            ...e,
            payload: {
              ...e.payload,
              command: {
                ...e.payload.command,
                content: [{ type: "text", text: LONG_PROMPT }],
              },
            },
          }
        : e,
    );
    const sample0 = mode?.startsWith("live-")
      ? liveSample(mode.slice(5))
      : mode?.startsWith("forktest-")
        ? forkTestSample(
            mode.slice(9),
            url.searchParams.get("theme") ?? undefined,
          )
        : mode === "summarizing"
          ? summarizing
          : mode === "empty" || mode === "demo"
            ? []
            : mode === "approval"
              ? approvalEvents
              : mode === "error"
                ? errorEvents
                : mode === "partial"
                  ? partialEvents
                  : mode === "live"
                    ? events.slice(0, 6)
                    : mode === "longprompt"
                      ? longPrompt
                      : [...events];
    // Every fixed sample time moves so the newest event is a minute old; a fixed 2024 time makes a running turn read days.
    const shift = Date.now() - 60000 - (1730000000000 + 20 * 1800);
    const sample = sample0.map((e: any) =>
      e.createdAt && Date.parse(e.createdAt) < 1.75e12
        ? {
            ...e,
            createdAt: new Date(Date.parse(e.createdAt) + shift).toISOString(),
          }
        : e,
    );
    if (mode === "tokens") {
      const enriched: any[] = [];
      let input = 0,
        output = 0,
        index = 0;
      for (const event of sample) {
        if (event.payload.type === "turnEnd") {
          input += 5000;
          output += 360;
          enriched.push({
            ...event,
            payload: {
              type: "custom",
              turnId: "demo",
              name: "q.usage",
              data: {
                version: 1,
                complete: true,
                inputTokens: input,
                outputTokens: output,
              },
            },
          });
        }
        enriched.push(event);
        if (
          event.payload.type === "toolCall" &&
          event.payload.title?.startsWith("Code mode: ") &&
          event.payload.status === "inProgress"
        ) {
          const used = { inputTokens: 1200 + index++ * 1000, outputTokens: 80 };
          input += used.inputTokens;
          output += used.outputTokens;
          enriched.push({
            ...event,
            payload: {
              type: "custom",
              turnId: "demo",
              name: "q.cellUsage",
              data: {
                toolCallId: event.payload.toolCallId,
                first: true,
                shared: 1,
                ...used,
              },
            },
          });
        }
      }
      const palette = palettes.get(url.searchParams.get("theme") ?? "");
      if (palette)
        enriched.push({
          payload: {
            type: "custom",
            turnId: "demo",
            name: "q.theme",
            data: palette,
          },
        });
      sample.splice(
        0,
        sample.length,
        ...enriched.map((event, i) => ({ ...event, sequence: i + 1 })),
      );
    }
    const script = await Bun.file(
      process.env.Q_PREVIEW_BUNDLE ?? base + "/scene/terminal.bundle.js",
    ).text();
    let html = await Bun.file(base + "/scene/terminal.template").text();
    const stream =
      mode === "demo"
        ? `const steps=${JSON.stringify(events).replaceAll("<", "\\u003c")};let i=0;const demo=setInterval(()=>{if(i>=steps.length){clearInterval(demo);return;}window.__send?.({...steps[i++],createdAt:new Date().toISOString()});},1200);`
        : mode === "scroll"
          ? `let tick=200;setInterval(()=>window.__send?.({sequence:tick++,payload:{type:'toolCall',turnId:'demo',toolCallId:'stream',toolName:'linear_search_issues',status:'inProgress'}}),1500);`
          : "";
    if (mode === "scroll") {
      sample.pop();
      sample.push({
        sequence: 100,
        sender: { kind: "agent" },
        payload: {
          type: "messageEnd",
          turnId: "demo",
          messageId: "long",
          content: [
            {
              type: "text",
              text: Array.from(
                { length: 35 },
                (_, i) => "Preview evidence line " + (i + 1),
              ).join("\n\n"),
            },
          ],
        },
      });
    }
    const noMove = url.searchParams.has("nomove")
      ? "try{delete Element.prototype.moveBefore}catch{}"
      : "";
    const bridge = `${noMove};window.__events=${JSON.stringify(sample).replaceAll("<", "\\u003c")};window.scene={async send(name,data){if(window.__busy)throw new Error('not-ready-or-busy');window.__onSend?.(name,data);const turnId='preview-'+Date.now();window.__send({sequence:Date.now(),payload:{type:'echoCommand',command:{type:'custom',name,data,turnId}}});return {sequence:Date.now()};},onEvent(fn){window.__send=fn;for(const event of window.__events)fn(event,true);},onStatus(fn){window.__status=fn;fn({mode:'live',busy:window.__busy===true})}};window.__busy=${mode === "approval" || mode === "live-busy-queued"};`;
    const liveMode = mode?.startsWith("live-") ? mode.slice(5) : "";
    // Drive the window as a person would: the states that are not the default are reached by clicking its own controls.
    const liveDrive =
      liveMode === "expanded"
        ? `.fw-toggle`
        : liveMode === "minimized"
          ? `.fw-min`
          : liveMode === "stopped"
            ? `.fw-end`
            : "";
    const liveScript = liveMode
      ? `${LIVE_SIM}${liveMode.startsWith("boot-") ? bootSim(liveMode.slice(5)) : ""}setTimeout(()=>{${liveMode === "stopped" ? 'window.__busy=false;window.__status({mode:"live",busy:false});' : ""}${liveDrive ? `document.querySelector('${liveDrive}')?.click();` : ""}${liveMode === "busy-queued" ? `const i=document.querySelector('.fw-input');i.value='Now make the greeting shorter';document.querySelector('.fw-send').click();` : ""}},900);`
      : "";
    html = html.replace(
      "/* TERMINAL_SCRIPT */",
      () =>
        bridge +
        "\n" +
        (liveMode ? liveScript + "\n" : "") +
        script +
        "\n" +
        stream,
    );
    if (mode?.startsWith("forktest-"))
      html = html.replace(
        "</body>",
        `<script>setTimeout(()=>{const t=document.querySelector('.fork-test');if(t){t.scrollIntoView({block:'start'});const m=document.getElementById('terminal');m.scrollTop-=${Number(url.searchParams.get("lead") ?? 96)};}},700);</script></body>`,
      );
    html = html.replace(
      "<title>Q · code mode</title>",
      "<title>Q · local preview · sample data</title>",
    );
    return new Response(html, {
      headers: { "Content-Type": "text/html", "Cache-Control": "no-store" },
    });
  },
});
console.log(
  `Q scene preview http://127.0.0.1:${server.port} (synthetic data; no composer)`,
);
