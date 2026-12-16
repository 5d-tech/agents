// Scripts on the canvas. The model may write `<script>` (classic or
// `type="module"`) in any screen or patch; the scene is already the sandbox.
// Markup inserted with innerHTML does not run its scripts, so the canvas
// re-creates each new one, which runs it. Scripts get one global, `morphy`:
//
//   await morphy.use("three")      a library morphy sent (see libraries.ts)
//   morphy.loop(element, frame)    calls frame(time) every animation frame
//                                  while `element` is on the page
//   morphy.action(name, value)     sends an action to the agent, like a
//                                  `data-action` button
//   morphy.open(url)               asks the person to open a link in a new
//                                  tab, like a click on `<a href>`
//
// While a reopened conversation replays, scripts wait: only the screen that
// is left at the end runs them.

import type { JsonValue } from "@portal-protocol/core/v1";
import { DATA_ID, dataText, parseData } from "../../src/app-data.ts";
import { isObject } from "./components.ts";
import { native } from "./screen-scope.ts";

/** How long `morphy.use` waits for a library that has not arrived. */
const LIBRARY_WAIT_MS = 30_000;

/** What a library exports: functions, classes, constants and namespaces. */
export interface Library {
  readonly [name: string]: LibraryMember;
}

type LibraryMember =
  | Library
  | readonly LibraryMember[]
  | ((...args: never[]) => void)
  | (abstract new (
      ...args: never[]
    ) => Library)
  | string
  | number
  | boolean
  | symbol
  | bigint
  | null
  | undefined;

/** The API scripts see as `window.morphy`. */
export type ScriptApi = {
  use(name: string): Promise<Library>;
  loop(element: Element, frame: (time: number) => void): void;
  action(name: string, value?: JsonValue): void;
  open(url: string): void;
  readonly data: JsonValue | undefined;
  save(data: JsonValue): void;
  onData(fn: (data: JsonValue) => void): void;
};

/** Where a screen's data goes when a script saves it. */
export type DataHost = {
  /** The stage: the screen's `#app-data` block is in it. */
  stage: Element;
  /** Keeps the data with the agent; the screen it was saved on. */
  save(data: JsonValue): void;
};

declare global {
  interface Window {
    morphy?: ScriptApi;
  }
}

/** The event a library dispatches when it has loaded:
 * `new CustomEvent("morphy-library", { detail: { name, library } })`. */
export const LIBRARY_LOADED = "morphy-library";

/** A library arriving in chunks. */
type Arriving = { count: number; parts: string[] };

const loaded = new Map<string, Library>();
const waiting = new Map<string, ((library: Library) => void)[]>();
const arriving = new Map<string, Arriving>();

/** Installs `window.morphy`. `send` delivers an action; `report` shows an
 * error from a script; `open` opens a link after the person agrees. */
export function installScriptApi(
  send: (name: string, value: JsonValue) => void,
  report: (message: string) => void,
  open: (url: string) => void,
  data: DataHost,
): void {
  const block = () => data.stage.querySelector(`#${DATA_ID}`);
  const read = () => parseData(block()?.textContent?.trim() ?? "");
  window.addEventListener(LIBRARY_LOADED, (event) => {
    if (!(event instanceof CustomEvent)) return;
    // The library's own code chose these values; the canvas passes them on.
    const detail = event.detail ?? {};
    const name = String(detail.name ?? "");
    const library: Library | undefined = detail.library;
    if (!name || !library) return;
    loaded.set(name, library);
    for (const resolve of waiting.get(name) ?? []) resolve(library);
    waiting.delete(name);
  });
  window.morphy = {
    use(name) {
      const library = loaded.get(name);
      if (library) return Promise.resolve(library);
      return new Promise((resolve, reject) => {
        waiting.set(name, [...(waiting.get(name) ?? []), resolve]);
        native.setTimeout(
          () =>
            loaded.has(name) ||
            reject(new Error(`the library "${name}" did not arrive`)),
          LIBRARY_WAIT_MS,
        );
      });
    },
    loop(element, frame) {
      const step = (time: number) => {
        if (!element.isConnected) return;
        try {
          frame(time);
        } catch (error) {
          report(error instanceof Error ? error.message : String(error));
          return;
        }
        native.requestAnimationFrame(step);
      };
      native.requestAnimationFrame(step);
    },
    action(name, value = null) {
      send(name, value);
    },
    open(url) {
      open(String(url));
    },
    get data() {
      return read();
    },
    save(value) {
      const element = block();
      if (!element) {
        report("morphy.save: this screen has no #app-data block");
        return;
      }
      const text = dataText(value);
      const shown = read();
      if (shown !== undefined && dataText(shown) === text) return;
      element.textContent = text;
      data.save(value);
    },
    onData(fn) {
      dataListeners.push(fn);
      const value = read();
      if (value !== undefined) fn(value);
    },
  };
  window.addEventListener("error", (event) => {
    // A browser warning, not a failure: a ResizeObserver callback changed
    // a size, and the rest of its notifications wait for the next frame.
    if (event.message.includes("ResizeObserver loop")) return;
    report(event.message);
  });
  window.addEventListener("unhandledrejection", (event) => {
    const reason: unknown = event.reason;
    report(reason instanceof Error ? reason.message : String(reason));
  });
}

/** The current screen's `onData` functions. */
let dataListeners: ((data: JsonValue) => void)[] = [];

/** Forgets the `onData` functions: a new screen's scripts add their own. */
export function endScreenData(): void {
  dataListeners = [];
}

/** Puts data the agent sent into the block under `root`, and, when `report`
 * is given, tells the scripts on the stage if it differs from what they
 * have. Returns false when there is no block. */
export function receiveData(
  root: Element,
  value: JsonValue,
  report?: (message: string) => void,
): boolean {
  const element = root.querySelector(`#${DATA_ID}`);
  if (!element) return false;
  // Compared as data: the designer may have written the JSON another way.
  const text = dataText(value);
  const shown = parseData(element.textContent?.trim() ?? "");
  if (shown !== undefined && dataText(shown) === text) return true;
  element.textContent = text;
  if (!report) return true;
  for (const fn of dataListeners) {
    try {
      fn(value);
    } catch (error) {
      report(error instanceof Error ? error.message : String(error));
    }
  }
  return true;
}

/** Adds one chunk of a library; a complete library runs as a script. */
export function receiveLibrary(data: JsonValue): void {
  if (!isObject(data)) return;
  const name = String(data.name ?? "");
  const index = Number(data.index);
  const count = Number(data.count);
  if (!name || loaded.has(name) || !Number.isInteger(index)) return;
  const library = arriving.get(name) ?? { count, parts: [] };
  library.parts[index] = String(data.data ?? "");
  arriving.set(name, library);
  if (library.parts.filter((part) => part !== undefined).length < count) return;
  arriving.delete(name);
  const script = document.createElement("script");
  script.textContent = library.parts.join("");
  document.head.append(script);
}

/** Runs the scripts under `root` that have not run yet. */
export function runScripts(root: Element): void {
  for (const old of root.querySelectorAll("script:not([data-ran])")) {
    const script = document.createElement("script");
    for (const attribute of old.attributes)
      script.setAttribute(attribute.name, attribute.value);
    script.setAttribute("data-ran", "");
    script.textContent = old.textContent;
    old.replaceWith(script);
  }
}

/** Marks every script under `root` as not run, so a screen shown again
 * runs its scripts again. */
export function resetScripts(root: Element): void {
  for (const script of root.querySelectorAll("script[data-ran]"))
    script.removeAttribute("data-ran");
}
