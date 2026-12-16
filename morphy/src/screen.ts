// The server's copy of what the canvas shows. It applies the same operations
// as the canvas (ui-ops.ts), so it can refuse a patch to an element that does
// not exist, and describe the current screen to the model in a few lines.
// It also holds what the person typed and ticked (fields.ts).

import { type HTMLElement, parse } from "node-html-parser";
import type { AgentEvent, JsonValue } from "@portal-protocol/core/v1";
import { DATA_ID, dataText, parseData } from "./app-data.ts";
import {
  applyFieldState,
  checkable,
  FIELD_SELECTOR,
  type FieldControl,
  type FieldValue,
  fieldKind,
  keptKind,
  parseFieldState,
  STATE_INPUT,
} from "./fields.ts";
import {
  applyUiOps,
  type ScreenFrame,
  type UiElement,
  type UiOp,
  uiOpsOf,
} from "./ui-ops.ts";

/** Outline lines beyond this are summarized, to keep the prompt small. */
const OUTLINE_MAX_LINES = 40;
/** How much of an element's text the outline quotes. */
const OUTLINE_TEXT_CHARS = 60;
/** Filled-in fields the outline lists. */
const OUTLINE_MAX_FIELDS = 30;

/** One element of a parsed document, as the operations use it. */
function asUiElement(element: HTMLElement): UiElement {
  return {
    get innerHTML() {
      return element.innerHTML;
    },
    set innerHTML(html: string) {
      element.innerHTML = html;
    },
    insertAdjacentHTML: (position, html) =>
      element.insertAdjacentHTML(position, html),
    remove: () => {
      element.remove();
    },
    querySelector: (selector) => {
      const found = element.querySelector(selector);
      return found ? asUiElement(found) : null;
    },
    getAttribute: (name) => element.getAttribute(name) ?? null,
    setAttribute: (name, value) => {
      element.setAttribute(name, value);
    },
    removeAttribute: (name) => {
      element.removeAttribute(name);
    },
  };
}

/** One field of a parsed document, as fields.ts uses it. */
function asFieldControl(element: HTMLElement): FieldControl {
  const kind = fieldKind(element.tagName, element.getAttribute("type") ?? null);
  return {
    kind,
    id: element.getAttribute("id") ?? "",
    kept: keptKind(kind),
    check(on) {
      if (on) element.setAttribute("checked", "");
      else element.removeAttribute("checked");
    },
    fill(value) {
      if (kind === "textarea") element.innerHTML = escapeText(value);
      else if (kind === "select")
        for (const option of element.querySelectorAll("option")) {
          const optionValue =
            option.getAttribute("value") ?? option.textContent.trim();
          if (optionValue === value) option.setAttribute("selected", "");
          else option.removeAttribute("selected");
        }
      else element.setAttribute("value", value);
    },
  };
}

function escapeText(text: string): string {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;");
}

/** What the canvas shows: the current screen and its title. */
export class Screen {
  readonly #stage: HTMLElement;
  /** The current screen's title, pattern, mood and layout. */
  frame: ScreenFrame = {
    title: "",
    pattern: "custom",
    mood: "default",
    layout: "column",
  };
  /** The pattern of the screen before this one. */
  previousPattern: ScreenFrame["pattern"] | undefined;
  /** Operations since the last full screen or snapshot. */
  opsSinceSnapshot = 0;

  constructor() {
    const document = parse('<main id="stage"></main>');
    const stage = document.querySelector("#stage");
    if (!stage) throw new Error("the screen has no stage");
    this.#stage = stage;
  }

  /** The stage's markup. */
  get html(): string {
    return this.#stage.innerHTML;
  }

  /** A screen with this markup and frame: one saved in a checkpoint. */
  static restore(html: string, frame: ScreenFrame): Screen {
    const screen = new Screen();
    screen.#stage.innerHTML = html;
    screen.frame = {
      title: frame.title,
      pattern: frame.pattern,
      mood: frame.mood,
      layout: frame.layout,
    };
    return screen;
  }

  /** An independent copy, to try operations on before they are sent. */
  copy(): Screen {
    const copy = new Screen();
    copy.#stage.innerHTML = this.html;
    copy.frame = { ...this.frame };
    copy.previousPattern = this.previousPattern;
    copy.opsSinceSnapshot = this.opsSinceSnapshot;
    return copy;
  }

  /**
   * Applies operations, as the canvas will. Returns the id of the first
   * target that does not exist; then nothing after it was applied.
   */
  apply(ops: readonly UiOp[]): string | undefined {
    const missing = applyUiOps(
      {
        root: asUiElement(this.#stage),
        clean: (html) => html,
        onScreen: (frame, isNew) => {
          if (isNew) this.previousPattern = this.frame.pattern;
          this.frame = frame;
          this.opsSinceSnapshot = 0;
        },
        onToast: () => {},
      },
      ops,
    );
    if (!missing) this.opsSinceSnapshot += ops.length;
    return missing;
  }

  /** The screen's data (app-data.ts), or undefined when it keeps none. */
  get data(): JsonValue | undefined {
    const element = this.#stage.querySelector(`#${DATA_ID}`);
    return element ? parseData(element.textContent.trim()) : undefined;
  }

  /** Replaces the screen's data. False when the screen keeps none. */
  setData(value: JsonValue): boolean {
    const element = this.#stage.querySelector(`#${DATA_ID}`);
    if (!element) return false;
    element.set_content(dataText(value));
    return true;
  }

  /** Puts the person's field values into the screen. Returns how many
   * applied. */
  applyFields(fields: readonly FieldValue[]): number {
    return applyFieldState(
      this.#stage.querySelectorAll(FIELD_SELECTOR).map(asFieldControl),
      fields,
    );
  }

  /** The fields the person has filled in or ticked, one line each. */
  #filledFields(): string[] {
    return this.#stage
      .querySelectorAll(FIELD_SELECTOR)
      .flatMap((element, index) => {
        const kind = fieldKind(
          element.tagName,
          element.getAttribute("type") ?? null,
        );
        if (!keptKind(kind)) return [];
        const name =
          (element.getAttribute("id") && `#${element.getAttribute("id")}`) ||
          (element.getAttribute("name") &&
            `[name=${element.getAttribute("name")}]`) ||
          `field ${index + 1}`;
        if (checkable(kind))
          return element.hasAttribute("checked")
            ? [
                `${name} (${kind.slice(6)}${element.getAttribute("value") ? ` "${element.getAttribute("value")}"` : ""}) ticked`,
              ]
            : [];
        const value =
          kind === "textarea"
            ? element.textContent
            : kind === "select"
              ? (element.querySelector("option[selected]")?.textContent ?? "")
              : (element.getAttribute("value") ?? "");
        return value.trim()
          ? [`${name}: "${value.trim().slice(0, OUTLINE_TEXT_CHARS)}"`]
          : [];
      });
  }

  /** A few lines that describe the screen: its title, every element with
   * an id with the start of its text, and the fields the person filled. */
  outline(): string {
    if (!this.frame.title && !this.html.trim()) return "The canvas is empty.";
    const lines: string[] = [];
    const walk = (element: HTMLElement, depth: number) => {
      for (const child of element.childNodes) {
        // Scripts are not content; the data block is shown on its own.
        if (!isElement(child) || child.tagName === "SCRIPT") continue;
        const id = child.getAttribute("id");
        if (id) {
          const text = child.textContent.replace(/\s+/g, " ").trim();
          const quote =
            text.length > OUTLINE_TEXT_CHARS
              ? `${text.slice(0, OUTLINE_TEXT_CHARS)}…`
              : text;
          lines.push(
            `${"  ".repeat(depth)}#${id} <${child.tagName.toLowerCase()}>${quote ? ` "${quote}"` : ""}`,
          );
          walk(child, depth + 1);
        } else {
          walk(child, depth);
        }
      }
    };
    walk(this.#stage, 0);
    const shown = lines.slice(0, OUTLINE_MAX_LINES);
    if (lines.length > shown.length)
      shown.push(`… and ${lines.length - shown.length} more elements with ids`);
    const filled = this.#filledFields();
    const listed = filled.slice(0, OUTLINE_MAX_FIELDS);
    if (filled.length > listed.length)
      listed.push(`… and ${filled.length - listed.length} more`);
    return [
      `The canvas shows the screen "${this.frame.title}" (pattern ${this.frame.pattern}, mood ${this.frame.mood}, layout ${this.frame.layout}).`,
      shown.length > 0
        ? `Elements you can patch:\n${shown.join("\n")}`
        : "No element on it has an id yet.",
      ...(listed.length > 0
        ? [`What the person has entered on it:\n${listed.join("\n")}`]
        : []),
    ].join("\n");
  }
}

function isElement(
  node: HTMLElement["childNodes"][number],
): node is HTMLElement {
  return node.nodeType === 1;
}

/** The screen as the log left it: the `ui` events after the scene's
 * installation, and the canvas's field values, applied in order, on top of
 * `base` (a checkpoint's screen, when `history` starts after one). */
export function screenFromHistory(
  history: readonly AgentEvent[],
  sceneId: string | undefined,
  base: Screen = new Screen(),
): Screen {
  const screen = base;
  if (!sceneId) return screen;
  for (const event of history) {
    screen.apply(uiOpsOf(sceneId, event.payload));
    const state = stateOf(sceneId, event);
    if (state && state.screen === screen.frame.title)
      screen.applyFields(state.fields);
  }
  return screen;
}

/** The field values a `state` input's echo carries, for this scene. */
function stateOf(sceneId: string, event: AgentEvent) {
  const payload = event.payload;
  if (payload.type !== "echoCommand") return undefined;
  const command = payload.command;
  if (
    command.type !== "custom" ||
    command.sceneId !== sceneId ||
    command.name !== STATE_INPUT
  )
    return undefined;
  return parseFieldState(command.data);
}

/** The kinds of elements a later change replaces, which a drawn screen
 * gives an id when the designer did not. */
const REGIONS =
  "section, article, aside, header, footer, nav, figure, form, table, ul, ol, li, tr";

/** Markup with an id on each region that has none (`section-1`, `li-4`),
 * so the designer can change it later by id. Ids are counted in the order
 * of the markup, so a screen that grows as it is written keeps them. */
export function withRegionIds(html: string): string {
  const root = parse(html);
  const regions = root.querySelectorAll(REGIONS);
  if (regions.every((region) => region.getAttribute("id"))) return html;
  const taken = new Set(
    root.querySelectorAll("[id]").map((element) => element.getAttribute("id")),
  );
  const counts = new Map<string, number>();
  for (const region of regions) {
    if (region.getAttribute("id")) continue;
    const tag = region.tagName.toLowerCase();
    let id: string;
    do {
      const count = (counts.get(tag) ?? 0) + 1;
      counts.set(tag, count);
      id = `${tag}-${count}`;
    } while (taken.has(id));
    taken.add(id);
    region.setAttribute("id", id);
  }
  return root.toString();
}
