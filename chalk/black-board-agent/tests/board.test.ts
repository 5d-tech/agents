// The board as this agent keeps it: statements in, board events out, and back from the log.
import { expect, test } from "bun:test";
import { parseElement } from "@agency/chalk/svg";
import { BoardState } from "../src/board/state.ts";
import { DRAW, ERASE, UNIT, UPDATE } from "../src/board/wire.ts";

test("the board: redraw by id, unchanged restates do nothing, erase takes the pieces", () => {
  const b = new BoardState();
  const apply = (raw: string) => b.apply(parseElement(raw));
  expect(
    apply('<rect id="house" x="0" y="0" width="100" height="100"/>').events[0]
      ?.name,
  ).toBe(DRAW);
  apply('<rect id="house.door" x="40" y="60" width="20" height="40"/>');
  apply('<circle id="sun" cx="300" cy="50" r="30"/>');
  expect(apply('<circle id="sun" cx="300" cy="50" r="30"/>').events).toEqual(
    [],
  );
  const moved = apply('<circle id="sun" cx="200" cy="50" r="30"/>');
  const redraw = moved.events[0];
  expect(redraw?.name === DRAW ? redraw.data.bbox : undefined).toEqual([
    170, 20, 230, 80,
  ]);
  // A redraw goes on top, like the scene's ink.
  expect(b.items().map((i) => i.id)).toEqual(["house", "house.door", "sun"]);
  const erased = b.apply({ t: "erase", ids: ["house", "moon"] });
  expect(erased.events).toEqual([
    {
      name: ERASE,
      data: { ids: ["house", "house.door"], line: '<erase id="house moon"/>' },
    },
  ]);
  expect(erased.note).toContain("#moon");
  expect(b.listing()).toBe('<circle id="sun" cx="200" cy="50" r="30"/>');
  expect(b.apply({ t: "clear" }).cleared).toBe(true);
  expect(b.size).toBe(0);
});

test("the board rebuilds from its events, older sessions' too", () => {
  const live = new BoardState();
  const events = [
    '<rect id="a" x="0" y="0" width="10" height="10"/>',
    '<circle id="b" cx="5" cy="5" r="5"/>',
    '<erase id="a"/>',
  ].flatMap((raw) => live.apply(parseElement(raw)).events);
  const folded = BoardState.fold(events);
  expect(folded.listing()).toBe(live.listing());
  // v1 draws had boxes in grid units (50 px); old moves still count.
  const old = BoardState.fold([
    {
      name: DRAW,
      data: {
        v: 1,
        id: "c",
        line: "#c circle r 1",
        bbox: [1, 1, 3, 3],
        ops: [],
      },
    },
    {
      name: UPDATE,
      data: { id: "c", line: "", bbox: [0, 0, 0, 0], dx: 10, dy: 0 },
    },
  ]);
  expect(old.items()[0]).toMatchObject({ bbox: [50, 50, 150, 150], dx: 10 });
});

test("the scene outline: each object's box with its pieces, and the free ninths", async () => {
  const { sceneOutline } = await import("../src/harness/prompt.ts");
  // Events carry boxes in wire units.
  const box = (b: number[]) => b.map((v) => v / UNIT);
  const board = BoardState.fold([
    {
      name: DRAW,
      data: { id: "house", line: "", ops: [], bbox: box([100, 350, 500, 750]) },
    },
    {
      name: DRAW,
      data: {
        id: "house.roof",
        line: "",
        ops: [],
        bbox: box([80, 200, 520, 350]),
      },
    },
    {
      name: DRAW,
      data: { id: "sun", line: "", ops: [], bbox: box([1300, 80, 1460, 240]) },
    },
  ]);
  const outline = sceneOutline(board);
  expect(outline).toContain("house 80,200,440,550");
  expect(outline).toContain("sun 1300,80,160,160");
  const free = outline.split("Free areas")[1] ?? "";
  expect(free).toContain("centre");
  expect(free).toContain("top middle");
  // The roof reaches into the top left; the walls fill the bottom left.
  expect(free).not.toContain("top left");
  expect(free).not.toContain("bottom left");
  expect(free).not.toContain("top right");
});
