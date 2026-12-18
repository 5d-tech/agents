// Saved screens as a scene-loop module: every screen the canvas finishes
// is saved under its title, for this chat and later ones, and the model can
// list them and open one again. The work is Morphy's ../saved.ts.
//
// It knows nothing of the canvas. The app wires the two together by event
// name: the canvas raises `saved.save` with each screen (its `onScreen`),
// and opening one raises the event named by `show` (`canvas.show`).

import { defineModule } from "@5d-tech/scene-loop";
import { Type } from "typebox";
import { ScreenStore } from "../saved.ts";
import { parseUiOp } from "../ui-ops.ts";

export type SavedOptions = {
  /** Where screens are kept: `$STATE_ROOT`, which the runtime keeps. */
  stateRoot: string;
  /** The event that puts a whole screen on the canvas. */
  show: string;
};

export function saved(options: SavedOptions) {
  return defineModule({
    name: "saved",
    state: { app: { load: () => new ScreenStore(options.stateRoot) } },
    events: (on) => ({
      save: on({
        internal: true,
        args: Type.Object({
          title: Type.String(),
          pattern: Type.String(),
          mood: Type.String(),
          layout: Type.String(),
          html: Type.String(),
        }),
        run: async ({ args, app }) => {
          // Checked as a screen, so only what the canvas can show is kept.
          const op = parseUiOp({ op: "screen", ...args });
          if (op?.op !== "screen" || !op.title) return;
          const { html, op: _, ...frame } = op;
          await app.save(frame, html);
        },
      }),
      list: on({
        description:
          "The person's saved screens, newest first: what they made before, in this chat or another one that shares its state.",
        run: async ({ app }) =>
          (await app.list()).map((screen) => ({
            title: screen.title,
            savedAt: screen.savedAt,
          })),
      }),
      open: on({
        description:
          "Puts a saved screen back on the canvas, by its title from the list. Keep working on it with draw and patch.",
        args: Type.Object({ title: Type.String({ minLength: 1 }) }),
        run: async ({ args, app }, loop) => {
          const screen = await app.load(args.title);
          if (!screen)
            throw new Error(`There is no saved screen "${args.title}".`);
          const { savedAt: _, ...shown } = screen;
          return loop.emit(options.show, shown);
        },
      }),
    }),
    model: { tools: ["list", "open"] },
  });
}
