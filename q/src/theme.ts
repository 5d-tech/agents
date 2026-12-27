import type { JsonValue } from "@portal-protocol/core/v1";
import { isObjectValue, isString } from "./runtime-value.ts";
// Closed, local-only theme values: no CSS strings, remote fonts, HTML, or URLs.
export const defaultTheme = {
  background: "#f5f1e8",
  surface: "#ebe6db",
  text: "#26394b",
  muted: "#56616a",
  accent: "#245f92",
  font: "sans",
};
export type Theme = typeof defaultTheme;
export const fonts = {
  sans: "ui-sans-serif,system-ui,sans-serif",
  mono: "ui-monospace,SFMono-Regular,Menlo,Consolas,monospace",
  serif: "Georgia,Cambria,serif",
};
function luminance(hex: string) {
  return [1, 3, 5]
    .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((n) => (n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4))
    .reduce((sum, n, i) => sum + n * [0.2126, 0.7152, 0.0722][i], 0);
}
function contrast(a: string, b: string) {
  const x = luminance(a),
    y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}
export function themePatch(
  value: JsonValue | undefined,
  current: Theme = defaultTheme,
): Theme {
  if (!value || !isObjectValue(value) || Array.isArray(value))
    throw new Error("Theme must be an object");
  const entries = Object.entries(value);
  if (
    entries.length === 1 &&
    entries[0][0] === "reset" &&
    entries[0][1] === true
  )
    return { ...defaultTheme };
  const next = { ...current };
  for (const [key, v] of entries) {
    if (!Object.hasOwn(defaultTheme, key) || !isString(v))
      throw new Error("Unknown theme setting");
    if (key === "font") {
      if (!Object.hasOwn(fonts, v))
        throw new Error("Font must be sans, mono, or serif");
    } else if (!/^#[0-9a-fA-F]{6}$/.test(v))
      throw new Error("Colors must be six-digit hex values");
    // SAFETY: Only own keys of the Theme-valued defaultTheme pass the check above.
    next[key as keyof Theme] = v;
  }
  for (const background of [next.background, next.surface])
    for (const color of [next.text, next.muted, next.accent])
      if (contrast(color, background) < (color === next.text ? 4.5 : 3))
        throw new Error("Theme colors need more contrast");
  return next;
}

/** Semantic colors stay readable on both surfaces, including a user-selected light theme. */
export function themeAppearance(theme: Theme) {
  const readable = (choices: string[]) =>
    choices.find((color) =>
      [theme.background, theme.surface].every((bg) => contrast(color, bg) >= 3),
    ) ?? theme.accent;
  return {
    scheme: luminance(theme.background) > 0.5 ? "light" : "dark",
    warning: readable(["#8a4b08", "#e9c47d"]),
    error: readable(["#a52e35", "#efa49a"]),
  };
}
