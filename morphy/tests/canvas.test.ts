// The canvas in a simulated browser (happy-dom): the shell from
// canvas/index.html, a fake `window.scene`, and scripted events. Checks that
// ui operations build the stage, that model markup is cleaned, that the rail
// shows the conversation, and what the canvas sends.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import type {
  AgentEvent,
  JsonValue,
  SceneStatus,
  SceneWindowApi,
} from "@portal-protocol/core/v1";

/** What the fake host recorded, and how to drive the canvas. */
type Host = {
  sent: { name: string; data: JsonValue }[];
  /** The URLs the canvas asked the app to open. */
  opened: string[];
  /** How the fake app answers the next `openLink`: null opens the link, a
   * code rejects with it. */
  linkAnswer: string | null;
  init(state: JsonValue): void;
  status(status: SceneStatus): void;
  event(payload: AgentEvent["payload"], extra?: Partial<AgentEvent>): void;
  replay(payload: AgentEvent["payload"]): void;
  /** A `fileAdded` message from the host. */
  fileAdded(path: string): void;
};

let host: Host;
let sequence = 0;

beforeAll(async () => {
  // Canvas scripts run, as in a browser.
  GlobalRegistrator.register({
    settings: { enableJavaScriptEvaluation: true },
  });
  const page = readFileSync(
    join(import.meta.dir, "../canvas/index.html"),
    "utf8",
  );
  const body = page.slice(page.indexOf("<body>") + 6, page.indexOf("<script>"));
  document.body.innerHTML = body;

  let onInit: (state: JsonValue) => void = () => {};
  let onStatus: (status: SceneStatus) => void = () => {};
  let onEvent: (event: AgentEvent, replay: boolean) => void = () => {};
  let onFileAdded: Parameters<SceneWindowApi["onFileAdded"]>[0] = () => {};
  const sent: Host["sent"] = [];
  const opened: string[] = [];
  const scene: SceneWindowApi = {
    onInit: (fn) => {
      onInit = fn;
    },
    onStatus: (fn) => {
      onStatus = fn;
    },
    onEvent: (fn) => {
      onEvent = fn;
    },
    onFileAdded: (fn) => {
      onFileAdded = fn;
    },
    onFileRemoved: () => {},
    // This host draws nothing over the scene: zero insets, and no change.
    hostContext: {
      ui: { safeAreaInsets: { top: 0, right: 0, bottom: 0, left: 0 } },
    },
    onHostContextChanged: () => {},
    send: async (name, data) => {
      sent.push({ name, data });
      return { sequence: 0 };
    },
    saveFile: async () => ({ name: "file" }),
    minimize: async () => {},
    openLink: async (url) => {
      opened.push(url);
      if (host.linkAnswer !== null) throw new Error(host.linkAnswer);
    },
  };
  window.scene = scene;
  await import("../canvas/src/main.ts");
  host = {
    sent,
    opened,
    linkAnswer: null,
    init: (state) => onInit(state),
    status: (status) => onStatus(status),
    event: (payload, extra = {}) => {
      sequence += 1;
      onEvent({ sessionId: "s", sequence, payload, ...extra }, false);
    },
    replay: (payload) => {
      sequence += 1;
      onEvent({ sessionId: "s", sequence, payload }, true);
    },
    fileAdded: (path) =>
      onFileAdded(
        { path, sha256: "0".repeat(64), size: 1, mimeType: "image/jpeg" },
        false,
      ),
  };
});

afterAll(async () => {
  await GlobalRegistrator.unregister();
});

/** Sends one ui event with these operations. */
function ui(ops: JsonValue) {
  host.event({ type: "custom", sceneId: "c1", name: "ui", data: { ops } });
}

function stage(): HTMLElement {
  const element = document.getElementById("stage");
  if (!element) throw new Error("no stage");
  return element;
}

describe("the canvas", () => {
  test("holds scripts during replay and runs the final screen's when live", () => {
    host.init({ suggestions: ["Plan a trip"] });
    host.status({ mode: "replay", busy: false, visible: true });
    host.replay({
      type: "custom",
      sceneId: "c1",
      name: "ui",
      data: {
        ops: [
          {
            op: "screen",
            title: "Old",
            html: '<p id="old"></p><script>document.getElementById("old").textContent = "ran"</script>',
          },
        ],
      },
    });
    host.replay({
      type: "custom",
      sceneId: "c1",
      name: "ui",
      data: {
        ops: [
          {
            op: "screen",
            title: "New",
            html: '<p id="new"></p><script>document.getElementById("new").textContent = "ran"</script>',
          },
        ],
      },
    });
    expect(stage().querySelector("#new")?.textContent).toBe("");
    host.status({ mode: "live", busy: false, visible: true });
    expect(stage().querySelector("#new")?.textContent).toBe("ran");
  });

  test("runs a script when its change arrives, and keeps the markup as it is", () => {
    ui([
      {
        op: "screen",
        title: "Trip",
        html: '<div id="x" data-note="kept"><m-stat label="Days" value="3"></m-stat><p id="out"></p><script>document.getElementById("out").textContent = "hello"</script></div>',
      },
    ]);
    expect(stage().querySelector("#out")?.textContent).toBe("hello");
    expect(stage().querySelector("#x")?.getAttribute("data-note")).toBe("kept");
    expect(stage().querySelector("m-stat .value")?.textContent).toBe("3");
    expect(document.getElementById("crumbs")?.textContent).toContain("Trip");
  });

  test("a script gets a library once all of its chunks have arrived", async () => {
    ui([
      {
        op: "screen",
        title: "Library",
        html: '<p id="lib"></p><script>morphy.use("demo").then((lib) => { document.getElementById("lib").textContent = lib.answer; })</script>',
      },
    ]);
    const source =
      'window.dispatchEvent(new CustomEvent("morphy-library", { detail: { name: "demo", library: { answer: "42" } } }));';
    host.event({
      type: "custom",
      sceneId: "c1",
      name: "library",
      data: { name: "demo", index: 0, count: 2, data: source.slice(0, 10) },
    });
    host.event({
      type: "custom",
      sceneId: "c1",
      name: "library",
      data: { name: "demo", index: 1, count: 2, data: source.slice(10) },
    });
    await Bun.sleep(0);
    expect(stage().querySelector("#lib")?.textContent).toBe("42");
  });

  test("a failing script shows an error with a way to ask for a fix", () => {
    ui([
      {
        op: "screen",
        title: "Broken",
        html: "<script>throw new Error('no renderer')</script>",
      },
    ]);
    const banner = document.getElementById("script-error");
    expect(banner?.hidden).toBe(false);
    expect(banner?.textContent).toContain("no renderer");
    expect(
      document.getElementById("script-error-fix")?.getAttribute("data-say"),
    ).toContain("no renderer");
  });

  test("patches by id", () => {
    ui([{ op: "screen", title: "Patch", html: '<div id="x"></div>' }]);
    ui([
      { op: "fill", target: "x", html: '<p id="p">one</p>' },
      { op: "append", target: "x", html: "<p>two</p>" },
    ]);
    expect(stage().querySelector("#x")?.textContent).toBe("onetwo");
    ui([{ op: "remove", target: "p" }]);
    expect(stage().querySelector("#x")?.textContent).toBe("two");
  });

  test("shows the conversation in the rail", () => {
    host.event({
      type: "messageEnd",
      turnId: "t1",
      messageId: "m1",
      content: [{ type: "text", text: "Here is **your plan**." }],
    });
    const messages = document.getElementById("messages");
    expect(messages?.querySelector(".msg.agent strong")?.textContent).toBe(
      "your plan",
    );
  });

  test("a button press sends the action with the fields around it", () => {
    ui([
      {
        op: "screen",
        title: "Search",
        html: '<div data-scope><input name="q" value="tea"><button id="go" data-action="search" data-value="1">Go</button></div>',
      },
    ]);
    host.sent.length = 0;
    stage().querySelector<HTMLElement>("#go")?.click();
    expect(host.sent).toEqual([
      {
        name: "action",
        data: {
          action: "search",
          fields: { q: "tea" },
          screen: "Search",
          value: "1",
        },
      },
    ]);
  });

  test("a suggestion pressed while the agent works is sent when it is free", () => {
    ui([
      {
        op: "screen",
        title: "Next",
        html: '<button id="cheaper" data-say="Make it cheaper">Cheaper</button>',
      },
    ]);
    host.sent.length = 0;
    host.status({ mode: "live", busy: true, visible: true });
    stage().querySelector<HTMLElement>("#cheaper")?.click();
    expect(host.sent).toEqual([]);
    host.status({ mode: "live", busy: false, visible: true });
    expect(host.sent).toEqual([
      { name: "say", data: { text: "Make it cheaper" } },
    ]);
  });

  test("tries a file that does not load again, then hides it, and loads it again when the file is added", () => {
    ui([
      {
        op: "screen",
        title: "Photo",
        html: '<img id="photo" src="files/images/abc.jpg" alt="A photo">',
      },
    ]);
    const img = () => stage().querySelector("#photo");
    // The host may not have the file yet: it is tried again a few times,
    // shown as loading, before it is hidden.
    img()?.dispatchEvent(new Event("error"));
    expect(img()?.hasAttribute("data-loading")).toBe(true);
    expect(img()?.hasAttribute("data-missing")).toBe(false);
    for (let i = 0; i < 4; i += 1) img()?.dispatchEvent(new Event("error"));
    expect(img()?.hasAttribute("data-missing")).toBe(true);
    expect(img()?.hasAttribute("data-loading")).toBe(false);
    // happy-dom loads nothing: each new load of the image fails at once.
    let loads = 0;
    const count = () => {
      loads += 1;
    };
    stage().addEventListener("error", count, true);
    host.fileAdded("images/other.jpg");
    expect(loads).toBe(0);
    host.fileAdded("images/abc.jpg");
    stage().removeEventListener("error", count, true);
    expect(loads).toBe(1);
    expect(img()?.getAttribute("src")).toBe("files/images/abc.jpg");
  });

  test("a screen's mood and layout reach the stage, and bare drops the design system", () => {
    ui([
      {
        op: "screen",
        title: "Night",
        pattern: "poster",
        mood: "night",
        layout: "bare",
        html: '<div id="mine"><style>#mine{color:red}</style>Hello</div>',
      },
    ]);
    expect(stage().dataset.mood).toBe("night");
    expect(stage().dataset.layout).toBe("bare");
    expect(stage().dataset.pattern).toBe("poster");
    expect(document.getElementById("stage-wrap")?.dataset.mood).toBe("night");
    expect(stage().querySelector("#mine style")).not.toBeNull();
  });

  test("ticks and typing go out as state a moment after the last change", async () => {
    host.status({ mode: "live", busy: false, visible: true });
    ui([
      {
        op: "screen",
        title: "Checklist",
        html: '<input type="checkbox" id="c1"><input type="checkbox"><input id="note"><input type="password" id="secret">',
      },
    ]);
    host.sent.length = 0;
    const box = stage().querySelector<HTMLInputElement>("#c1");
    const note = stage().querySelector<HTMLInputElement>("#note");
    if (!box || !note) throw new Error("no fields");
    box.checked = true;
    box.dispatchEvent(new Event("change", { bubbles: true }));
    note.value = "oily by noon";
    note.dispatchEvent(new Event("input", { bubbles: true }));
    expect(host.sent).toEqual([]);

    await Bun.sleep(1_100);
    expect(host.sent).toEqual([
      {
        name: "state",
        data: {
          screen: "Checklist",
          fields: [
            { index: 0, kind: "input:checkbox", id: "c1", checked: true },
            { index: 1, kind: "input:checkbox", checked: false },
            { index: 2, kind: "input:text", id: "note", value: "oily by noon" },
          ],
        },
      },
    ]);
    // The markup keeps the values, for the screen history.
    expect(box.hasAttribute("checked")).toBe(true);
  });

  test("puts back field values from the log, only onto their own screen", () => {
    const echo = (screen: string) =>
      host.event({
        type: "echoCommand",
        command: {
          type: "custom",
          turnId: crypto.randomUUID(),
          sceneId: "c1",
          name: "state",
          data: {
            screen,
            fields: [
              { index: 0, kind: "input:checkbox", id: "c1", checked: true },
              { index: 1, kind: "input:text", value: "kept" },
            ],
          },
        },
      });
    ui([
      {
        op: "screen",
        title: "Checklist",
        html: '<input type="checkbox" id="c1"><input>',
      },
    ]);
    echo("Another screen");
    expect(stage().querySelector<HTMLInputElement>("#c1")?.checked).toBe(false);
    echo("Checklist");
    expect(stage().querySelector<HTMLInputElement>("#c1")?.checked).toBe(true);
    expect(stage().querySelectorAll("input")[1]?.getAttribute("value")).toBe(
      "kept",
    );
  });

  test("inputs queued while the agent works all go out, in order", () => {
    ui([
      {
        op: "screen",
        title: "Queue",
        html: '<button id="one" data-say="First">1</button><button id="two" data-say="Second">2</button>',
      },
    ]);
    host.sent.length = 0;
    host.status({ mode: "live", busy: true, visible: true });
    stage().querySelector<HTMLElement>("#one")?.click();
    stage().querySelector<HTMLElement>("#two")?.click();
    expect(host.sent).toEqual([]);
    // Each free moment delivers one; the agent is busy again after it.
    host.status({ mode: "live", busy: false, visible: true });
    host.status({ mode: "live", busy: true, visible: true });
    host.status({ mode: "live", busy: false, visible: true });
    expect(host.sent).toEqual([
      { name: "say", data: { text: "First" } },
      { name: "say", data: { text: "Second" } },
    ]);
  });

  test("a filled skeleton stops being one, and product images lose the model's sizes", () => {
    ui([
      {
        op: "screen",
        title: "Bikes",
        html: '<div id="cards" class="grid-3 skeleton" style="height:220px;border:1px solid red"></div>',
      },
    ]);
    ui([
      {
        op: "fill",
        target: "cards",
        html: '<div class="card"><img class="product" width="120" style="max-height:110px;width:140px;border-radius:4px" alt="Bike"></div>',
      },
    ]);
    const cards = stage().querySelector("#cards");
    expect(cards?.getAttribute("class")).toBe("grid-3");
    expect(cards?.getAttribute("style")).toBe("border:1px solid red");
    const img = stage().querySelector("img.product");
    expect(img?.getAttribute("width")).toBeNull();
    expect(img?.getAttribute("style")).toBe("border-radius:4px");
  });

  test("'Give me more ideas' deals others, one of each kind, without asking the agent", () => {
    const pool = ["App A", "Look A", "Task A", "App B", "Look B", "Task B"];
    host.init({ suggestions: pool, saved: [] });
    const shown = () =>
      [...stage().querySelectorAll(".welcome-ideas [data-say]")].map(
        (card) => card.getAttribute("data-say") ?? "",
      );
    const before = shown();
    expect(before).toHaveLength(3);
    host.sent.length = 0;
    stage().querySelector<HTMLElement>(".more-ideas")?.click();
    const after = shown();
    expect(after).toHaveLength(3);
    // Two of each kind: the other one of each comes up.
    for (const idea of after) expect(before).not.toContain(idea);
    expect(after.map((idea) => idea.split(" ")[0])).toEqual([
      "App",
      "Look",
      "Task",
    ]);
    expect(host.sent).toEqual([]);
  });
});

describe("links on the canvas", () => {
  /** The texts of the toasts on screen. */
  const toastTexts = () =>
    [...(document.getElementById("toasts")?.children ?? [])].map(
      (element) => element.textContent,
    );

  /** Clicks the element with this id and lets a rejection settle. */
  async function click(id: string): Promise<boolean> {
    const element = document.getElementById(id);
    if (!element) throw new Error(`no #${id}`);
    const event = new MouseEvent("click", { bubbles: true, cancelable: true });
    element.dispatchEvent(event);
    await Bun.sleep(0);
    return event.defaultPrevented;
  }

  test("a click on an https link asks the app to open it, and stays on the canvas", async () => {
    host.status({ mode: "live", busy: false, visible: true });
    ui([
      {
        op: "screen",
        title: "Bike",
        html: '<a id="buy" class="btn" href="https://shop.example.com/bikes/2">Buy on shop.example.com</a><a id="act" href="https://shop.example.com/x" data-action="pick">Pick</a><a id="here" href="#specs">Specs</a><p id="specs"></p>',
      },
    ]);
    host.opened.length = 0;
    host.sent.length = 0;
    expect(await click("buy")).toBe(true);
    expect(host.opened).toEqual(["https://shop.example.com/bikes/2"]);
    // A link that is also an action is input, not a link.
    await click("act");
    expect(host.opened).toHaveLength(1);
    expect(host.sent.map((input) => input.name)).toEqual(["action"]);
    // An anchor in the page is left to the browser.
    expect(await click("here")).toBe(false);
    expect(host.opened).toHaveLength(1);
  });

  test("a link the app cannot open is refused on the canvas, with a reason", async () => {
    ui([
      {
        op: "screen",
        title: "Bad links",
        html: '<a id="rel" href="details">Details</a><a id="plain" href="http://shop.example.com">Shop</a>',
      },
    ]);
    host.opened.length = 0;
    await click("rel");
    await click("plain");
    expect(host.opened).toEqual([]);
    expect(toastTexts()).toContain("This link cannot be opened.");
  });

  test("a decline says nothing; the app's refusal is explained", async () => {
    ui([
      {
        op: "screen",
        title: "Answers",
        html: '<a id="go" href="https://shop.example.com/">Shop</a>',
      },
    ]);
    const before = toastTexts().length;
    host.linkAnswer = "declined";
    await click("go");
    expect(toastTexts()).toHaveLength(before);
    host.linkAnswer = "unsupported-host";
    await click("go");
    expect(toastTexts().at(-1)).toBe(
      "This app cannot open links. The address is https://shop.example.com/",
    );
    host.linkAnswer = null;
  });

  test("a script opens a link with morphy.open", async () => {
    host.opened.length = 0;
    window.morphy?.open("https://docs.example.com/guide");
    await Bun.sleep(0);
    expect(host.opened).toEqual(["https://docs.example.com/guide"]);
  });

  test("links in a chat reply open the same way, and one that cannot open is text", async () => {
    host.event({
      type: "messageEnd",
      turnId: "t9",
      messageId: "m9",
      content: [
        {
          type: "text",
          text: "See [the guide](https://docs.example.com/guide) and [this](http://old.example.com).",
        },
      ],
    });
    const links = [
      ...(document
        .getElementById("messages")
        ?.querySelectorAll(".msg.agent a") ?? []),
    ].slice(-2);
    expect(links.map((link) => link.getAttribute("href"))).toEqual([
      "https://docs.example.com/guide",
      null,
    ]);
  });

  test("after the app blocks links, the canvas stops asking", async () => {
    ui([
      {
        op: "screen",
        title: "Blocked",
        html: '<a id="go" href="https://shop.example.com/">Shop</a>',
      },
    ]);
    host.opened.length = 0;
    host.linkAnswer = "blocked";
    await click("go");
    await click("go");
    expect(host.opened).toHaveLength(1);
    expect(toastTexts().at(-1)).toBe("This canvas can no longer open links.");
    host.linkAnswer = null;
  });
});

describe("what a screen's scripts leave behind", () => {
  /** How many times a script counted `name`, on `document.body`. */
  const count = (name: string) => Number(document.body.dataset[name] ?? 0);
  /** A script that adds 1 to the counter `name` on `document.body`. */
  const bump = (name: string) =>
    `document.body.dataset.${name} = Number(document.body.dataset.${name} || 0) + 1`;
  const banner = () => document.getElementById("script-error");

  test("a window listener of an earlier screen does not run on the next one", () => {
    host.status({ mode: "live", busy: false, visible: true });
    document.getElementById("script-error-close")?.click();
    ui([
      {
        op: "screen",
        title: "Board",
        html: `<div id="viewport"></div><script>
          window.addEventListener("resize", () => {
            ${bump("resized")};
            document.getElementById("viewport").getBoundingClientRect();
          });
          document.addEventListener("keydown", () => { ${bump("keyed")} });
        </script>`,
      },
    ]);
    window.dispatchEvent(new Event("resize"));
    document.dispatchEvent(new KeyboardEvent("keydown"));
    expect([count("resized"), count("keyed")]).toEqual([1, 1]);

    ui([{ op: "screen", title: "Shop", html: "<p>Buy</p>" }]);
    window.dispatchEvent(new Event("resize"));
    document.dispatchEvent(new KeyboardEvent("keydown"));
    expect([count("resized"), count("keyed")]).toEqual([1, 1]);
    expect(banner()?.hidden).toBe(true);
  });

  test("a handler, a body listener and an observer of an earlier screen stop", async () => {
    host.status({ mode: "live", busy: false, visible: true });
    document.getElementById("script-error-close")?.click();
    ui([
      {
        op: "screen",
        title: "Board",
        html: `<div id="arrows"></div><script>
          window.onresize = () => { ${bump("handled")} };
          document.body.addEventListener("pointermove", () => { ${bump("moved")} });
          new MutationObserver(() => {
            ${bump("observed")};
            document.getElementById("arrows").getBoundingClientRect();
          }).observe(document.body, { attributeFilter: ["data-poke"] });
        </script>`,
      },
    ]);
    window.dispatchEvent(new Event("resize"));
    document.body.dispatchEvent(new Event("pointermove"));
    document.body.setAttribute("data-poke", "1");
    await Bun.sleep(0);
    expect([count("handled"), count("moved"), count("observed")]).toEqual([
      1, 1, 1,
    ]);

    ui([{ op: "screen", title: "Shop", html: "<p>Buy</p>" }]);
    await Bun.sleep(0);
    const seen = count("observed");
    window.dispatchEvent(new Event("resize"));
    document.body.dispatchEvent(new Event("pointermove"));
    document.body.setAttribute("data-poke", "2");
    await Bun.sleep(0);
    expect([count("handled"), count("moved"), count("observed")]).toEqual([
      1,
      1,
      seen,
    ]);
    expect(banner()?.hidden).toBe(true);
  });

  test("a listener stays while patches change its own screen", () => {
    host.status({ mode: "live", busy: false, visible: true });
    ui([
      {
        op: "screen",
        title: "Live",
        html: `<div id="box"></div><script>
          window.addEventListener("resize", () => { ${bump("patched")} });
        </script>`,
      },
    ]);
    ui([{ op: "fill", target: "box", html: "<p>more</p>" }]);
    window.dispatchEvent(new Event("resize"));
    expect(count("patched")).toBe(1);
  });

  test("an interval and a timeout of an earlier screen stop", async () => {
    host.status({ mode: "live", busy: false, visible: true });
    ui([
      {
        op: "screen",
        title: "Clock",
        html: `<script>
          setInterval(() => { ${bump("ticked")} }, 5);
          setTimeout(() => { ${bump("timedOut")} }, 40);
        </script>`,
      },
    ]);
    await Bun.sleep(20);
    const ticks = count("ticked");
    expect(ticks).toBeGreaterThan(0);
    ui([{ op: "screen", title: "Next", html: "<p>next</p>" }]);
    await Bun.sleep(60);
    expect(count("ticked")).toBe(ticks);
    expect(count("timedOut")).toBe(0);
  });

  test("the canvas's own timers keep running across screens", async () => {
    // The busy look waits 300 ms on a canvas timer; a new screen in between
    // must not cancel it.
    host.status({ mode: "live", busy: true, visible: true });
    ui([{ op: "screen", title: "Working", html: "<p>working</p>" }]);
    await Bun.sleep(350);
    expect(
      document.getElementById("shell")?.classList.contains("is-busy"),
    ).toBe(true);
    host.status({ mode: "live", busy: false, visible: true });
  });
});

describe("small changes", () => {
  test("text and attr change one value, and a control shows the new value", () => {
    host.status({ mode: "live", busy: false, visible: true });
    ui([
      {
        op: "screen",
        title: "Weather",
        html: '<p>Now <span id="temp">65°</span></p><input id="units" value="F"><input id="alerts" type="checkbox">',
      },
    ]);
    const units = stage().querySelector<HTMLInputElement>("#units");
    if (units) units.value = "K";
    ui([
      { op: "text", target: "temp", text: "66° <warm>" },
      { op: "attr", target: "units", name: "value", value: "C" },
      { op: "attr", target: "alerts", name: "checked", value: "" },
    ]);
    expect(stage().querySelector("#temp")?.textContent).toBe("66° <warm>");
    expect(units?.value).toBe("C");
    expect(stage().querySelector<HTMLInputElement>("#alerts")?.checked).toBe(
      true,
    );
    ui([{ op: "attr", target: "alerts", name: "checked", value: null }]);
    expect(stage().querySelector<HTMLInputElement>("#alerts")?.checked).toBe(
      false,
    );
  });

  test("a snapshot leaves the live screen as it is, and rebuilds it in replay", () => {
    host.status({ mode: "live", busy: false, visible: true });
    ui([{ op: "screen", title: "Board", html: '<p id="kept">live</p>' }]);
    const kept = stage().querySelector("#kept");
    ui([
      {
        op: "snapshot",
        title: "Board",
        pattern: "custom",
        mood: "default",
        layout: "column",
        html: '<p id="kept">snapshot</p>',
      },
    ]);
    // The same element: nothing on the stage was redrawn.
    expect(stage().querySelector("#kept")).toBe(kept);
    expect(kept?.textContent).toBe("live");

    host.replay({
      type: "custom",
      sceneId: "c1",
      name: "ui",
      data: {
        ops: [
          {
            op: "snapshot",
            title: "Board",
            pattern: "custom",
            mood: "default",
            layout: "column",
            html: '<p id="kept">snapshot</p>',
          },
        ],
      },
    });
    expect(stage().querySelector("#kept")?.textContent).toBe("snapshot");
  });
});
