// The line in Agency's chat just before the scene is shown (BEGIN_LINE):
// "Let's make things look nicer..." when Agency started the scene without
// asking (it was preloaded), "Let's begin!" after Agency asked to okay it.

import { expect, test } from "bun:test";
import type { TurnOutputContext } from "@portal-protocol/core/v1";
import { EMPTY_HANDOFF } from "../handoff.ts";
import type { Outcome, PartIO } from "../part.ts";
import { BEGIN_LINE } from "../parts/2-scene/lines.ts";
import { OPENED, scenePart } from "../parts/2-scene/part.ts";

function fakeIO(preloaded: boolean) {
  const said: string[] = [];
  let shown = false;
  const unused = (): never => {
    throw new Error("not used here");
  };
  const io: PartIO = {
    get ctx(): TurnOutputContext {
      return unused();
    },
    sceneId: "scene",
    preloaded,
    installScene: unused,
    showScene: () => {
      shown = true;
    },
    send: (o: Outcome) => {
      for (const s of o) if ("say" in s && s.say) said.push(s.say);
    },
    sleep: async () => {},
    line: unused,
    ask: unused,
  };
  return { io, said, shown: () => shown };
}

test("preloaded (Agency didn't ask): it's about to look nicer", async () => {
  const { io, said, shown } = fakeIO(true);
  await scenePart().enter(io, EMPTY_HANDOFF);
  expect(said[0]).toBe(BEGIN_LINE.preloaded);
  expect(said).not.toContain(BEGIN_LINE.asked);
  expect(shown()).toBe(true);
});

test("after Agency asked to start it: let's begin", async () => {
  const { io, said, shown } = fakeIO(false);
  const part = scenePart();
  const step = await part.enter(io, EMPTY_HANDOFF);
  expect(step.beat).toBe("loading");
  if (!part.input) throw new Error("the scene part takes input");
  await part.input(io, { name: OPENED, data: {} }, step.handoff, "loading");
  expect(said).toContain(BEGIN_LINE.asked);
  expect(said).not.toContain(BEGIN_LINE.preloaded);
  expect(shown()).toBe(true);
});
