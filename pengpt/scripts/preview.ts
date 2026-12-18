// Writes dist/preview.html: the scene as a standalone page, playing what
// the real pen makes of a few requests, with no host and no thinking model.
// Open it in a browser to see the page as a person would; add #replay to
// see it as a reload shows it (everything at once).
//
// Run: bun run build && bun scripts/preview.ts ["text to write" "a thing to draw" ...]

import { inkOf, STROKE, WORD } from "../src/page.ts";
import { PenEngine } from "../src/pen/engine.ts";

const path = (p: string) =>
  Bun.fileURLToPath(new URL(`../${p}`, import.meta.url));
const pen = new PenEngine(path("weights/pengpt.npz"));
const asked = process.argv.slice(2);
const script = asked.length
  ? asked
  : [
      "Hello! I can only talk with this pen. Ask me anything.",
      "a cat",
      "an owl wearing glasses",
      "a lighthouse",
      "A cat, an owl and a lighthouse. That is all I can say.",
    ];

/** A caption starts with an article; anything else is written. */
const isCaption = (text: string) => /^an? /u.test(text) && text.length < 60;

const events: { name: string; data: unknown }[] = [];
for (const [k, text] of script.entries()) {
  const run = `preview.${k}`;
  if (isCaption(text)) {
    for await (const points of pen.draw(text, { seed: k }))
      events.push({ name: STROKE, data: { run, points } });
  } else {
    const hand = pen.hands[0] ?? "";
    for await (const word of pen.write(text, { hand, seed: k }))
      if (word.strokes.length)
        events.push({
          name: WORD,
          data: {
            run,
            ink: inkOf(hand),
            width: word.width,
            strokes: word.strokes,
          },
        });
  }
}

// A stand-in for the host's bridge: it hands the scene the events, one every
// few milliseconds, or all at once as a replay.
const bridge = `<script>
const events = ${JSON.stringify(events).replaceAll("</", "<\\/")};
window.scene = { onEvent(fn) {
  const replay = location.hash.includes("replay");
  const send = (e) => fn({ payload: { type: "custom", name: e.name, data: e.data } }, replay);
  if (replay) return events.forEach(send);
  let i = 0;
  const next = () => { if (i < events.length) { send(events[i++]); setTimeout(next, 40); } };
  setTimeout(next, 300);
} };
</script>`;
const page = await Bun.file(path("dist/page.html")).text();
await Bun.write(
  path("dist/preview.html"),
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>PenGPT preview</title></head><body>${bridge}${page}</body></html>`,
);
console.log(
  `dist/preview.html: ${events.length} events from ${script.length} requests`,
);
