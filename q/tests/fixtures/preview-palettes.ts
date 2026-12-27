// Paper palettes shared by the checkout preview and the contrast tests.
import { defaultTheme, type Theme } from "../../src/theme.ts";

export const paperPalettes = {
  paperGraphite: {
    background: "#f5f1e8",
    surface: "#ebe6db",
    text: "#30312f",
    muted: "#626158",
    accent: "#8b482d",
    font: "sans",
  },
  paperInk: defaultTheme,
  paperOlive: {
    background: "#f5f1e8",
    surface: "#ebe6db",
    text: "#343c30",
    muted: "#5f6453",
    accent: "#526536",
    font: "sans",
  },
  paperAubergine: {
    background: "#f5f1e8",
    surface: "#ebe6db",
    text: "#413442",
    muted: "#6a5e6c",
    accent: "#794c72",
    font: "sans",
  },
} satisfies Record<string, Theme>;
