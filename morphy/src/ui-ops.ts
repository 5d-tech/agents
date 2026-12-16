// The canvas protocol: the operations morphy sends to its canvas scene as
// `custom` events named `ui`. The canvas (in the browser) and the server's
// copy of the screen (screen.ts) read and apply them with these functions,
// so the outline the model sees is what the person sees. This module runs in
// both places: it imports types only.

import type {
  AgentEvent,
  JsonObject,
  JsonValue,
} from "@portal-protocol/core/v1";

/** The compositions a screen can follow (see SYSTEM.md). */
export const PATTERNS = [
  "immersive",
  "editorial",
  "dashboard",
  "matrix",
  "gallery",
  "decision",
  "steps",
  "timeline",
  "poster",
  "split",
  "custom",
] as const;
export type Pattern = (typeof PATTERNS)[number];

/** Palettes and typefaces a screen or a section can take (`data-mood`). */
export const MOODS = [
  "default",
  "paper",
  "ink",
  "night",
  "forest",
  "sunset",
  "mono",
] as const;
export type Mood = (typeof MOODS)[number];

/** How a screen uses the stage. `bare` is the escape hatch: the whole
 * stage, no padding, and none of the design system's element styles. */
export const LAYOUTS = ["column", "wide", "narrow", "full", "bare"] as const;
export type Layout = (typeof LAYOUTS)[number];

/** What a screen is, besides its markup. */
export type ScreenFrame = {
  title: string;
  pattern: Pattern;
  mood: Mood;
  layout: Layout;
};

/** One change to the canvas. */
export type UiOp =
  /** A new screen: replaces the stage and starts a history entry. */
  | ({ op: "screen"; html: string } & ScreenFrame)
  /** The whole stage as it is now, to shorten replay. No history entry. */
  | ({ op: "snapshot"; html: string } & ScreenFrame)
  /** More of the screen that is being drawn: all of its markup so far. The
   * canvas adds what is new to what it shows. No history entry. */
  | { op: "part"; html: string }
  /** Sets the inside of the element with this id. */
  | { op: "fill"; target: string; html: string }
  /** Replaces the element with this id, itself included. */
  | { op: "replace"; target: string; html: string }
  /** Adds markup at the end of the element with this id. */
  | { op: "append"; target: string; html: string }
  /** Adds markup at the start of the element with this id. */
  | { op: "prepend"; target: string; html: string }
  /** Removes the element with this id. */
  | { op: "remove"; target: string }
  /** Sets the text of the element with this id: a number or a label. */
  | { op: "text"; target: string; text: string }
  /** Sets one attribute of the element with this id (`class`, `style`,
   * `value`, `checked`, …), or removes it when `value` is null. */
  | { op: "attr"; target: string; name: string; value: string | null }
  /** A short notice that fades away. Not part of the screen. */
  | { op: "toast"; text: string; tone?: "info" | "success" | "warning" };

/** The custom event name the canvas listens to. */
export const UI_EVENT = "ui";

/** An element ids can target: letters, digits, `-` and `_`. */
export const TARGET_ID = /^[A-Za-z][\w-]{0,63}$/;

/** An attribute name an `attr` change may set. */
const ATTRIBUTE_NAME = /^[A-Za-z][\w:.-]{0,63}$/;

/** Attributes an `attr` change may not set: the id the patches use, and the
 * image attributes the server fills in when it fetches an image (a new
 * image is new markup, with `replace`). */
const FIXED_ATTRIBUTES = new Set(["id", "src", "srcset", "data-src"]);

/** Why an `attr` change may not set `name`, or undefined when it may. */
export function attributeRefusal(name: string): string | undefined {
  if (!ATTRIBUTE_NAME.test(name)) return `"${name}" is not an attribute name.`;
  if (FIXED_ATTRIBUTES.has(name.toLowerCase()))
    return `The ${name} attribute cannot be patched; replace the element instead.`;
  return undefined;
}

/** Text as markup that shows it as it is. */
function escapeText(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

/** The parts of an element the operations use; a DOM element and a
 * node-html-parser element both have them. */
export interface UiElement {
  innerHTML: string;
  insertAdjacentHTML(
    position: "beforebegin" | "afterbegin" | "beforeend",
    html: string,
  ): void;
  remove(): void;
  querySelector(selector: string): UiElement | null;
  getAttribute(name: string): string | null;
  setAttribute(name: string, value: string): void;
  removeAttribute(name: string): void;
}

/** A placeholder region stops being one once something is put in it: its
 * `skeleton` class and the height it was given go, so what fills it is not
 * clipped to the placeholder's size. */
function settle(target: UiElement): void {
  const classes = target.getAttribute("class") ?? "";
  if (!/(^|\s)skeleton(\s|$)/.test(classes)) return;
  target.setAttribute(
    "class",
    classes
      .split(/\s+/)
      .filter((name) => name && name !== "skeleton")
      .join(" "),
  );
  const style = target.getAttribute("style");
  if (style)
    target.setAttribute(
      "style",
      style
        .split(";")
        .filter((rule) => !/^\s*(min-|max-)?height\s*:/i.test(rule))
        .join(";"),
    );
}

/** Where operations land, and what to do with the parts that are not markup. */
export interface UiStage {
  /** The stage element. */
  root: UiElement;
  /** Makes markup safe to insert (the canvas strips scripts and handlers). */
  clean(html: string): string;
  /** A new screen started (or a snapshot restored one). */
  onScreen(frame: ScreenFrame, isNew: boolean): void;
  onToast(text: string, tone: "info" | "success" | "warning"): void;
  /** An attribute changed: the canvas also sets what a control shows. */
  onAttr?(target: UiElement, name: string, value: string | null): void;
  /** Puts more of a screen on the stage (a `part`) by adding only what is
   * new; without it, the stage's markup is replaced. */
  onPart?(html: string): void;
}

/** The element with this id, inside the stage. */
export function findTarget(root: UiElement, id: string): UiElement | null {
  if (!TARGET_ID.test(id)) return null;
  return root.querySelector(`[id="${id}"]`);
}

/**
 * Applies operations in order. Returns the id of the first target that does
 * not exist, and applies nothing after it.
 */
export function applyUiOps(
  stage: UiStage,
  ops: readonly UiOp[],
): string | undefined {
  for (const op of ops) {
    switch (op.op) {
      case "screen":
      case "snapshot":
        stage.root.innerHTML = stage.clean(op.html);
        stage.onScreen(
          {
            title: op.title,
            pattern: op.pattern,
            mood: op.mood,
            layout: op.layout,
          },
          op.op === "screen",
        );
        break;
      case "part":
        if (stage.onPart) stage.onPart(stage.clean(op.html));
        else stage.root.innerHTML = stage.clean(op.html);
        break;
      case "toast":
        stage.onToast(op.text, op.tone ?? "info");
        break;
      default: {
        const target = findTarget(stage.root, op.target);
        if (!target) return op.target;
        if (op.op === "remove") target.remove();
        else if (op.op === "text") {
          settle(target);
          // As markup, so the server's copy and the canvas set it alike.
          target.innerHTML = escapeText(op.text);
        } else if (op.op === "attr") {
          if (op.value === null) target.removeAttribute(op.name);
          else target.setAttribute(op.name, op.value);
          stage.onAttr?.(target, op.name, op.value);
        } else if (op.op === "fill") {
          settle(target);
          target.innerHTML = stage.clean(op.html);
        } else if (op.op === "append") {
          settle(target);
          target.insertAdjacentHTML("beforeend", stage.clean(op.html));
        } else if (op.op === "prepend") {
          settle(target);
          target.insertAdjacentHTML("afterbegin", stage.clean(op.html));
        } else {
          target.insertAdjacentHTML("beforebegin", stage.clean(op.html));
          target.remove();
        }
      }
    }
  }
  return undefined;
}

/** The operations of one `ui` event, or none when it is not one. */
export function uiOpsOf(
  sceneId: string,
  payload: AgentEvent["payload"],
): UiOp[] {
  if (payload.type !== "custom" || payload.sceneId !== sceneId) return [];
  if (payload.name !== UI_EVENT) return [];
  return readOps(payload.data);
}

/** Reads the `ops` list the tools wrote. */
function readOps(data: JsonValue): UiOp[] {
  if (!isRecord(data)) return [];
  const ops = data.ops;
  if (!Array.isArray(ops)) return [];
  return ops.flatMap((op) => {
    const parsed = parseUiOp(op);
    return parsed ? [parsed] : [];
  });
}

/** One operation from JSON, or undefined when it is malformed. */
export function parseUiOp(value: JsonValue): UiOp | undefined {
  if (!isRecord(value)) return undefined;
  const text = (key: string) => readString(value[key]);
  const op = text("op");
  const html = text("html");
  const target = text("target");
  if ((op === "screen" || op === "snapshot") && html !== undefined)
    return {
      op,
      html,
      title: text("title") ?? "",
      pattern: oneOf(PATTERNS, text("pattern")) ?? "custom",
      mood: oneOf(MOODS, text("mood")) ?? "default",
      layout: oneOf(LAYOUTS, text("layout")) ?? "column",
    };
  if (op === "part" && html !== undefined) return { op, html };
  if (op === "toast" && text("text") !== undefined) {
    const tone = text("tone");
    return {
      op,
      text: text("text") ?? "",
      tone:
        tone === "success" || tone === "warning" || tone === "info"
          ? tone
          : undefined,
    };
  }
  if (op === "remove" && target !== undefined) return { op, target };
  if (op === "text" && target !== undefined && text("text") !== undefined)
    return { op, target, text: text("text") ?? "" };
  const name = text("name");
  if (
    op === "attr" &&
    target !== undefined &&
    name !== undefined &&
    !attributeRefusal(name) &&
    (value.value === null || text("value") !== undefined)
  )
    return {
      op,
      target,
      name,
      value: value.value === null ? null : (text("value") ?? ""),
    };
  if (
    (op === "fill" ||
      op === "replace" ||
      op === "append" ||
      op === "prepend") &&
    target !== undefined &&
    html !== undefined
  )
    return { op, target, html };
  return undefined;
}

/** The value when it is one of `options`. */
function oneOf<T extends string>(
  options: readonly T[],
  value: string | undefined,
): T | undefined {
  return options.find((option) => option === value);
}

export function isRecord(value: JsonValue | undefined): value is JsonObject {
  return (
    value !== null &&
    !Array.isArray(value) &&
    Object.prototype.toString.call(value) === "[object Object]"
  );
}

export function readString(value: JsonValue | undefined): string | undefined {
  return String(value) === value ? value : undefined;
}
