// Inline markdown (bold, italics, inline code, strike, links) → React nodes.
// Builds elements, never HTML strings, so agent text can't inject markup.
// Unclosed markers, as happens mid-stream, stay as plain text until closed.

import { Fragment, type ReactNode } from "react";

const INLINE: {
  re: RegExp;
  wrap: (inner: ReactNode, key: number) => ReactNode;
  raw?: boolean;
}[] = [
  { re: /`([^`\n]+)`/, wrap: (t, k) => <code key={k}>{t}</code>, raw: true },
  {
    re: /\*\*(?=\S)([\s\S]*?\S)\*\*/,
    wrap: (t, k) => <strong key={k}>{t}</strong>,
  },
  {
    re: /__(?=\S)([\s\S]*?\S)__/,
    wrap: (t, k) => <strong key={k}>{t}</strong>,
  },
  {
    re: /(?<![*\w])\*(?=[^\s*])([^*\n]*?[^\s*])\*(?![*\w])/,
    wrap: (t, k) => <em key={k}>{t}</em>,
  },
  {
    re: /(?<![_\w])_(?=[^\s_])([^_\n]*?[^\s_])_(?![_\w])/,
    wrap: (t, k) => <em key={k}>{t}</em>,
  },
  { re: /~~(?=\S)([^~\n]*?\S)~~/, wrap: (t, k) => <s key={k}>{t}</s> },
  // Links can't open from a scene; keep the words, drop the URL.
  {
    re: /\[([^\]\n]+)\]\([^)\s]+\)/,
    wrap: (t, k) => <Fragment key={k}>{t}</Fragment>,
  },
];

/** Inline markdown → React nodes. */
export function renderInline(text: string, keyBase = 0): ReactNode[] {
  const out: ReactNode[] = [];
  let rest = text;
  let key = keyBase;
  while (rest) {
    let best: {
      i: number;
      m: RegExpExecArray;
      rule: (typeof INLINE)[number];
    } | null = null;
    for (const rule of INLINE) {
      const m = rule.re.exec(rest);
      if (m && (!best || m.index < best.i)) best = { i: m.index, m, rule };
    }
    if (!best) {
      out.push(rest);
      break;
    }
    if (best.i > 0) out.push(rest.slice(0, best.i));
    const inner = best.rule.raw
      ? best.m[1]
      : renderInline(best.m[1], key * 100);
    out.push(best.rule.wrap(inner, key++));
    rest = rest.slice(best.i + best.m[0].length);
  }
  return out;
}
