// Writes onboarding/assets/icon.png: Welcome's icon, 512 × 512. WELCOME in
// the letters of the Agency logo, cream on Agency's orange, over the stage's
// waves drawn in cream. Also writes the same picture at 96 × 96 as the scene
// chat's avatar (onboarding/stage/chat/avatar.png), shown at 32 px beside
// the agent's messages, so the two always match. Run: bun scripts/icon.ts
// (needs Chrome).
//
// The logo has only the letters of AGENCY. E and C are its own, copied from
// the web app's wordmark (silver, packages/ui/src/AgencyLogo.tsx) in that
// file's coordinates; W, L, O and M are drawn here in the same style: solid
// blocks with soft corners, narrow slots and short notches.

import { join } from "node:path";
import { chromium } from "playwright-core";

const S = 512;
const out = join(import.meta.dir, "..", "onboarding", "assets", "icon.png");
const avatar = join(
  import.meta.dir,
  "..",
  "onboarding",
  "stage",
  "chat",
  "avatar.png",
);
const AVATAR = 96;

const CREAM = "#f4f1ea";

/** The logo's E, in the wordmark's coordinates (x 611.8 to 743.53). */
const LOGO_E =
  "M685.35 507.8C684.85 506.8 684.85 505.79 684.85 504.78L684.85 503.27" +
  "C685.35 496.97 690.39 491.94 696.94 491.94L727.16 491.94" +
  "C733.96 491.94 739.25 486.39 739.25 479.59" +
  "C739.25 473.05 733.96 467.5 727.16 467.5L696.94 467.5" +
  "C690.64 467.5 685.35 462.72 684.85 456.42L684.85 454.41" +
  "C684.85 454.16 684.85 454.16 684.85 453.9L685.1 452.9" +
  "C685.1 452.64 685.1 452.64 685.1 452.39" +
  "C685.6 450.63 686.36 449.12 687.62 447.61L689.13 446.1" +
  "C691.14 444.33 693.91 443.32 696.94 443.32L719.1 443.32" +
  "C719.35 443.32 719.6 443.32 719.86 443.07L726.15 443.07" +
  "C735.72 443.07 743.53 435.26 743.53 425.69L743.53 408.82" +
  "C743.53 400 736.73 392.7 728.17 391.69L629.69 391.69" +
  "C619.86 391.69 611.8 399.75 611.8 409.57L611.8 550.12" +
  "C611.8 559.94 619.86 568 629.69 568L726.15 568" +
  "C735.72 568 743.53 560.19 743.53 550.62L743.53 533.75" +
  "C743.53 524.68 736.73 517.37 727.92 516.62" +
  "C717.59 516.37 707.01 516.37 696.68 516.37" +
  "C691.65 516.37 686.86 512.59 685.35 507.8Z";

/** The logo's C, in the wordmark's coordinates (x 957.86 to 1128.63). */
const LOGO_C =
  "M1128.63 510.57C1128.63 500.25 1120.57 492.19 1110.25 492.19" +
  "L1055.57 492.19C1048.77 492.19 1043.23 486.65 1043.23 479.85" +
  "C1043.23 472.79 1048.52 467.5 1055.57 467.5L1110.25 467.5" +
  "C1120.57 467.5 1128.63 459.44 1128.63 449.12L1128.63 410.08" +
  "C1128.63 400 1120.57 391.69 1110.25 391.69L993.63 391.69" +
  "C973.98 391.69 957.86 407.81 957.86 427.46L957.86 532.23" +
  "C957.86 551.38 974.24 568 993.63 568L1110.25 568" +
  "C1120.57 568 1128.63 559.69 1128.63 549.61L1128.63 510.57Z";

/** The top of the logo's capitals, and their height, in its coordinates. */
const CAP_TOP = 391.69;
const H = 176.31;

/** One corner of an outline: its point and the radius it is rounded by. */
type Corner = [x: number, y: number, radius: number];

/** How far a cubic's handles reach to draw a quarter circle. */
const KAPPA = 0.5523;

/**
 * An outline of straight edges with every corner rounded by its radius;
 * an inward corner is rounded too, which the logo's slots need.
 */
function outline(corners: Corner[]): string {
  const n = corners.length;
  let d = "";
  for (let i = 0; i < n; i++) {
    const [px, py] = corners[(i - 1 + n) % n];
    const [x, y, r] = corners[i];
    const [nx, ny] = corners[(i + 1) % n];
    const inLen = Math.hypot(x - px, y - py);
    const outLen = Math.hypot(nx - x, ny - y);
    const ix = (x - px) / inLen;
    const iy = (y - py) / inLen;
    const ox = (nx - x) / outLen;
    const oy = (ny - y) / outLen;
    const ax = x - ix * r;
    const ay = y - iy * r;
    const bx = x + ox * r;
    const by = y + oy * r;
    const f = (v: number) => v.toFixed(2);
    d += `${i ? "L" : "M"}${f(ax)} ${f(ay)}`;
    d += `C${f(ax + ix * r * KAPPA)} ${f(ay + iy * r * KAPPA)} `;
    d += `${f(bx - ox * r * KAPPA)} ${f(by - oy * r * KAPPA)} ${f(bx)} ${f(by)}`;
  }
  return `${d}Z`;
}

/** The logo's outer corner radius, a slot's end radius and its width. */
const R = 18;
const SLOT_R = 12;
const SLOT_W = 24;

/** A notch down from the top edge, centred on cx, drawn left to right. */
const notchDown = (cx: number, depth: number): Corner[] => [
  [cx - SLOT_W / 2, 0, 10],
  [cx - SLOT_W / 2, depth, SLOT_R],
  [cx + SLOT_W / 2, depth, SLOT_R],
  [cx + SLOT_W / 2, 0, 10],
];

/** A notch up from the bottom edge, centred on cx, drawn right to left. */
const notchUp = (cx: number, depth: number): Corner[] => [
  [cx + SLOT_W / 2, H, 10],
  [cx + SLOT_W / 2, H - depth, SLOT_R],
  [cx - SLOT_W / 2, H - depth, SLOT_R],
  [cx - SLOT_W / 2, H, 10],
];

/** A letter: its width, and its shape with the top of the capitals at 0. */
type Letter = { width: number; svg: string };

const WIDE = 196;
const NOTCH = 62;

/** The letters of WELCOME, with their left edges at 0. */
const LETTERS: Record<string, Letter> = {
  W: {
    width: WIDE,
    svg: `<path d="${outline([
      [0, 0, R],
      ...notchDown(WIDE / 3, NOTCH),
      ...notchDown((2 * WIDE) / 3, NOTCH),
      [WIDE, 0, R],
      [WIDE, H, R],
      ...notchUp(WIDE / 2, NOTCH),
      [0, H, R],
    ])}"/>`,
  },
  E: {
    width: 131.73,
    svg: `<path transform="translate(-611.8 ${-CAP_TOP})" d="${LOGO_E}"/>`,
  },
  L: {
    width: 132,
    svg: `<path d="${outline([
      [0, 0, R],
      [73, 0, R],
      [73, H - 52, SLOT_R],
      [132, H - 52, R],
      [132, H, R],
      [0, H, R],
    ])}"/>`,
  },
  C: {
    width: 170.77,
    svg: `<path transform="translate(-957.86 ${-CAP_TOP})" d="${LOGO_C}"/>`,
  },
  O: {
    width: 150,
    svg: `<path fill-rule="evenodd" d="${outline([
      [0, 0, 36],
      [150, 0, 36],
      [150, H, 36],
      [0, H, 36],
    ])}${outline([
      [63, 56, SLOT_R],
      [63, H - 56, SLOT_R],
      [87, H - 56, SLOT_R],
      [87, 56, SLOT_R],
    ])}"/>`,
  },
  M: {
    width: WIDE,
    svg: `<path d="${outline([
      [0, 0, R],
      ...notchDown(WIDE / 2, NOTCH),
      [WIDE, 0, R],
      [WIDE, H, R],
      ...notchUp((2 * WIDE) / 3, NOTCH),
      ...notchUp(WIDE / 3, NOTCH),
      [0, H, R],
    ])}"/>`,
  },
};

/** The logo's space between letters. */
const GAP = 20;

/** WELCOME, centred on the icon, its baseline at y, `width` px wide. */
function word(baseline: number, width: number): string {
  let x = 0;
  const parts: string[] = [];
  for (const ch of "WELCOME") {
    const letter = LETTERS[ch];
    if (!letter) throw new Error(`no letter ${ch}`);
    parts.push(`<g transform="translate(${x.toFixed(2)} 0)">${letter.svg}</g>`);
    x += letter.width + GAP;
  }
  const scale = width / (x - GAP);
  const left = (S - width) / 2;
  const top = baseline - H * scale;
  return `<g fill="${CREAM}" transform="translate(${left} ${top.toFixed(2)}) scale(${scale.toFixed(4)})">${parts.join("")}</g>`;
}

/** The waves, as the stage draws them, in cream, from y = top × S down. */
function waves(top: number): string {
  const N = 9;
  const depth = 0.96 - top;
  const paths: string[] = [];
  for (let i = 0; i < N; i++) {
    const f = i / (N - 1);
    const y = S * top + f ** 1.35 * S * depth;
    const amp = ((5.4 + f * 18) * depth) / 0.46;
    const period = S / (i % 3 === 0 ? 1 : 2);
    const phase = i * 1.7;
    let d = "";
    for (let x = -10; x <= S + 10; x += 4) {
      const kx = (2 * Math.PI * x) / period;
      const yy =
        y +
        amp * Math.sin(kx + phase) +
        amp * 0.2 * Math.sin(kx * 2 + phase * 0.7);
      d += `${d ? "L" : "M"}${x} ${yy.toFixed(1)}`;
    }
    const alpha = (0.9 * (0.45 + 0.5 * (1 - Math.abs(f - 0.5) * 2))).toFixed(2);
    paths.push(
      `<path d="${d}" fill="none" stroke="${CREAM}" stroke-opacity="${alpha}" stroke-width="4.5" stroke-linecap="round"/>`,
    );
  }
  return paths.join("");
}

/** The icon as SVG, drawn at w × w px. */
const svg = (
  w: number,
) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${S} ${S}" width="${w}" height="${w}">
  <defs>
    <linearGradient id="ground" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ea5434"/><stop offset="1" stop-color="#c93c22"/></linearGradient>
  </defs>
  <rect width="${S}" height="${S}" fill="url(#ground)"/>
  ${word(222, 440)}
  <g transform="translate(0 6)">${waves(0.54)}</g>
</svg>`;

const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  const page = await browser.newPage({
    viewport: { width: S, height: S },
    deviceScaleFactor: 1,
  });
  await page.setContent(`<style>*{margin:0}</style>${svg(S)}`);
  await page.screenshot({ path: out, type: "png" });
  console.log(`onboarding/assets/icon.png: ${S} × ${S}`);
  // The page keeps its size: a window as small as the avatar draws only
  // the ground. The screenshot takes the avatar's corner.
  await page.setContent(`<style>*{margin:0}</style>${svg(AVATAR)}`);
  await page.screenshot({
    path: avatar,
    type: "png",
    clip: { x: 0, y: 0, width: AVATAR, height: AVATAR },
  });
  console.log(`onboarding/stage/chat/avatar.png: ${AVATAR} × ${AVATAR}`);
} finally {
  await browser.close();
}
