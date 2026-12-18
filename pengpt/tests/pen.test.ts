// The pen against PenGPT's own fixture: a tiny model and the tokens the
// numpy pen (inference/pen.py) samples from it. The port must give the same
// tokens in plain JavaScript and with the WebAssembly kernel.
// tests/fixtures/tiny.model.* are PenGPT's (Apache 2.0).

import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { isRecord, readNumber, readString } from "@5d-tech/agent-core";
import { parseJsonText } from "@portal-protocol/core/v1";
import { Kernel } from "../src/pen/kernel.ts";
import { readNpz } from "../src/pen/npz.ts";
import { Pen } from "../src/pen/pen.ts";

const fixture = (name: string) =>
  new URL(`./fixtures/${name}`, import.meta.url).pathname;

interface Case {
  text: string;
  writer: string;
  guidance: number;
  tokens: number[];
}

/** The fixture's cases, read as untrusted JSON. */
function cases(): Case[] {
  const value = parseJsonText(readFileSync(fixture("tiny.model.json"), "utf8"));
  if (!Array.isArray(value)) throw new Error("the fixture is not a list");
  return value.map((item) => {
    if (!isRecord(item) || !Array.isArray(item.tokens))
      throw new Error("a fixture case is malformed");
    return {
      text: readString(item.text) ?? "",
      writer: readString(item.writer) ?? "",
      guidance: readNumber(item.guidance) ?? 1,
      tokens: item.tokens.map((t) => readNumber(t) ?? -1),
    };
  });
}

for (const simd of [false, true])
  test(`the pen samples the numpy pen's tokens (${simd ? "WebAssembly" : "JavaScript"})`, () => {
    const kernel = new Kernel({ simd });
    expect(kernel.fast).toBe(simd);
    const bytes = new Uint8Array(readFileSync(fixture("tiny.model.npz")));
    const pen = new Pen(readNpz(bytes), kernel);
    for (const c of cases()) {
      const tokens = [
        ...pen.raw({
          text: c.text,
          style: pen.style(c.writer),
          guidance: c.guidance,
        }),
      ];
      expect(tokens).toEqual(c.tokens);
    }
  });
