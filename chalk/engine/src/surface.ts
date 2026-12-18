// What the chalk is drawn on. A board (black, green or white) is an opaque
// 1600 x 900 picture that scales to fit its box. A clear surface has no
// background: it lies over the scene's own page, its units are the CSS pixels
// of its box, and its marks can be pinned to the page's elements (anchor.ts).
//
// Each surface has its own inks: chalk on a dark board, marker on a white one,
// and on a clear one whatever the agent asks for, since the page under it can
// be any color.

export const SURFACE_NAMES = ["black", "green", "white", "clear"] as const;
export type SurfaceName = (typeof SURFACE_NAMES)[number];

export interface Surface {
  name: SurfaceName;
  /** The board's color, or undefined when it is clear. */
  background?: string;
  /** Light chalk (stroke-opacity < 1) fades toward this; undefined: real alpha. */
  fadeTo?: [number, number, number];
  /** The color of an element with no stroke, and of a color it can't show. */
  ink: string;
  /** Too light (`"light"`) or too dark (`"dark"`) a color can't be seen on it. */
  hides?: "light" | "dark";
  /** The named colors, as this surface shows them. */
  palette: Readonly<Record<string, string>>;
}

/** Chalk on a dark board: light, slightly soft colors. */
export const CHALK = {
  white: "#f2f2f2",
  yellow: "#ffd23f",
  orange: "#ff9f43",
  red: "#ff5c5c",
  pink: "#ff7eb6",
  purple: "#b48cff",
  blue: "#4fc3f7",
  green: "#7ed957",
  gray: "#9aa0a6",
  brown: "#c08a5b",
} as const;

/** Marker: deep colors that read on a light page. */
export const MARKER = {
  white: "#ffffff",
  yellow: "#e0a100",
  orange: "#f76707",
  red: "#e03131",
  pink: "#d6336c",
  purple: "#7048e8",
  blue: "#1c7ed6",
  green: "#2f9e44",
  gray: "#868e96",
  brown: "#8d5a2b",
  black: "#1f2328",
} as const;

export const SURFACES = {
  black: {
    name: "black",
    background: "#0b0b0c",
    fadeTo: [11, 11, 12],
    ink: CHALK.white,
    hides: "dark",
    palette: CHALK,
  },
  green: {
    name: "green",
    background: "#2b4536",
    fadeTo: [43, 69, 54],
    ink: CHALK.white,
    hides: "dark",
    palette: CHALK,
  },
  white: {
    name: "white",
    background: "#fbfbf8",
    fadeTo: [251, 251, 248],
    ink: MARKER.black,
    hides: "light",
    // White marker on a whiteboard is the default ink.
    palette: { ...MARKER, white: MARKER.black },
  },
  clear: {
    name: "clear",
    // Red is what people reach for to mark up a page.
    ink: MARKER.red,
    palette: MARKER,
  },
} as const satisfies Record<SurfaceName, Surface>;

export function surfaceNamed(name: string | undefined): Surface | undefined {
  const n = SURFACE_NAMES.find((s) => s === name);
  return n ? SURFACES[n] : undefined;
}
