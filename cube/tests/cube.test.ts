import { expect, test } from "bun:test";
import {
  type FakeReply,
  firstStep,
  testApp,
} from "@5d-tech/scene-loop/testing";
import { cube, HALF } from "../app.ts";

test("the scene's controls are code: the cube moves, turns and stays on the plane", async () => {
  const t = await testApp(cube);
  expect(await t.send("cube.move", { dx: 2, dz: -1 })).toEqual({ x: 2, z: -1 });
  // It stops at the edge, by its own half width.
  expect(await t.send("cube.move", { dx: 100, dz: 0 })).toEqual({
    x: HALF - 0.5,
    z: -1,
  });
  expect(await t.send("cube.turn", { degrees: -90 })).toBe(270);
  await t.send("cube.paint", { color: "#2E86AB" });
  // A bigger cube is pulled back on to the plane.
  await t.send("cube.resize", { size: 3 });
  expect(t.view("cube")).toEqual({
    x: HALF - 1.5,
    z: -1,
    heading: 270,
    color: "#2e86ab",
    size: 3,
  });
  await t.send("cube.jump");
  expect(t.cues("jump")).toHaveLength(1);
  expect(t.completions()).toEqual([]);
  await expect(t.send("cube.paint", { color: "blue" })).rejects.toThrow(
    "cube.paint:",
  );
});

test("the model drives the cube with the same events, and sees where it went", async () => {
  const t = await testApp(cube, {
    models: {
      complete: (_alias, messages): FakeReply =>
        firstStep(messages)
          ? {
              calls: [
                { name: "cube_move", args: { dx: -2, dz: 0 } },
                { name: "cube_paint", args: { color: "#29bf12" } },
              ],
            }
          : "Moved it two to the left and painted it green.",
    },
  });
  await t.send("ask", { text: "Two to the left, and make it green." });
  expect(t.view("cube")).toMatchObject({ x: -2, color: "#29bf12" });
  // At the start it read the cube; after its tools, what changed.
  const [first, second] = t.completions();
  expect(first?.messages.at(-1)?.content).toContain('"x":0');
  expect(second?.messages.at(-1)?.content).toContain('"x":-2');
  expect(t.said()).toEqual(["Moved it two to the left and painted it green."]);
});

test("with a shell, a choreography is one model call", async () => {
  const t = await testApp(cube, {
    shell: true,
    models: {
      complete: (_alias, messages) =>
        firstStep(messages)
          ? {
              calls: [
                {
                  name: "bash_background",
                  args: {
                    label: "A square",
                    command: `for m in '1,0' '0,1' '-1,0' '0,-1'; do echo "__EVENT={\\"event\\":\\"cube.move\\",\\"args\\":{\\"dx\\":\${m%,*},\\"dz\\":\${m#*,}}}"; sleep 0.01; done`,
                  },
                },
              ],
            }
          : "It is driving a square.",
    },
  });
  await t.send("ask", { text: "Drive in a small square." });
  expect(t.view("moves")).toBe(4);
  expect(t.view("cube")).toMatchObject({ x: 0, z: 0 });
  expect(t.completions()).toHaveLength(2);
});
