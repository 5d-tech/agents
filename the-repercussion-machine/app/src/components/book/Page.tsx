import {
  type CSSProperties,
  type RefObject,
  useCallback,
  useMemo,
  useState,
} from "react";
import { renderMarkdown } from "./markdown";
import type { BookPage } from "./types";

/** Fractions of the page: title band and page-number band (top, bottom). */
interface Bands {
  title: readonly number[];
  number: readonly number[];
}

/**
 * One page you can write in (or only read, with `readOnly`): a title over an
 * ornamental rule, the body, and the page number. Positioned by the caller;
 * sized in container units of the spread.
 *
 * The body is Markdown with TeX math, shown typeset. A page you can write in
 * turns back into plain text while you write in it (a click or focus) and is
 * typeset again when you leave it. An empty page starts in writing.
 */
export function Page({
  index,
  page,
  number,
  bands,
  style,
  readOnly = false,
  onChange,
  bodyRef,
  inert,
}: {
  index: number;
  page: BookPage;
  number: number;
  bands: Bands;
  style: CSSProperties;
  readOnly?: boolean;
  onChange: (page: BookPage) => void;
  bodyRef?: RefObject<HTMLTextAreaElement | null>;
  /** Out of view (one page at a time): not focusable, not read out. */
  inert?: boolean;
}) {
  const [titleTop, titleBottom] = bands.title;
  const [numberTop] = bands.number;
  const [writing, setWriting] = useState(false);
  const html = useMemo(() => renderMarkdown(page.body), [page.body]);
  const bodyStyle = {
    top: `calc(${titleBottom * 100}% + 2.4cqh)`,
    bottom: `${(1 - numberTop) * 100}%`,
  };
  const typeset = !writing && page.body.trim() !== "";
  // The textarea takes focus when it replaces the typeset page.
  const area = useCallback(
    (el: HTMLTextAreaElement | null) => {
      if (el && writing) el.focus({ preventScroll: true });
      if (bodyRef) bodyRef.current = el;
    },
    [writing, bodyRef],
  );
  return (
    <div className="book-page" style={style} data-page={index} inert={inert}>
      <input
        className="book-title"
        style={{
          top: `${titleTop * 100}%`,
          height: `${(titleBottom - titleTop) * 100}%`,
        }}
        value={page.title}
        onChange={(e) => onChange({ ...page, title: e.target.value })}
        readOnly={readOnly}
        placeholder={readOnly ? "" : "Untitled"}
        aria-label={`Page ${number} title`}
        spellCheck
      />
      <svg
        className="book-rule"
        style={{ top: `${titleBottom * 100}%` }}
        viewBox="0 0 200 8"
        aria-hidden="true"
      >
        <line x1="0" y1="4" x2="92" y2="4" />
        <path d="M100 0.8 L103.2 4 L100 7.2 L96.8 4 Z" />
        <line x1="108" y1="4" x2="200" y2="4" />
      </svg>
      {readOnly ? (
        <article
          className="book-body book-prose"
          style={bodyStyle}
          aria-label={`Page ${number}`}
          // biome-ignore lint/security/noDangerouslySetInnerHtml: rendered from Markdown with raw HTML escaped (markdown.ts)
          dangerouslySetInnerHTML={{ __html: html }}
        />
      ) : typeset ? (
        <article
          className="book-body book-prose book-prose-writable"
          style={bodyStyle}
          // biome-ignore lint/a11y/noNoninteractiveTabindex: focusing the typeset page, by Tab or a click, swaps in its textarea
          tabIndex={0}
          aria-label={`Page ${number}, select to write`}
          onFocus={() => setWriting(true)}
          // biome-ignore lint/security/noDangerouslySetInnerHtml: rendered from Markdown with raw HTML escaped (markdown.ts)
          dangerouslySetInnerHTML={{ __html: html }}
        />
      ) : (
        <textarea
          ref={area}
          className="book-body"
          style={bodyStyle}
          value={page.body}
          onChange={(e) => onChange({ ...page, body: e.target.value })}
          onFocus={() => setWriting(true)}
          onBlur={() => setWriting(false)}
          placeholder={number === 1 ? "Write here… Markdown and $math$." : ""}
          aria-label={`Page ${number}`}
          spellCheck
        />
      )}
      <span
        className="book-number"
        style={{ top: `${numberTop * 100}%` }}
        aria-hidden="true"
      >
        {number}
      </span>
    </div>
  );
}
