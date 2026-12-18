// The page script of the piano, run against stand-ins for the browser. The
// agent tests have no page, so this file checks what the page sounds.

import { expect, test } from "bun:test";

type Played = { note: string; by: "person" | "model" };
type Key = { style: { background: string }; onclick: () => void };

/** Runs the page script from app.ts and returns handles to drive it. */
async function openPage() {
  const source = await Bun.file(new URL("../app.ts", import.meta.url)).text();
  const script = source.slice(
    source.indexOf("<script>") + "<script>".length,
    source.indexOf("</script>"),
  );

  // Every sound lights its key: gold for the person, tomato for the model.
  const lit: { note: string; color: string }[] = [];
  const keys: Key[] = [];
  const sent: string[][] = [];
  const views: ((tune: Played[]) => void)[] = [];
  const pauses: (() => void)[] = [];
  const notes = ["C4", "D4", "E4", "F4", "G4", "A4", "B4", "C5"];

  const document = {
    createElement: (): Key => {
      const note = notes[keys.length] ?? "";
      const style = {
        get background() {
          return "white";
        },
        set background(color: string) {
          if (color !== "white") lit.push({ note, color });
        },
      };
      // The page sets a key's whole style as text once; a browser keeps the
      // style object, so the stand-in does too.
      const key: Key = {
        get style() {
          return style;
        },
        set style(_text) {},
        onclick: () => {},
      };
      keys.push(key);
      return key;
    },
    querySelector: () => ({ append: () => {} }),
  };
  const window = {
    kit: {
      send: (_name: string, args: { notes: string[] }) => {
        sent.push(args.notes);
      },
      view: (_name: string, show: (tune: Played[]) => void) => {
        views.push(show);
      },
    },
  };
  const node = { connect: <T>(next: T) => next, start() {}, stop() {} };
  class AudioContext {
    currentTime = 0;
    destination = {};
    createOscillator = () => ({ ...node, frequency: { value: 0 } });
    createGain = () => ({
      ...node,
      gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} },
    });
  }
  // The pause after a phrase waits until the test ends it. Other timers
  // (the model's notes, a key's light going out) run at once.
  const setTimeout = (run: () => void, ms: number) => {
    if (ms === 1200) pauses.push(run);
    else run();
  };
  const clearTimeout = () => {
    pauses.length = 0;
  };

  new Function(
    "window",
    "document",
    "AudioContext",
    "setTimeout",
    "clearTimeout",
    script,
  )(window, document, AudioContext, setTimeout, clearTimeout);

  return {
    press: (note: string) => keys[notes.indexOf(note)]?.onclick(),
    pause: () => pauses.pop()?.(),
    view: (tune: Played[]) => views[0]?.(tune),
    sent,
    soundedAs: (color: string) =>
      lit.filter((sound) => sound.color === color).map((sound) => sound.note),
  };
}

const person = (note: string): Played => ({ note, by: "person" });
const model = (note: string): Played => ({ note, by: "model" });

test("the model's note sounds when it lands before a phrase the person has sent", async () => {
  const page = await openPage();
  page.view([]);
  page.press("C4");
  page.pause();
  page.view([person("C4")]);

  // The person sends D4, and the model's F4 reaches the tune first.
  page.press("D4");
  page.pause();
  page.view([person("C4"), model("F4")]);
  page.view([person("C4"), model("F4"), person("D4")]);

  expect(page.sent).toEqual([["C4"], ["D4"]]);
  expect(page.soundedAs("tomato")).toEqual(["F4"]);
  // Each of the person's notes sounded once, when its key was pressed.
  expect(page.soundedAs("gold")).toEqual(["C4", "D4"]);
});

test("a page that opens on a tune in progress does not replay it", async () => {
  const page = await openPage();
  page.view([person("C4"), model("F4")]);
  expect(page.soundedAs("tomato")).toEqual([]);
});

test("a phrase of 16 notes is sent at once, and the next key starts a new one", async () => {
  const page = await openPage();
  page.view([]);
  for (let i = 0; i < 17; i += 1) page.press("C4");
  expect(page.sent.map((phrase) => phrase.length)).toEqual([16]);
  page.pause();
  expect(page.sent.map((phrase) => phrase.length)).toEqual([16, 1]);
});
