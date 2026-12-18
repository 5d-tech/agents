// One source for the summary's content, rendered three ways: the on-screen
// ReportView, the PDF (pdf.ts) and the spoken version ("Read it to me").
import type { PrepState } from "../../contract";
import { AREA_LABELS } from "../forms/BodyMap";
import type { Block } from "./pdf";

/** The space left at the end of the printed sheet for notes at the visit. */
const NOTES = "Notes from the visit:";

export function visitLine(s: PrepState): string {
  const v = s.visit;
  const when = [v.date, v.time].filter(Boolean).join(" at ");
  return (
    [v.kind, v.who && `with ${v.who}`, when && `on ${when}`]
      .filter(Boolean)
      .join(" ") || "Your upcoming appointment"
  );
}

export function toBlocks(s: PrepState): Block[] {
  const b: Block[] = [
    { kind: "title", text: "My appointment summary" },
    { kind: "subtitle", text: visitLine(s) },
    { kind: "space" },
  ];
  if (s.focus || s.visit.reason) {
    b.push({ kind: "heading", text: "Why I'm going" });
    b.push({ kind: "para", text: s.focus || s.visit.reason || "" });
  }
  if (s.symptoms.length) {
    b.push({ kind: "heading", text: "What I've noticed" });
    for (const sy of s.symptoms) {
      b.push({ kind: "strong", text: sy.name });
      if (sy.words)
        b.push({ kind: "kv", key: "In my words", text: `"${sy.words}"` });
      if (sy.areas?.length)
        b.push({
          kind: "kv",
          key: "Where",
          text: sy.areas.map((a) => AREA_LABELS[a]).join(", "),
        });
      if (sy.onset) b.push({ kind: "kv", key: "Started", text: sy.onset });
      if (sy.frequency)
        b.push({ kind: "kv", key: "How often", text: sy.frequency });
      if (sy.severity !== undefined)
        b.push({
          kind: "kv",
          key: "Worst pain (0-10)",
          text: String(sy.severity),
        });
      if (sy.triggers)
        b.push({ kind: "kv", key: "Better / worse", text: sy.triggers });
      if (sy.impact) b.push({ kind: "kv", key: "Daily life", text: sy.impact });
      b.push({ kind: "space" });
    }
  }
  if (s.meds.length || s.allergies.length) {
    b.push({ kind: "heading", text: "Medicines & allergies" });
    for (const m of s.meds)
      b.push({
        kind: "bullet",
        text: [m.name, m.dose, m.howOften].filter(Boolean).join(" — "),
      });
    if (s.allergies.length)
      b.push({ kind: "kv", key: "Allergies", text: s.allergies.join(", ") });
  }
  const qs = s.questions.filter((q) => q.selected);
  if (qs.length) {
    b.push({ kind: "heading", text: "Questions to ask" });
    for (const q of qs) b.push({ kind: "check", text: q.text });
  }
  if (s.gaps.length) {
    b.push({ kind: "heading", text: "Things to think about before the visit" });
    for (const g of s.gaps) b.push({ kind: "bullet", text: g });
  }
  if (s.checklist.length) {
    b.push({ kind: "heading", text: "Get-ready list" });
    for (const c of s.checklist)
      b.push({
        kind: "check",
        text: `${c.when ? `${c.when}: ` : ""}${c.title}`,
      });
  }
  b.push(
    { kind: "space" },
    { kind: "subtitle", text: NOTES },
    { kind: "space" },
    { kind: "space" },
    { kind: "space" },
  );
  return b;
}

/** The summary as plain sentences for speech: everything the sheet shows,
 * in the same order, without the title and the blank notes area. */
export function toSpeech(s: PrepState): string {
  const parts = ["Here is your summary."];
  for (const block of toBlocks(s)) {
    if (block.kind === "space" || block.kind === "title") continue;
    if (block.kind === "subtitle" && block.text === NOTES) continue;
    parts.push(
      sentence(
        block.kind === "kv" ? `${block.key}: ${block.text}` : block.text,
      ),
    );
  }
  return parts.join(" ");
}

/** `text` ending in a full stop, unless it already ends a sentence. */
function sentence(text: string): string {
  const trimmed = text.trim();
  return /[.!?:"]$/.test(trimmed) ? trimmed : `${trimmed}.`;
}

export const REPORT_FOOTER =
  "Prepared with Appointment Prep. For discussion with your clinician; not medical advice.";
