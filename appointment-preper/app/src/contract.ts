// The event contract between the agent (June, the model) and the scene.
// Mirrored in ../../SYSTEM.md — change both together.
//
// Agent → scene (update_scene name):
//   "prep.state"  data: PrepState   the whole snapshot; the scene renders only this
//   "prep.say"    data: SayLine     one line for the guide to say/caption
// Scene → agent (scene.send name):
//   "prep.submit_step"      { step, data }   the person finished a step
//   "prep.help"             { step, question? } the person pressed "Help me"
//   "prep.request_report"   { format }       "simple" | "formal"
//
// "chalk" updates (marks over the page) go to chalk.js, inlined in
// index.html, not to this app. They point at the controls' stable ids, which
// SYSTEM.md lists ("What you can point at"); tests/scene-ids.test.ts checks
// that each fixed id there is still in this app.

import {
  isRecord,
  readArray,
  readBoolean,
  readNumber,
  readOneOf,
  readString,
  readStrings,
} from "./scene/json";
import type { JsonValue } from "./scene/types";

export const PREP_STATE = "prep.state";
export const PREP_SAY = "prep.say";
export const SUBMIT_STEP = "prep.submit_step";
export const HELP = "prep.help";
export const REQUEST_REPORT = "prep.request_report";

export const STEPS = [
  "welcome",
  "visit",
  "symptoms",
  "meds",
  "questions",
  "prep",
  "summary",
] as const;
export type Step = (typeof STEPS)[number];

/** Plain-language titles for the step bar. */
export const STEP_TITLES = {
  welcome: "Welcome",
  visit: "About your visit",
  symptoms: "How you feel",
  meds: "Medicines",
  questions: "Your questions",
  prep: "Get ready",
  summary: "Your summary",
} satisfies Record<Step, string>;

export const VISIT_KINDS = [
  "Check-up",
  "New problem",
  "Follow-up",
  "Test or procedure",
  "Specialist",
] as const;
export type VisitKind = (typeof VISIT_KINDS)[number];

export interface Visit {
  who?: string; // "Dr. Patel, family doctor"
  kind?: VisitKind;
  date?: string; // free text the person typed, e.g. "Tuesday the 14th"
  time?: string;
  reason?: string; // in the person's own words
}

export type BodyArea =
  | "head"
  | "neck"
  | "chest"
  | "stomach"
  | "pelvis"
  | "back"
  | "left-arm"
  | "right-arm"
  | "left-hand"
  | "right-hand"
  | "left-leg"
  | "right-leg"
  | "left-foot"
  | "right-foot";

const BODY_AREAS: readonly BodyArea[] = [
  "head",
  "neck",
  "chest",
  "stomach",
  "pelvis",
  "back",
  "left-arm",
  "right-arm",
  "left-hand",
  "right-hand",
  "left-leg",
  "right-leg",
  "left-foot",
  "right-foot",
];

export interface Symptom {
  id: string;
  name: string; // short label, the person's words: "headache behind left eye"
  words?: string; // how it feels, verbatim
  onset?: string; // when it started
  frequency?: string; // how often / how long
  triggers?: string; // what brings it on, better / worse
  impact?: string; // effect on sleep, work, daily life
  severity?: number; // 0–10, only if the person gave it
  areas?: BodyArea[];
}

export interface Med {
  id: string;
  name: string;
  dose?: string;
  howOften?: string;
}

export interface Question {
  id: string;
  text: string;
  selected: boolean;
  mine?: boolean; // written by the person
}

export type IllustrationName =
  | "pill-bottle"
  | "med-list"
  | "id-card"
  | "fasting"
  | "water"
  | "clothing"
  | "clock"
  | "companion"
  | "notebook"
  | "glasses"
  | "phone"
  | "calendar"
  | "thermometer"
  | "car"
  | "stethoscope";

const ILLUSTRATIONS: readonly IllustrationName[] = [
  "pill-bottle",
  "med-list",
  "id-card",
  "fasting",
  "water",
  "clothing",
  "clock",
  "companion",
  "notebook",
  "glasses",
  "phone",
  "calendar",
  "thermometer",
  "car",
  "stethoscope",
];

export interface ChecklistItem {
  id: string;
  title: string; // "Bring all your medicine bottles"
  detail?: string; // one or two plain sentences
  art?: IllustrationName;
  when?: string; // "Night before", "Morning of", "At the visit"
  done?: boolean;
}

export interface SayLine {
  id: string; // unique per line, so the scene speaks each line once
  text: string;
}

export interface Urgent {
  title: string; // "Please get help now"
  message: string; // "Chest pain with trouble breathing needs care right away. Call 911."
}

export interface PrepState {
  step: Step;
  focus?: string; // 1–2 sentence appointment focus
  visit: Visit;
  symptoms: Symptom[];
  meds: Med[];
  allergies: string[];
  questions: Question[];
  checklist: ChecklistItem[];
  gaps: string[]; // things to clarify before the visit
  say?: SayLine;
  urgent?: Urgent | null;
  reportReady?: boolean; // the agent attached the formal report
}

export const EMPTY_STATE: PrepState = {
  step: "welcome",
  visit: {},
  symptoms: [],
  meds: [],
  allergies: [],
  questions: [],
  checklist: [],
  gaps: [],
};

/** Payloads the scene sends for each step. */
export interface StepData {
  welcome: Record<string, never>;
  visit: Visit;
  symptoms: { symptoms: Symptom[] };
  meds: { meds: Med[]; allergies: string[] };
  questions: { questions: Question[] };
  prep: { checklist: ChecklistItem[] };
  summary: Record<string, never>;
}

/** What the scene sends with each input name. */
export interface InputData {
  [SUBMIT_STEP]: StepSubmit;
  [HELP]: { step: Step; question?: string };
  [REQUEST_REPORT]: { format: "simple" | "formal" };
}
export type InputName = keyof InputData;

/** A finished step and its data, as `prep.submit_step` carries it. */
export type StepSubmit = {
  [S in Step]: { step: S; data: StepData[S] };
}[Step];

/**
 * A contract value as JSON. The round trip keeps exactly what JSON can carry
 * (it drops undefined fields), which is what the host passes on.
 */
export function toJson(value: PrepState | InputData[InputName]): JsonValue {
  return JSON.parse(JSON.stringify(value));
}

function readVisit(value: JsonValue | undefined): Visit {
  if (!isRecord(value)) return {};
  return {
    who: readString(value.who),
    kind: readOneOf(value.kind, VISIT_KINDS),
    date: readString(value.date),
    time: readString(value.time),
    reason: readString(value.reason),
  };
}

function readSymptoms(value: JsonValue | undefined): Symptom[] {
  return readArray(value).flatMap((item, i) => {
    if (!isRecord(item)) return [];
    const name = readString(item.name);
    if (name === undefined) return [];
    return [
      {
        id: readString(item.id) ?? `s${i}`,
        name,
        words: readString(item.words),
        onset: readString(item.onset),
        frequency: readString(item.frequency),
        triggers: readString(item.triggers),
        impact: readString(item.impact),
        severity: readNumber(item.severity),
        areas: Array.isArray(item.areas)
          ? item.areas.flatMap((area) => readOneOf(area, BODY_AREAS) ?? [])
          : undefined,
      },
    ];
  });
}

function readMeds(value: JsonValue | undefined): Med[] {
  return readArray(value).flatMap((item, i) => {
    if (!isRecord(item)) return [];
    const name = readString(item.name);
    if (name === undefined) return [];
    return [
      {
        id: readString(item.id) ?? `m${i}`,
        name,
        dose: readString(item.dose),
        howOften: readString(item.howOften),
      },
    ];
  });
}

function readQuestions(value: JsonValue | undefined): Question[] {
  return readArray(value).flatMap((item, i) => {
    if (!isRecord(item)) return [];
    const text = readString(item.text);
    if (text === undefined) return [];
    return [
      {
        id: readString(item.id) ?? `q${i}`,
        text,
        selected: item.selected !== false,
        mine: readBoolean(item.mine),
      },
    ];
  });
}

function readChecklist(value: JsonValue | undefined): ChecklistItem[] {
  return readArray(value).flatMap((item, i) => {
    if (!isRecord(item)) return [];
    const title = readString(item.title);
    if (title === undefined) return [];
    return [
      {
        id: readString(item.id) ?? `c${i}`,
        title,
        detail: readString(item.detail),
        art: readOneOf(item.art, ILLUSTRATIONS),
        when: readString(item.when),
        done: readBoolean(item.done),
      },
    ];
  });
}

/** A line for the guide to say, or undefined. */
export function readSayLine(value: JsonValue | undefined): SayLine | undefined {
  if (!isRecord(value)) return undefined;
  const text = readString(value.text);
  if (text === undefined) return undefined;
  return { id: readString(value.id) ?? text, text };
}

function readUrgent(value: JsonValue | undefined): Urgent | null {
  if (!isRecord(value)) return null;
  const message = readString(value.message);
  if (message === undefined) return null;
  return { title: readString(value.title) ?? "", message };
}

/** Read the agent's untrusted JSON into a well-formed PrepState. */
export function readPrepState(
  value: JsonValue | undefined,
): PrepState | undefined {
  if (!isRecord(value)) return undefined;
  return {
    step: readOneOf(value.step, STEPS) ?? "welcome",
    focus: readString(value.focus),
    visit: readVisit(value.visit),
    symptoms: readSymptoms(value.symptoms),
    meds: readMeds(value.meds),
    allergies: readStrings(value.allergies),
    questions: readQuestions(value.questions),
    checklist: readChecklist(value.checklist),
    gaps: readStrings(value.gaps),
    say: readSayLine(value.say),
    urgent: readUrgent(value.urgent),
    reportReady: value.reportReady === true,
  };
}

/** Read a `prep.submit_step` input, or undefined. Used by the dev stub. */
export function readStepSubmit(
  value: JsonValue | undefined,
): StepSubmit | undefined {
  if (!isRecord(value)) return undefined;
  const step = readOneOf(value.step, STEPS);
  const data = isRecord(value.data) ? value.data : {};
  switch (step) {
    case "welcome":
    case "summary":
      return { step, data: {} };
    case "visit":
      return { step, data: readVisit(data) };
    case "symptoms":
      return { step, data: { symptoms: readSymptoms(data.symptoms) } };
    case "meds":
      return {
        step,
        data: {
          meds: readMeds(data.meds),
          allergies: readStrings(data.allergies),
        },
      };
    case "questions":
      return { step, data: { questions: readQuestions(data.questions) } };
    case "prep":
      return { step, data: { checklist: readChecklist(data.checklist) } };
    default:
      return undefined;
  }
}
