// A cube on a plane that the person and the agent both drive. The cube's
// pose is app state; the scene draws it in 3D and eases between poses, so
// every move is an event that code answers at once:
//
//   - Arrow keys and buttons in the scene send the same events the model
//     calls as tools, so "move it two to the left" and the ← key are one
//     path through the loop.
//   - The model reads the cube (`model: true`), so it always knows where
//     the cube is, even mid-turn, after its own moves.
//   - With a shell, a choreography ("drive in a square, a step a second")
//     is one model call: a command prints __EVENT= lines, and the loop
//     moves the cube.

import { sceneApp } from "@5d-tech/scene-loop";
import { type Static, Type } from "typebox";
import scene from "./scene.html" with { type: "text" };

// Bun imports the file as text; its types call every .html a bundle.
const HTML = String(scene);

/** The plane runs from -HALF to HALF on x and z, in cube widths. */
export const HALF = 5;

const Color = Type.String({
  pattern: "^#[0-9a-fA-F]{6}$",
  description: "A hex colour, such as #e4572e.",
});

const Cube = Type.Object({
  x: Type.Number(),
  z: Type.Number(),
  /** Turned about the vertical axis, in degrees. */
  heading: Type.Number(),
  color: Type.String(),
  /** The edge length, in plane units. */
  size: Type.Number(),
});
type Cube = Static<typeof Cube>;

type World = { cube: Cube; moves: number };

const START: Cube = { x: 0, z: 0, heading: 0, color: "#e4572e", size: 1 };

/** Keeps the whole cube on the plane. */
const clamp = (value: number, size: number) => {
  const edge = HALF - size / 2;
  return Math.min(edge, Math.max(-edge, Math.round(value * 100) / 100));
};

export const cube = sceneApp({
  title: "Cube",
  description: "A cube on a plane that you and the agent drive.",
  html: HTML,
  state: {
    app: { load: (): World => ({ cube: { ...START }, moves: 0 }) },
  },
  views: {
    cube: {
      of: ({ app }) => app.cube,
      // Small enough to give the model as it is.
      model: true,
    },
    moves: { of: ({ app }) => app.moves },
  },
  events: (on) => ({
    "cube.move": on({
      description:
        "Moves the cube by dx and dz, in plane units: +x is right, +z is toward the viewer. It stops at the plane's edge. Returns where it ended.",
      args: Type.Object({ dx: Type.Number(), dz: Type.Number() }),
      run: ({ args, app }) => {
        app.cube.x = clamp(app.cube.x + args.dx, app.cube.size);
        app.cube.z = clamp(app.cube.z + args.dz, app.cube.size);
        app.moves += 1;
        return { x: app.cube.x, z: app.cube.z };
      },
    }),
    "cube.place": on({
      description:
        "Puts the cube at x, z (each from -5 to 5; the centre is 0, 0).",
      args: Type.Object({ x: Type.Number(), z: Type.Number() }),
      run: ({ args, app }) => {
        app.cube.x = clamp(args.x, app.cube.size);
        app.cube.z = clamp(args.z, app.cube.size);
        app.moves += 1;
        return { x: app.cube.x, z: app.cube.z };
      },
    }),
    "cube.turn": on({
      description:
        "Turns the cube about its vertical axis by degrees (positive turns it counter-clockwise seen from above).",
      args: Type.Object({ degrees: Type.Number() }),
      run: ({ args, app }) => {
        app.cube.heading =
          (((app.cube.heading + args.degrees) % 360) + 360) % 360;
        return app.cube.heading;
      },
    }),
    "cube.paint": on({
      description: "Paints the cube a colour.",
      args: Type.Object({ color: Color }),
      run: ({ args, app }) => {
        app.cube.color = args.color.toLowerCase();
      },
    }),
    "cube.resize": on({
      description: "Sets the cube's edge, from 0.25 to 3 plane units.",
      args: Type.Object({ size: Type.Number({ minimum: 0.25, maximum: 3 }) }),
      run: ({ args, app }) => {
        app.cube.size = args.size;
        // A bigger cube may now hang over the edge.
        app.cube.x = clamp(app.cube.x, args.size);
        app.cube.z = clamp(app.cube.z, args.size);
      },
    }),
    "cube.jump": on({
      description: "Makes the cube hop in place.",
      run: (_ctx, loop) => {
        // A one-off effect: every open scene plays it, none replays it.
        loop.cue("jump", null, { to: "all" });
      },
    }),
    "cube.reset": on({
      description: "Puts the cube back in the centre, as it started.",
      run: ({ app }) => {
        app.cube = { ...START };
      },
    }),
    ask: on({
      args: Type.Object({ text: Type.String({ minLength: 1 }) }),
      run: ({ args }, loop) => {
        loop.turn(args.text);
      },
    }),
  }),
  turns: {
    model: "default",
    system:
      "You drive a cube on a flat square plane for the person, with your tools. +x is right and +z is toward the viewer; the plane runs from -5 to 5 on both. Do what they ask, then say in one sentence what you did.",
    tools: [
      "cube.move",
      "cube.place",
      "cube.turn",
      "cube.paint",
      "cube.resize",
      "cube.jump",
      "cube.reset",
    ],
    shell: true,
  },
});
