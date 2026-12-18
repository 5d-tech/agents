import katex from "katex";
import {
  Marked,
  type TokenizerAndRendererExtension,
  type Tokens,
} from "marked";
import "katex/dist/katex.min.css";

/**
 * Markdown for a page: GitHub-flavoured, single newlines kept as breaks, and
 * TeX math typeset by KaTeX (`$…$` inline, `$$…$$` on its own lines as a
 * display). Raw HTML is shown as text. A scene cannot leave its frame, so
 * links keep only their text and images only their alt text.
 */
export function renderMarkdown(text: string): string {
  return MARKED.parse(text, { async: false });
}

const escapeHtml = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ] ?? c,
  );

const tex = (source: string, displayMode: boolean) =>
  katex.renderToString(source, {
    displayMode,
    throwOnError: false,
    output: "htmlAndMathml",
  });

// Our tokenizers always set `text`.
const texOf = (token: Tokens.Generic) => String(token.text);

const BLOCK_MATH = /^ {0,3}\$\$([\s\S]+?)\$\$[^\S\n]*(?:\n|$)/;
const INLINE_DISPLAY = /^\$\$([\s\S]+?)\$\$/;
// `$5 and $10` is money: the opening `$` is not followed by a space, the
// closing one not preceded by a space nor followed by a digit.
const INLINE_MATH = /^\$(?!\s)((?:\\.|[^\\$\n])+?)(?<!\s)\$(?!\d)/;

const blockMath: TokenizerAndRendererExtension = {
  name: "blockMath",
  level: "block",
  start: (src) => src.match(/^ {0,3}\$\$/m)?.index,
  tokenizer(src) {
    const m = BLOCK_MATH.exec(src);
    if (m) return { type: "blockMath", raw: m[0], text: m[1].trim() };
  },
  renderer: (token) => `${tex(texOf(token), true)}\n`,
};

const inlineMath: TokenizerAndRendererExtension = {
  name: "inlineMath",
  level: "inline",
  start: (src) => src.indexOf("$"),
  tokenizer(src) {
    const display = INLINE_DISPLAY.exec(src);
    if (display)
      return {
        type: "inlineMath",
        raw: display[0],
        text: display[1].trim(),
        display: true,
      };
    const m = INLINE_MATH.exec(src);
    if (m) return { type: "inlineMath", raw: m[0], text: m[1], display: false };
  },
  renderer: (token) => tex(texOf(token), token.display === true),
};

const MARKED = new Marked({
  gfm: true,
  breaks: true,
  extensions: [blockMath, inlineMath],
  renderer: {
    html: ({ text }) => escapeHtml(text),
    link({ tokens }) {
      return this.parser.parseInline(tokens);
    },
    image: ({ text }) => escapeHtml(text),
  },
});
