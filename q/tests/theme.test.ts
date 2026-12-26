import type { JsonObject } from "@portal-protocol/core/v1";
// Real theme validation and Bun bridge; no external calls. Accept partial/reset, reject injection and unreadable palettes.

import { expect, test } from "bun:test";
import { fileURLToPath } from "node:url";
import { execute } from "../src/execute.ts";
import { defaultTheme, themeAppearance, themePatch } from "../src/theme.ts";

test("theme patches retain other settings and reset to defaults", () => {
  const theme = themePatch({ accent: "#794c72", font: "serif" });
  expect(theme.background).toBe(defaultTheme.background);
  expect(theme.font).toBe("serif");
  expect(themePatch({ reset: true }, theme)).toEqual(defaultTheme);
  const invalidThemes: JsonObject[] = [
    { accent: "url(https://example.com)" },
    { font: "remote" },
    { background: "#26394b" },
    { css: "body{}" },
    { accent: "#f5f1e8" },
    { reset: false },
  ];
  for (const value of invalidThemes) expect(() => themePatch(value)).toThrow();
});
test("theme changes run through code without connector dispatch or retrieval metrics", async () => {
  const changes: unknown[] = [];
  let calls = 0,
    reads = 0;
  const result = await execute(
    'return await ui.setTheme({accent:"#794c72",font:"mono"})',
    {
      workerPath: fileURLToPath(new URL("../src/child.ts", import.meta.url)),
      signal: new AbortController().signal,
      invoke: async () => {
        calls++;
        return {};
      },
      retrieve: async (name, args) => {
        expect(name).toBe("set_theme");
        const theme = themePatch(args);
        changes.push(theme);
        return theme;
      },
      retrieved: () => reads++,
    },
  );
  expect(result.status).toBe("completed");
  expect(changes).toHaveLength(1);
  expect(result.calls).toEqual([]);
  expect(calls).toBe(0);
  expect(reads).toBe(0);
});

test("paper defaults and semantic colors support both light and dark user themes", () => {
  expect(defaultTheme).toEqual({
    background: "#f5f1e8",
    surface: "#ebe6db",
    text: "#26394b",
    muted: "#56616a",
    accent: "#245f92",
    font: "sans",
  });
  expect(themeAppearance(defaultTheme)).toEqual({
    scheme: "light",
    warning: "#8a4b08",
    error: "#a52e35",
  });
  const dark = themePatch({
    background: "#101211",
    surface: "#171a18",
    text: "#d5d9d3",
    muted: "#8e988c",
    accent: "#b5d899",
    font: "mono",
  });
  expect(themeAppearance(dark)).toEqual({
    scheme: "dark",
    warning: "#e9c47d",
    error: "#efa49a",
  });
});

const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5]
    .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
};
const ratio = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
};
test("muted text meets WCAG 4.5:1 on both the background and the surface, in the default and the preview light palettes, and the scene template carries the same default", async () => {
  // The three paper variants are the preview's (probe/terminal-preview.ts); muted text is the dimmest text the scene draws.
  const light = [
    defaultTheme,
    ...["#626158", "#5f6453", "#6a5e6c"].map((muted) => ({
      ...defaultTheme,
      muted,
    })),
  ];
  for (const palette of light)
    for (const ground of [palette.background, palette.surface])
      expect(
        ratio(palette.muted, ground),
        `${palette.muted} on ${ground}`,
      ).toBeGreaterThanOrEqual(4.5);
  const template = await Bun.file(
    new URL("../scene/terminal.template", import.meta.url),
  ).text();
  expect(template).toContain(`--muted:${defaultTheme.muted};`);
  const preview = await Bun.file(
    new URL("../probe/terminal-preview.ts", import.meta.url),
  ).text();
  const previewMuted = [
    ...preview.matchAll(/\bmuted\s*:\s*["'](#[\da-f]{6})["']/g),
  ].map((match) => match[1]);
  for (const { muted } of light) expect(previewMuted).toContain(muted);
});
