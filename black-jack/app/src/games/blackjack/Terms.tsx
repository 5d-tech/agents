// Glossary words, tappable wherever Delphine or the lesson uses them: the
// first time a term appears in a piece of text it is underlined, and tapping
// it shows the plain definition (src/shared/glossary.ts, the same one the
// teacher is given). So even a short sentence comes with its context.

import { Fragment, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import {
  GLOSSARY,
  phrasesFor,
  type Term,
} from "../../../../src/games/blackjack/contract/glossary.ts";

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Every phrase → its term, longest first so "running count" beats "count". */
const PHRASES: { phrase: string; term: Term }[] = GLOSSARY.flatMap((t) =>
  phrasesFor(t).map((phrase) => ({ phrase, term: t })),
).sort((a, b) => b.phrase.length - a.phrase.length);
const PATTERN = new RegExp(
  `(?<![\\w-])(${PHRASES.map((p) => escapeRegExp(p.phrase)).join("|")})(?![\\w-])`,
  "gi",
);
const lookup = (found: string) =>
  PHRASES.find((p) => p.phrase.toLowerCase() === found.toLowerCase())?.term;

export default function WithTerms(props: { text: string }) {
  // The definition is placed against the window (not inside the scrolling
  // panel the word is in), so it is never clipped.
  const [open, setOpen] = useState<{
    term: string;
    left: number;
    top: number;
  } | null>(null);
  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(null);
    window.addEventListener("pointerdown", close);
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("pointerdown", close);
      window.removeEventListener("resize", close);
    };
  }, [open]);
  const parts = useMemo(() => {
    // Each part keeps where it starts in the text, which also keys it.
    const out: { at: number; text: string; term?: Term }[] = [];
    const seen = new Set<string>();
    let last = 0;
    for (const m of props.text.matchAll(PATTERN)) {
      const term = lookup(m[0]);
      if (!term || seen.has(term.term) || m.index === undefined) continue;
      seen.add(term.term);
      if (m.index > last)
        out.push({ at: last, text: props.text.slice(last, m.index) });
      out.push({ at: m.index, text: m[0], term });
      last = m.index + m[0].length;
    }
    if (last < props.text.length)
      out.push({ at: last, text: props.text.slice(last) });
    return out;
  }, [props.text]);
  return (
    <>
      {parts.map(({ at, text, term }) =>
        !term ? (
          <Fragment key={at}>{text}</Fragment>
        ) : (
          <span key={at} className="term-wrap">
            <button
              type="button"
              className={`term ${open?.term === term.term ? "on" : ""}`}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                const r = e.currentTarget.getBoundingClientRect();
                const width = Math.min(300, window.innerWidth - 16);
                const left = Math.max(
                  8,
                  Math.min(window.innerWidth - width - 8, r.left),
                );
                const below = r.bottom + 6;
                const top =
                  below + 120 > window.innerHeight
                    ? Math.max(8, r.top - 126)
                    : below;
                setOpen((o) =>
                  o?.term === term.term ? null : { term: term.term, left, top },
                );
              }}
              aria-expanded={open?.term === term.term}
              data-testid="term"
            >
              {text}
            </button>
            {open?.term === term.term &&
              // Rendered at the page root, so no panel (or its animation)
              // can clip or move it.
              createPortal(
                <span
                  className="term-pop"
                  role="note"
                  style={{ left: open.left, top: open.top }}
                  data-testid="term-definition"
                >
                  <strong>{term.term}</strong> {term.definition}
                </span>,
                document.querySelector(".game") ?? document.body,
              )}
          </span>
        ),
      )}
    </>
  );
}
