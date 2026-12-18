// morphy on @5d-tech/scene-loop: the app is three modules and the model's
// instructions. There is no event of the app's own; everything morphy does
// is the canvas, image search, or the saved screens.
//
//   canvas   the screen per chat, the designer, patches, toasts, input,
//            and the data of an app on the screen
//   images   image search for the model's briefs
//   saved    every finished screen, kept under its title
//
// The canvas and the saved screens are wired together by event name only:
// the canvas raises `saved.save` with each screen, and `saved.open` raises
// `canvas.show`.

import { sceneApp } from "@5d-tech/scene-loop";
import type { Designer } from "../designer.ts";
import type { ImageFetcher } from "../images.ts";
import { canvas } from "./canvas.ts";
import { SYSTEM_DATA } from "./data-guide.ts";
import { images } from "./images.ts";
import { saved } from "./saved.ts";

export type MorphyOptions = {
  /** The canvas document (dist/canvas.html). */
  html: string;
  /** SYSTEM.md: the model's instructions, shared with the Pi morphy. */
  system: string;
  designer: Designer | undefined;
  /** Where saved screens are kept. */
  stateRoot: string;
  fetcher?: ImageFetcher;
};

/** The sections of SYSTEM.md this morphy keeps. It has no memory, no
 * reminders and no sandbox tools yet, and it always has its canvas. */
const KEPT = new Set([
  "How to work",
  "Images",
  "Saved screens",
  "What the person does on the canvas",
  "Links",
]);

/** The Pi morphy's tool names, and this one's. */
const TOOLS = new Map([
  ["draw", "canvas_draw"],
  ["patch", "canvas_patch"],
  ["toast", "canvas_toast"],
  ["find_images", "images_find"],
  ["page_images", "images_page"],
  ["saved_screens", "saved_list"],
  ["open_screen", "saved_open"],
]);

/** Rule 6 of "How to work", as this morphy has it. Its draw goes on after
 * the turn ends, so a reply after it would describe a screen that is not
 * there yet. */
const AFTER_DRAW = `6. **Then stop.** \`draw\` returns at once; the screen appears a few
   seconds later. Your first sentence already said what is coming, so end
   the turn without another message, unless you need something from the
   person. Never describe the screen or how to use it as if it were
   there. Do not call \`draw\` or \`patch\` again in that turn unless a
   tool says the drawing failed.
`;

/** SYSTEM.md for this morphy: its first part, the kept sections, and the
 * tools by their names here. Web search is one of the runtime's tools. */
export function loopSystem(system: string): string {
  const sections = system
    .replace(
      /^6\. \*\*While the designer draws, reply\.\*\*[\s\S]*?(?=^7\. )/mu,
      AFTER_DRAW,
    )
    .split(/^(?=## )/mu);
  const kept = sections.filter((section, index) => {
    if (index === 0) return true;
    const heading = /^## (.+)$/mu.exec(section)?.[1]?.trim() ?? "";
    return KEPT.has(heading);
  });
  return kept
    .join("")
    .replace(/`([a-z_]+)`/gu, (whole, name: string) =>
      TOOLS.has(name) ? `\`${TOOLS.get(name)}\`` : whole,
    )
    .replace(/`web_search`/gu, "web search (`show_tools`, then `use_tool`)")
    .trim()
    .concat(SYSTEM_DATA);
}

export function createMorphy(options: MorphyOptions) {
  const canvasOptions: Parameters<typeof canvas>[0] = {
    designer: options.designer,
    onScreen: "saved.save",
  };
  const imageOptions: Parameters<typeof images>[0] = {};
  if (options.fetcher) {
    canvasOptions.fetcher = options.fetcher;
    imageOptions.fetcher = options.fetcher;
  }
  return sceneApp({
    title: "morphy",
    description: "Answers with interfaces, on a canvas beside the chat.",
    html: options.html,
    state: { app: { load: () => undefined } },
    modules: [
      canvas(canvasOptions),
      images(imageOptions),
      saved({ stateRoot: options.stateRoot, show: "canvas.show" }),
    ],
    events: () => ({}),
    turns: {
      model: "default",
      system: loopSystem(options.system),
      tools: ["canvas.*", "images.*", "saved.*"],
      runtime: true,
      maxRounds: 12,
    },
  });
}
