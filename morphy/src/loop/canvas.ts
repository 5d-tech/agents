// The canvas as a scene-loop module: the screen each chat shows, what the
// designer draws on it, and what the person does there.
//
//   - State, per chat: the screen (screen.ts) and the operations since the
//     last whole screen. The view `canvas.op` sends them to the canvas, one
//     per key, so a reloaded canvas gets only the current screen.
//   - The model's tools: `draw` (the designer, in a task), `patch` and
//     `toast`. It reads the screen's outline from the `screen` view.
//   - The canvas's input: `say` and `action` are turns; `state` (what the
//     person typed) and `data` (what the screen's app keeps, app-data.ts)
//     are code, with no model. The model reads the data from the `data` view
//     and changes it with the same `data` event, without a redraw.
//   - The designer's task changes nothing itself: it emits `part` as the
//     screen streams in, then `put` with the finished screen and its images
//     published, or `failed`.
//
// The work itself (the screen, its operations, the designer, images) is
// Morphy's libraries in ../; this file only gives them state and events.

import { defineModule, type Loop } from "@5d-tech/scene-loop";
import { type JsonValue, parseJsonText } from "@portal-protocol/core/v1";
import { Type } from "typebox";
import { DATA_MAX_BYTES, parseData } from "../app-data.ts";
import type { Designer, DesignFrame, DesignPart } from "../designer.ts";
import { type FieldState, parseFieldState } from "../fields.ts";
import {
  type Fetched,
  type ImageFetcher,
  prepareImages,
  startImageFetches,
  withImageUrls,
  withPendingImages,
} from "../images.ts";
import { Screen, withRegionIds } from "../screen.ts";
import {
  attributeRefusal,
  isRecord,
  parseUiOp,
  readString,
  TARGET_ID,
  type UiOp,
} from "../ui-ops.ts";

/** The canvas's view: one operation per key. */
export const OPS_VIEW = "op";
/** The cue a toast is: not part of the screen, and never replayed. */
export const TOAST_CUE = "canvas.toast";
/** After this many operations, the view starts again from a snapshot. */
const SNAPSHOT_AFTER = 25;

export type CanvasOptions = {
  /** Writes screens from the model's briefs; without one, `draw` fails. */
  designer: Designer | undefined;
  /** Fetches images (tests pass a fake). */
  fetcher?: ImageFetcher;
  /** An event raised with each screen once it is finished or patched
   * (`{ title, pattern, mood, layout, html }`): `saved.save`, say. */
  onScreen?: string;
};

/** One chat's canvas. */
type Chat = {
  screen: Screen;
  /** The operations since the last whole screen, by key. */
  ops: Map<number, UiOp>;
  /** The last key used. Keys only grow, so the canvas applies each once. */
  key: number;
  /** The title being drawn, while the designer works. */
  drawing: string | undefined;
  /** Whether the drawing's first part is on the canvas yet. */
  started: boolean;
  /** Images published to this chat, by id: their session file paths. */
  published: Map<string, string>;
  /** What the person last typed and ticked, for the canvas to put back. */
  fields: FieldState | undefined;
};

const PatchOp = Type.Object({
  op: Type.Union([
    Type.Literal("text"),
    Type.Literal("attr"),
    Type.Literal("fill"),
    Type.Literal("replace"),
    Type.Literal("append"),
    Type.Literal("prepend"),
    Type.Literal("remove"),
  ]),
  target: Type.String({ description: "An element id on the screen." }),
  html: Type.Optional(Type.String()),
  text: Type.Optional(Type.String({ description: "For text: the new text." })),
  name: Type.Optional(Type.String({ description: "For attr: the attribute." })),
  value: Type.Optional(
    Type.Union([Type.String(), Type.Null()], {
      description: "For attr: its new value, or null to remove it.",
    }),
  ),
});

const Frame = {
  title: Type.String(),
  pattern: Type.String(),
  mood: Type.String(),
  layout: Type.String(),
};

/** Adds operations to the chat's screen and to the view, after trying
 * them on a copy. Returns the id of a target that does not exist. */
function put(chat: Chat, ops: readonly UiOp[]): string | undefined {
  const trial = chat.screen.copy();
  const missing = trial.apply(ops);
  if (missing) return missing;
  chat.screen = trial;
  for (const op of ops) {
    if (op.op === "screen") chat.ops.clear();
    else if (chat.ops.size >= SNAPSHOT_AFTER) {
      // The canvas has every operation so far; a replay starts here.
      chat.ops.clear();
      chat.key += 1;
      chat.ops.set(chat.key, {
        op: "snapshot",
        ...chat.screen.frame,
        html: withImageUrls(chat.screen.html),
      });
    }
    chat.key += 1;
    chat.ops.set(chat.key, op);
  }
  return undefined;
}

/** The finished screen, for the `onScreen` event. */
const screenOf = (chat: Chat): JsonValue => ({
  ...chat.screen.frame,
  html: chat.screen.html,
});

/** What a patch op from the model means, or why it cannot be applied. */
function patchOp(op: {
  op: string;
  target: string;
  html?: string;
  text?: string;
  name?: string;
  value?: string | null;
}): UiOp {
  if (!TARGET_ID.test(op.target))
    throw new Error(`"${op.target}" is not an element id.`);
  const parsed = parseUiOp(op);
  if (parsed) return parsed;
  if (op.op === "text")
    throw new Error(`The text of #${op.target} needs text.`);
  if (op.op === "attr")
    throw new Error(
      (op.name === undefined ? undefined : attributeRefusal(op.name)) ??
        `The attr of #${op.target} needs a name and a value (null removes it).`,
    );
  throw new Error(`The ${op.op} of #${op.target} needs html.`);
}

/** Describes a button press for the model, as Morphy always has. */
function actionText(data: JsonValue): string {
  const details = isRecord(data) ? { ...data } : {};
  const action = readString(details.action) ?? "unnamed";
  delete details.action;
  return `The person used \`${action}\` on the canvas${
    Object.keys(details).length > 0 ? `, with ${JSON.stringify(details)}` : ""
  }. Answer on the canvas.`;
}

/** Fetches a change's images, publishes them to the chat, and returns the
 * change pointed at them, with what was published and what failed. */
async function withImages(
  ops: UiOp[],
  published: ReadonlyMap<string, string>,
  publish: (path: string, bytes: Uint8Array, type: string) => Promise<string>,
  fetcher: ImageFetcher | undefined,
  started?: ReadonlyMap<string, Promise<Fetched>>,
) {
  const prepared = await prepareImages(
    ops,
    published,
    fetcher,
    undefined,
    started,
  );
  for (const file of prepared.files)
    await publish(file.path, file.bytes, file.mimeType);
  return {
    ops: prepared.ops,
    published: prepared.files.map((file) => [file.id, file.path]),
    failed: prepared.failed,
  };
}

export function canvas(options: CanvasOptions) {
  /** Raises `onScreen` with the screen as it is now. A failure is logged:
   * the screen is on the canvas either way. */
  const saved = async (chat: Chat, loop: Loop<undefined, Chat>) => {
    if (!options.onScreen || !chat.screen.frame.title) return;
    await loop
      .emit(options.onScreen, screenOf(chat))
      .catch((error: Error) =>
        console.error(`morphy: saving the screen failed: ${error.message}`),
      );
  };

  return defineModule<undefined, Chat>({
    name: "canvas",
    state: {
      app: { load: () => undefined },
      session: () => ({
        screen: new Screen(),
        ops: new Map(),
        key: 0,
        drawing: undefined,
        started: false,
        published: new Map(),
        fields: undefined,
      }),
    },
    views: {
      [OPS_VIEW]: {
        family: true,
        of: ({ session }) =>
          Object.fromEntries(
            [...(session?.ops ?? [])].map(([key, op]) => [String(key), op]),
          ),
      },
      // What the person typed: the canvas puts it back after a reload.
      fields: { of: ({ session }) => session?.fields ?? null },
      // The screen's data: the canvas gives it to the screen's script, and
      // the model reads it.
      data: {
        of: ({ session }) => {
          const data = session?.screen.data;
          return session && data !== undefined
            ? { screen: session.screen.frame.title, data }
            : null;
        },
        model: (value) =>
          isRecord(value)
            ? `<canvas_data>\n${JSON.stringify(value.data)}\n</canvas_data>`
            : "",
      },
      // What the model reads of the canvas, at the start of each turn and
      // again when it changes during one.
      screen: {
        of: ({ session }) => session?.screen.outline() ?? "",
        model: (outline) => `<canvas_screen>\n${outline}\n</canvas_screen>`,
      },
    },
    events: (on) => ({
      draw: on({
        description:
          "Have the designer draw a screen on the canvas from your brief, or change the screen it shows. Returns at once; the screen appears a few seconds later.",
        args: Type.Object({
          title: Type.String({
            description:
              "A short name for the screen. The same title as the current screen changes it.",
          }),
          brief: Type.String({
            description:
              "Everything the screen shows: the facts, numbers and names; each image's URL and credit; each link; what the buttons and fields do; the look. For a change, what changes. No HTML.",
          }),
        }),
        run: ({ args, session }, loop) => {
          const designer = options.designer;
          if (!designer) throw new Error("There is no designer here.");
          if (!session) throw new Error("There is no canvas in this chat.");
          if (session.drawing)
            throw new Error(
              `The designer is still drawing "${session.drawing}"; it appears in a moment. Reply to the person instead.`,
            );
          session.drawing = args.title;
          session.started = false;
          const screen = session.screen;
          const current = screen.frame.title
            ? {
                title: screen.frame.title,
                pattern: screen.frame.pattern,
                html: withImageUrls(screen.html),
              }
            : undefined;
          const published = new Map(session.published);
          loop.task(`Drawing "${args.title}"`, async (task) => {
            // Parts go out one at a time, in order.
            let sending = Promise.resolve();
            // Images are fetched as their URLs stream in, not at the end.
            const started = new Map<string, Promise<Fetched>>();
            const onPart = (part: DesignPart) => {
              startImageFetches(part.html, started, options.fetcher);
              const data: JsonValue =
                part.kind === "screen"
                  ? { title: args.title, ...part.frame, html: part.html }
                  : { title: args.title, element: part.html };
              sending = sending.then(() =>
                task.emit("canvas.part", data).then(() => undefined),
              );
            };
            try {
              const design = await designer.design(
                args,
                current,
                task.signal,
                onPart,
              );
              await sending;
              const ops: UiOp[] =
                design.kind === "screen"
                  ? [screenOp(args.title, design, design.html)]
                  : design.elements.flatMap((html) => {
                      const target = idOf(html);
                      return target ? [{ op: "replace", target, html }] : [];
                    });
              const ready = await withImages(
                ops,
                published,
                task.file,
                options.fetcher,
                started,
              );
              await task.emit("canvas.put", {
                title: args.title,
                ops: JSON.stringify(ready.ops),
                published: ready.published,
                failed: ready.failed,
              });
            } catch (error) {
              await task.emit("canvas.failed", {
                title: args.title,
                reason: error instanceof Error ? error.message : String(error),
              });
            }
          });
          return `The designer is drawing "${args.title}"; it appears in a few seconds. End your turn now: you already said what is coming. Write more only if you need something from the person, and never describe the screen as if it were there. Do not draw or patch it again in this turn.`;
        },
      }),
      patch: on({
        description:
          "Change part of the current screen by element id: text (set its text, for a number or a label), attr (set one attribute such as class, style, value or checked; null removes it), fill (set its inside), replace (the element itself), append, prepend, or remove. Applied in order. Use the smallest change that does it.",
        args: Type.Object({ ops: Type.Array(PatchOp, { minItems: 1 }) }),
        run: async ({ args, session }, loop) => {
          if (!session) throw new Error("There is no canvas in this chat.");
          const ops = args.ops.map(patchOp);
          const missing = put(session, ops);
          if (missing)
            throw new Error(
              `There is no #${missing} on the screen; nothing was changed. Use an id from the outline.`,
            );
          await saved(session, loop);
          return `Patched ${ops.map((op) => ("target" in op ? `#${op.target}` : op.op)).join(", ")}.`;
        },
      }),
      data: on({
        description:
          "Replace the data of the app on the canvas (<canvas_data>), when the screen keeps data: its script redraws itself from it at once, with no designer. Use it to add, change or remove entries the person asks for in words. Send the whole data, as JSON text, in the same shape.",
        args: Type.Object({
          data: Type.String({ description: "The whole data, as JSON text." }),
          screen: Type.Optional(
            Type.String({
              description:
                "The screen the data is for; a change for another screen is ignored.",
            }),
          ),
        }),
        run: async ({ args, session }, loop) => {
          if (!session) throw new Error("There is no canvas in this chat.");
          // From the canvas: the screen it was saved on. A screen that has
          // since been replaced keeps what it had.
          if (
            args.screen !== undefined &&
            args.screen !== session.screen.frame.title
          )
            return "That screen is no longer on the canvas.";
          if (args.data.length > DATA_MAX_BYTES)
            throw new Error(`The data is over ${DATA_MAX_BYTES} bytes.`);
          const data = parseData(args.data);
          if (data === undefined) throw new Error("The data is not JSON.");
          if (!session.screen.setData(data))
            throw new Error(
              "This screen keeps no data. Patch it, or draw it again as an app that keeps its data.",
            );
          await saved(session, loop);
          return "The data is on the canvas.";
        },
      }),
      toast: on({
        description:
          "Show a short notice on the canvas that fades away, for example after an action.",
        args: Type.Object({
          text: Type.String({ minLength: 1 }),
          tone: Type.Optional(
            Type.Union([
              Type.Literal("info"),
              Type.Literal("success"),
              Type.Literal("warning"),
            ]),
          ),
        }),
        run: ({ args }, loop) => {
          loop.cue(TOAST_CUE, {
            op: "toast",
            text: args.text,
            tone: args.tone ?? "info",
          });
        },
      }),

      // From the canvas.
      say: on({
        args: Type.Object({ text: Type.String({ minLength: 1 }) }),
        run: ({ args }, loop) => {
          loop.turn(args.text);
        },
      }),
      action: on({
        args: Type.Object(
          { action: Type.String() },
          { additionalProperties: true },
        ),
        run: ({ args }, loop) => {
          loop.turn(actionText(args));
        },
      }),
      state: on({
        description: "What the person typed and ticked on the screen.",
        args: Type.Object({
          screen: Type.String(),
          fields: Type.Array(
            Type.Object({
              index: Type.Integer(),
              id: Type.Optional(Type.String()),
              kind: Type.String(),
              value: Type.Optional(Type.String()),
              checked: Type.Optional(Type.Boolean()),
            }),
          ),
        }),
        run: async ({ args, session }, loop) => {
          // parseFieldState applies Morphy's own limits (sizes, kinds).
          const fields = parseFieldState(args);
          if (
            !session ||
            !fields ||
            fields.screen !== session.screen.frame.title
          )
            return;
          session.screen.applyFields(fields.fields);
          session.fields = fields;
          await saved(session, loop);
        },
      }),

      // From the designer's task, and from other modules.
      part: on({
        internal: true,
        args: Type.Object({
          title: Type.String(),
          html: Type.Optional(Type.String()),
          element: Type.Optional(Type.String()),
          pattern: Type.Optional(Type.String()),
          mood: Type.Optional(Type.String()),
          layout: Type.Optional(Type.String()),
        }),
        run: ({ args, session }) => {
          if (!session || session.drawing !== args.title) return;
          if (args.element !== undefined) {
            const target = idOf(args.element);
            if (target)
              put(session, [
                {
                  op: "replace",
                  target,
                  html: withPendingImages(args.element),
                },
              ]);
            return;
          }
          if (args.html === undefined) return;
          const html = withPendingImages(withRegionIds(args.html));
          const op: UiOp | undefined = session.started
            ? { op: "part", html }
            : parseUiOp({
                op: "screen",
                title: args.title,
                pattern: args.pattern ?? "custom",
                mood: args.mood ?? "default",
                layout: args.layout ?? "column",
                html,
              });
          if (op && !put(session, [op])) session.started = true;
        },
      }),
      put: on({
        internal: true,
        args: Type.Object({
          title: Type.String(),
          /** The operations, as JSON: parsed again by parseUiOp. */
          ops: Type.String(),
          published: Type.Optional(Type.Array(Type.Array(Type.String()))),
          failed: Type.Optional(Type.Array(Type.String())),
        }),
        run: async ({ args, session }, loop) => {
          if (!session) return;
          for (const [id, path] of args.published ?? [])
            if (id && path) session.published.set(id, path);
          const listed = parseJsonText(args.ops);
          const ops = (Array.isArray(listed) ? listed : []).flatMap(
            (value): UiOp[] => {
              const op = parseUiOp(value);
              if (!op) return [];
              // When parts went out, the whole screen is its last part.
              return op.op === "screen" && session.started
                ? [{ op: "part", html: op.html }]
                : [op];
            },
          );
          for (const op of ops)
            if (put(session, [op]))
              console.error(`morphy: part of "${args.title}" had no place`);
          if (session.drawing === args.title) session.drawing = undefined;
          await saved(session, loop);
          if ((args.failed ?? []).length > 0)
            loop.note(
              `Some images on "${args.title}" could not be loaded and are hidden: ${(args.failed ?? []).join(", ")}.`,
            );
        },
      }),
      failed: on({
        internal: true,
        args: Type.Object({ title: Type.String(), reason: Type.String() }),
        run: ({ args, session }, loop) => {
          if (session?.drawing === args.title) session.drawing = undefined;
          loop.note(
            `The screen "${args.title}" could not be drawn: ${args.reason}. The canvas still shows the screen before it. Call canvas_draw again, or tell the person.`,
          );
          loop.cue(TOAST_CUE, {
            op: "toast",
            text: `"${args.title}" could not be drawn.`,
            tone: "warning",
          });
        },
      }),
      /** Puts a whole screen on the canvas: one opened from the saved ones. */
      show: on({
        internal: true,
        args: Type.Object({ ...Frame, html: Type.String() }),
        run: ({ args, session }, loop) => {
          if (!session) throw new Error("There is no canvas in this chat.");
          const op = parseUiOp({ op: "screen", ...args });
          if (!op) throw new Error(`"${args.title}" is not a screen.`);
          session.drawing = args.title;
          session.started = false;
          const published = new Map(session.published);
          // Its images are fetched again, in the background.
          loop.task(`Opening "${args.title}"`, async (task) => {
            const ready = await withImages(
              [op],
              published,
              task.file,
              options.fetcher,
            );
            await task.emit("canvas.put", {
              title: args.title,
              ops: JSON.stringify(ready.ops),
              published: ready.published,
              failed: ready.failed,
            });
          });
          return `Opened "${args.title}".`;
        },
      }),
    }),
    model: {
      tools: ["draw", "patch", "data", "toast"],
    },
  });
}

/** The first operation of a drawn screen. */
function screenOp(title: string, frame: DesignFrame, html: string): UiOp {
  return {
    op: "screen",
    title,
    pattern: frame.pattern,
    mood: frame.mood,
    layout: frame.layout,
    html: withRegionIds(html),
  };
}

/** The id of a markup fragment's first element. */
function idOf(html: string): string | undefined {
  if (/^<(script|style)\b/iu.test(html)) return undefined;
  const id = /^<[A-Za-z][\w:-]*\b[^>]*?\sid\s*=\s*["']([^"']+)["']/u.exec(
    html,
  )?.[1];
  return id && TARGET_ID.test(id) ? id : undefined;
}
