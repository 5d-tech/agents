// How the horse looks, and how it moves: its own to change. It can restyle
// the body it was born with (colours, markings, size), or replace it with a
// body of its own design: parts drawn from SVG path data, hung from each
// other on pivots, posed for each thing it does and set moving with waves.
// The design is data, never code: the scene draws it with Path2D, so the
// horse can be anything it can describe in shapes, and nothing it sends can
// run.

import { Type } from "typebox";
import { Design, Palette } from "./body.ts";
import { type HorseState, log, type On } from "./state.ts";
import { ACTIONS } from "./world.ts";

/** The poses a body is drawn in. */
const POSES = [...ACTIONS].join(", ");

/** How the horse is told what it looks like. */
export function lookText(state: HorseState): string {
  const { palette, design } = state.look;
  if (design)
    return `You look the way you designed yourself${design.name ? `: ${design.name}` : ""} (${design.parts.length} parts). You can change it again whenever you like.`;
  const changed = Object.keys(palette).length > 0;
  return changed
    ? "You are a horse, in colours of your own choosing. You can change how you look whenever you like."
    : "You look like a bay horse with a white blaze and two white hind socks. You can change how you look whenever you like (restyle_myself, redesign_myself).";
}

/** The events that change how the horse looks. */
export function lookEvents(on: On) {
  return {
    restyle_myself: on({
      description:
        "Change the colours and markings of the body you have: coat, light (highlights), dark (shadows), mane (and tail), hoof, sock (white markings) as hex colours, blaze on or off, how many white socks (0 to 4), and size (0.5 to 2). Give only what you want to change.",
      args: Palette,
      run: ({ args, app }, loop) => {
        app.look.palette = { ...app.look.palette, ...args };
        log(app, "identity", `changed how it looks: ${JSON.stringify(args)}`);
        loop.cue("look", null, { to: "all" });
        return "Done. The human sees you as you are now.";
      },
    }),
    redesign_myself: on({
      description: `Replace your body with one of your own design, or with reset: true return to the body you were born with. A design is data, not code. Units: your body is about 80 long and 60 tall, facing right (+x), hooves at y = 0, so it stands on negative y. \`parts\` are drawn in order, back to front; each is SVG path data \`d\` (M, L, C, Q, A, Z…) with a fill and an optional stroke. A part with \`parent\` moves with that part; \`pivot\` [x, y] is the point it turns and scales about. \`poses\` maps a pose to how each part sits in it ({ rotate (radians), dx, dy, scale, opacity }); \`motions\` maps a pose to looping waves ({ part, prop: rotate|dx|dy|scale|opacity, amp, period in ms, phase 0–1 }). Poses: ${POSES}; "walk", "trot" and "gallop" are used while you move, "stand" for any pose you leave out. Look at yourself first (look_at_myself) to start from what you are.`,
      args: Type.Object({
        design: Type.Optional(Design),
        reset: Type.Optional(Type.Boolean()),
      }),
      run: ({ args, app }, loop) => {
        if (args.reset) {
          app.look.design = null;
          log(app, "identity", "returned to the body it was born with");
          loop.cue("look", null, { to: "all" });
          return "You are back in the body you were born with.";
        }
        if (!args.design) throw new Error("give a design, or reset: true");
        const ids = new Set(args.design.parts.map((p) => p.id));
        const unknown = args.design.parts
          .map((p) => p.parent)
          .filter(
            (parent): parent is string =>
              Boolean(parent) && !ids.has(parent ?? ""),
          );
        if (unknown.length)
          throw new Error(`no part is called ${unknown.join(", ")}`);
        app.look.design = args.design;
        log(
          app,
          "identity",
          `redesigned itself${args.design.name ? ` as ${args.design.name}` : ""}`,
        );
        loop.cue("look", null, { to: "all" });
        return `You are now ${args.design.name ?? "your own design"}. The human sees you as you are.`;
      },
    }),
    look_at_myself: on({
      description:
        "See exactly how you look now: your colours, and your design if you made one, as the data you can change.",
      run: ({ app }) =>
        JSON.stringify({
          palette: app.look.palette,
          design:
            app.look.design ??
            "the body you were born with (a bay horse); redesign_myself replaces it",
        }),
    }),
  };
}
