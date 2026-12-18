// Checks the app SDK's state contract and the builder's fast and custom paths.
import { expect, test } from "bun:test";
import { createContext, runInContext } from "node:vm";
import type { JsonObject } from "@portal-protocol/core/v1";
import { APP_SDK_SOURCE, appSource, decorateAppHtml } from "../src/app-sdk.ts";
import {
  buildApp,
  type Completion,
  readApp,
  readPlan,
  repairApp,
  validateAppHtml,
} from "../src/builder.ts";
import {
  instantTemplate,
  templateApp,
  templateConfig,
} from "../src/templates.ts";

/** Runs the real injected SDK with just the host facilities it uses during startup. */
function sdkHarness() {
  const messages: JsonObject[] = [];
  const parent = {
    postMessage: (message: JsonObject) => messages.push(message),
  };
  const listeners = new Map<
    string,
    (event: { source: object; data: JsonObject }) => void
  >();
  const context = createContext({
    parent,
    TextEncoder,
    document: {
      head: { append() {} },
      body: { inert: false },
      createElement: () => ({ textContent: "" }),
      documentElement: { style: { setProperty() {} } },
    },
    addEventListener: (
      name: string,
      handler: (event: { source: object; data: JsonObject }) => void,
    ) => listeners.set(name, handler),
  });
  runInContext(APP_SDK_SOURCE, context);
  return {
    messages,
    context,
    initialize: (value: JsonObject) =>
      listeners.get("message")?.({
        source: parent,
        data: { type: "desktop.init", value },
      }),
  };
}

test("SDK restores without saving, saves explicit changes, and exposes a copy", () => {
  const sdk = sdkHarness();
  sdk.initialize({ count: 4 });
  expect(sdk.messages).toEqual([]);
  expect(runInContext("app.state.count", sdk.context)).toBe(4);
  runInContext("app.state.count = 100", sdk.context);
  expect(runInContext("app.state.count", sdk.context)).toBe(4);
  runInContext("app.setState({count:5})", sdk.context);
  expect(JSON.stringify(sdk.messages)).toBe(
    JSON.stringify([{ type: "desktop.save", value: { count: 5 } }]),
  );
  sdk.initialize({ count: 8 });
  expect(sdk.messages).toHaveLength(1);
  expect(runInContext("app.state.count", sdk.context)).toBe(8);
});

test("SDK rejects early and oversized saves instead of silently losing data", () => {
  const sdk = sdkHarness();
  expect(() => runInContext("app.state={count:1}", sdk.context)).toThrow(
    "onReady",
  );
  sdk.initialize({ count: 0 });
  expect(() => runInContext("app.state={count:Infinity}", sdk.context)).toThrow(
    "finite",
  );
  expect(() =>
    runInContext("app.state={text:'x'.repeat(13000)}", sdk.context),
  ).toThrow("save limit");
  expect(sdk.messages).toHaveLength(0);
});

test("decoration is idempotent and templates contain valid inline JavaScript", () => {
  for (const kind of ["timer", "list", "tracker"] as const) {
    const app = templateApp(
      kind,
      `my-${kind}`,
      '</script><img src=x onerror="bad()">',
    );
    expect(validateAppHtml(app.html)).toEqual([]);
    expect(app.html.match(/id="desktop-app-sdk"/gu)).toHaveLength(1);
    expect(decorateAppHtml(app.html)).toBe(app.html);
    expect(app.stateSchema).toBe(1);
    expect(app.html).not.toContain("<img src=x");
  }
});

test("instant matching is narrow and configurations stay bounded", () => {
  expect(instantTemplate("Make a 5-minute tea timer")).toEqual({
    template: "timer",
    config: { seconds: 300 },
  });
  expect(instantTemplate("Make a timer that launches rockets")).toBeUndefined();
  expect(templateConfig("timer", { seconds: -3 })).toEqual({ seconds: 1 });
  expect(templateConfig("tracker", { step: -4, goal: 0 })).toEqual({
    label: "Progress",
    step: 1,
    goal: 1,
  });
});

test("common tools are immediate without invoking a model", async () => {
  const calls: string[] = [];
  const complete: Completion = async (role) => {
    calls.push(role);
    throw new Error("Unexpected model");
  };
  const app = await buildApp(
    complete,
    "A tea timer",
    [],
    new AbortController().signal,
    () => {},
    { appId: "tea-time" },
  );
  expect(app.template).toBe("timer");
  expect(app.id).toBe("tea-time");
  expect(calls).toEqual([]);
});

test("explicit revisions override planner IDs and pass only the selected prior source", async () => {
  const prior = templateApp("tracker", "counter");
  const calls: string[] = [];
  const complete: Completion = async (role, _system, input) => {
    calls.push(role);
    if (role === "default")
      return JSON.stringify({
        id: "wrong-id",
        title: "Counter",
        icon: "+",
        plan: "Add a red border.",
        kind: "revise",
      });
    expect(input).toContain(JSON.stringify(appSource(prior.html)));
    return '<html><body><button type="button">Count</button></body></html>';
  };
  const app = await buildApp(
    complete,
    "Add a red border",
    [prior],
    new AbortController().signal,
    () => {},
    { appId: "counter" },
  );
  expect(app.id).toBe("counter");
  expect(calls).toEqual(["default", "fast"]);
});

test("static syntax failure is caught and repair keeps the original identity", async () => {
  expect(validateAppHtml("<html><script>const = ;</script></html>")).toContain(
    "An inline JavaScript block has invalid syntax. Check quotes, brackets and declarations.",
  );
  const original = templateApp("tracker", "counter");
  const roles: string[] = [];
  const repaired = await repairApp(
    async (role, _system, input) => {
      roles.push(role);
      expect(input).toContain("button does not work");
      return '<html><body><button type="button">Fixed</button></body></html>';
    },
    original,
    ["button does not work"],
    new AbortController().signal,
  );
  expect(repaired.id).toBe(original.id);
  expect(roles).toEqual(["fast"]);
});

test("API origins are exact HTTPS permissions preserved in plans and app records", () => {
  const plan = {
    id: "weather",
    title: "Weather",
    icon: "☀",
    plan: "Fetch live weather",
    connectDomains: [
      "https://api.open-meteo.com",
      "https://api.open-meteo.com",
    ],
  };
  expect(readPlan(JSON.stringify(plan)).connectDomains).toEqual([
    "https://api.open-meteo.com",
  ]);
  expect(readApp({ ...plan, html: "<html></html>" })?.connectDomains).toEqual([
    "https://api.open-meteo.com",
  ]);
  for (const origin of [
    "*",
    "https://*.example.com",
    "http://api.example.com",
    "https://localhost",
    "https://127.0.0.1",
    "https://api.example.com/path",
    "https://api.example.com; script-src *",
    "https://user:secret@api.example.com",
  ]) {
    expect(() =>
      readPlan(JSON.stringify({ ...plan, connectDomains: [origin] })),
    ).toThrow();
  }
  expect(() =>
    readPlan(
      JSON.stringify({
        ...plan,
        connectDomains: Array.from(
          { length: 17 },
          (_, i) => `https://api${i}.example.com`,
        ),
      }),
    ),
  ).toThrow();
});

test("a revision preserves API access when the planner omits permissions, and explicit empty permissions remove it", async () => {
  const previous = {
    id: "weather",
    title: "Weather",
    icon: "☀",
    plan: "Live weather",
    html: "<html><body>Weather</body></html>",
    connectDomains: ["https://api.open-meteo.com"],
  };
  for (const clear of [false, true]) {
    const design: JsonObject = {
      id: previous.id,
      title: previous.title,
      plan: "Change the layout",
    };
    if (clear) design.connectDomains = [];
    const complete: Completion = async (role) =>
      role === "default" ? JSON.stringify(design) : previous.html;
    const app = await buildApp(
      complete,
      "Change the layout",
      [previous],
      new AbortController().signal,
      () => {},
      { appId: previous.id },
    );
    expect(app.connectDomains ?? []).toEqual(
      clear ? [] : previous.connectDomains,
    );
  }
});
