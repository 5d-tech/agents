// A tiny block markdown renderer for her speech: paragraphs, headings,
// bullet and numbered lists, rules and line breaks (inline styles come from
// inline.tsx). Builds React elements only, never HTML strings.

import { Fragment, type ReactNode } from "react";
import { renderInline } from "./inline";

const BULLET = /^\s*[-*•+]\s+(.*)$/;
const NUMBER = /^\s*\d+[.)]\s+(.*)$/;
const HEADING = /^\s*#{1,6}\s+(.*?)\s*#*\s*$/;
const RULE = /^\s*([-*_])\s*(\1\s*){2,}$/;

/** Block markdown → React nodes (paragraphs, headings, lists, rules). */
export function Markdown({ text }: { text: string }) {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const blocks: ReactNode[] = [];
  let para: string[] = [];
  let list: { ordered: boolean; items: string[] } | null = null;
  const flushPara = () => {
    if (!para.length) return;
    const k = blocks.length;
    blocks.push(
      <p key={k}>
        {para.map((l, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: lines of one parsed paragraph, rebuilt whole
          <Fragment key={i}>
            {i > 0 && <br />}
            {renderInline(l)}
          </Fragment>
        ))}
      </p>,
    );
    para = [];
  };
  const flushList = () => {
    if (!list) return;
    const items = list.items.map((it, i) => (
      // biome-ignore lint/suspicious/noArrayIndexKey: items of one parsed list, rebuilt whole
      <li key={i}>{renderInline(it)}</li>
    ));
    blocks.push(
      list.ordered ? (
        <ol key={blocks.length}>{items}</ol>
      ) : (
        <ul key={blocks.length}>{items}</ul>
      ),
    );
    list = null;
  };
  for (const line of lines) {
    if (!line.trim()) {
      flushPara();
      flushList();
      continue;
    }
    if (RULE.test(line)) {
      flushPara();
      flushList();
      blocks.push(<hr key={blocks.length} />);
      continue;
    }
    const h = HEADING.exec(line);
    if (h) {
      flushPara();
      flushList();
      blocks.push(
        <p key={blocks.length} className="md-h">
          {renderInline(h[1])}
        </p>,
      );
      continue;
    }
    const b = BULLET.exec(line);
    const n = b ? null : NUMBER.exec(line);
    if (b || n) {
      flushPara();
      const ordered = !!n;
      if (list && list.ordered !== ordered) flushList();
      if (!list) list = { ordered, items: [] };
      list.items.push((b ?? n)![1]);
      continue;
    }
    if (list && /^\s{2,}\S/.test(line)) {
      // indented continuation of the previous list item
      list.items[list.items.length - 1] += " " + line.trim();
      continue;
    }
    flushList();
    para.push(line);
  }
  flushPara();
  flushList();
  return <>{blocks}</>;
}
