// The teacher's tools: their definitions (what the model sees) and the
// checks every call goes through before it touches the table. A call that
// fails a check is not applied; the model gets the reason back as the tool
// result and can fix it in the same run.
//
// Write tools become teach ops (shared/teach.ts). Read tools return engine
// facts. Plain assistant text (no tool) becomes a chat reply.

import type { ToolDefinition } from "../../../agent/model.ts";
import { statedNumbers } from "../../../dealer/guard.ts";
import {
  isRecord,
  type Json,
  type JsonRecord,
  parseJson,
  readArray,
  readBoolean,
  readNumber,
  readOneOf,
  readString,
  toJson,
} from "../../../shared/json.ts";
import { halfDeck } from "../coach/coach.ts";
import {
  AID_KEYS,
  ASK_KINDS,
  BINDINGS,
  type Binding,
  BOARD_TEMPLATES,
  MARK_STYLES,
  SHEET_IDS,
  SHEETS,
  type TeachOp,
  TONES,
  TRACK_ITEMS,
  TRACK_LABELS,
  type TrackItem,
  UNTILS,
} from "../contract/teach.ts";
import { EMOTIONS, GESTURES } from "../contract/view.ts";
import { type CardCode, hiLoTag } from "../engine/cards.ts";
import {
  availableActions,
  decksRemaining,
  type GameState,
  trueCount,
} from "../engine/game.ts";
import { handValue } from "../engine/hand.ts";
import { indexCount, recommend } from "../engine/strategy.ts";
import {
  BINDING_PATTERN,
  bindingsIn,
  COUNT_BINDINGS,
  isBinding,
  resolveText,
} from "./bindings.ts";
import type { TeachState } from "./state.ts";

const TARGET_HELP =
  "card:<id> (ids from table_state), hand:<n>, dealer, discard, shoe, count";
const BINDING_HELP = `Live numbers must be written as bindings, never typed: ${BINDINGS.map((b) => `{{${b}}}`).join(", ")}.`;

function fn(
  name: string,
  description: string,
  properties: JsonRecord,
  required: string[] = [],
): ToolDefinition {
  return {
    type: "function",
    function: {
      name,
      description,
      parameters: {
        type: "object",
        properties,
        required,
        additionalProperties: false,
      },
    },
  };
}

const str = (description: string) => ({ type: "string", description });
const oneOf = (values: readonly string[], description: string) => ({
  type: "string",
  enum: [...values],
  description,
});
const until = oneOf(
  UNTILS,
  "How long it stays: until dismissed (default for boards), until the learner's next game action, or until the next deal (default for marks).",
);

export const TEACHER_TOOLS: ToolDefinition[] = [
  fn(
    "table_state",
    "Read the table now: cards with ids and Hi-Lo tags, totals, the book play when it is the learner's turn, the true counts (hidden from the learner unless you reveal them), and what you currently have on screen.",
    {},
  ),
  fn(
    "reply",
    `Talk to the learner: your words appear in your speech bubble beside you (and in the conversation history). This is how you answer questions and explain things. Two to four sentences. Text you write outside a tool call is NOT shown to anyone. ${BINDING_HELP}`,
    {
      text: str("What you say to the learner."),
    },
    ["text"],
  ),
  fn(
    "say",
    `A short remark Delphine says out loud during play (also shown in your speech bubble). One sentence. For explanations, use reply. ${BINDING_HELP}`,
    {
      text: str("What she says."),
      emotion: oneOf(EMOTIONS, "Delivery."),
      gesture: oneOf(GESTURES, "Body language."),
    },
    ["text"],
  ),
  fn(
    "mark",
    `Draw attention to things on the table: glow, circle or pulse, with an optional short label. Targets: ${TARGET_HELP}.`,
    {
      targets: {
        type: "array",
        items: { type: "string" },
        minItems: 1,
        maxItems: 12,
        description: TARGET_HELP,
      },
      style: oneOf(MARK_STYLES, "Visual style."),
      tone: oneOf(
        TONES,
        "info (neutral), good (right), warn (look here / mistake).",
      ),
      label: str("Optional label, a few words."),
      until,
      id: str("Optional id, to replace or clear this mark later."),
    },
    ["targets"],
  ),
  fn(
    "board",
    `Open the lesson board over the felt. Templates: concept (title + short body) or steps (title + 2–6 numbered steps). Keep it short; the table is the lesson. ${BINDING_HELP}`,
    {
      template: oneOf(BOARD_TEMPLATES, "Layout."),
      title: str("Heading."),
      body: str("concept: 1–3 short paragraphs, separated by blank lines."),
      steps: {
        type: "array",
        items: { type: "string" },
        minItems: 2,
        maxItems: 6,
        description: "steps: one short line each.",
      },
      until,
      id: str("Optional id, to update the board in place."),
    },
    ["template", "title"],
  ),
  fn(
    "ask",
    `Ask the learner a question on the table. number: they dial a number. choice: 2–5 buttons. Set expect so the engine grades it: a binding name for numbers (${BINDINGS.join(", ")}) or the 0-based index of the right option. Leave expect out only when there is no single right answer.`,
    {
      kind: oneOf(ASK_KINDS, "Answer widget."),
      prompt: str("The question, one line."),
      options: {
        type: "array",
        items: { type: "string" },
        minItems: 2,
        maxItems: 5,
        description: "choice: the buttons.",
      },
      expect: {
        anyOf: [{ type: "string", enum: [...BINDINGS] }, { type: "integer" }],
        description: "The right answer.",
      },
      hint: str("Optional one-line hint shown under the question."),
    },
    ["kind", "prompt"],
  ),
  fn(
    "pace",
    "Hold the game (no deals or plays) while you explain, or let it go on. The learner can always press Continue. Release the hold when you're done.",
    {
      mode: oneOf(["normal", "hold"], "hold or normal."),
      reason: str("Optional short reason shown while holding."),
    },
    ["mode"],
  ),
  fn(
    "aids",
    "Turn table aids on or off: Hi-Lo tags on the cards, and the counts on the count panel (this round's net, the running count, the true count). Aids give answers away, so take them off when the learner should count alone. The learner has their own switches for these; anything they set themselves is theirs and you can't change it (table_state shows which).",
    {
      tags: { type: "boolean", description: "Show +1 / 0 / −1 on cards." },
      round: { type: "boolean", description: "Show this round's net count." },
      running: { type: "boolean", description: "Show the running count." },
      true: {
        type: "boolean",
        description: "Show the true count and decks left.",
      },
    },
  ),
  fn(
    "sheet",
    `Cheat sheets: reference cards the learner can open any time, generated from this table's rules. ${SHEET_IDS.map((id) => `${id} (${SHEETS[id]})`).join(", ")}. Unlock each one when you start teaching its topic (basics and tags are unlocked from the start). Use open to bring one up on screen right now.`,
    {
      unlock: {
        type: "array",
        items: { type: "string", enum: [...SHEET_IDS] },
        description: "Sheets to unlock.",
      },
      open: {
        type: "string",
        enum: [...SHEET_IDS],
        description: "A sheet to show now.",
      },
    },
  ),
  fn(
    "focus",
    'The lesson panel\'s two guiding lines. goal: what the learner is working on in this lesson (stays until you change it). next: exactly what they should do right now, in a few words ("Deal a hand and watch the tags"); it clears itself on the next deal. Keep next current: a learner who knows what to do next learns faster. null clears either.',
    {
      goal: { type: ["string", "null"], description: "The lesson goal." },
      next: { type: ["string", "null"], description: "What to do right now." },
    },
  ),
  fn(
    "track",
    "Tell the learner what to keep in their head from now on, across cards and hands: this round's count (round), the running count (running), the true count (true). The lesson panel shows it as \"Keep in your head\" for as long as it applies, and the game reminds them as cards come out and when a new shoe starts. Set it BEFORE you will ask about it: you can't ask for the running or true count until the learner has been asked to track it. Pass an empty list when they no longer need to.",
    {
      items: {
        type: "array",
        items: { type: "string", enum: [...TRACK_ITEMS] },
        description: "What to keep in their head.",
      },
    },
    ["items"],
  ),
  fn(
    "hand_history",
    'Read past rounds of this game: cards, outcome, and the count before and after each round. Use it to answer "what was the count then?" or to go back over a hand.',
    {
      last: {
        type: "integer",
        minimum: 1,
        maximum: 20,
        description: "How many recent rounds (default 5).",
      },
    },
  ),
  fn("clear", "Remove things you put on the table, by id or by kind.", {
    ids: { type: "array", items: { type: "string" } },
    scope: oneOf(["marks", "board", "ask", "all"], "Everything of a kind."),
  }),
  fn(
    "pass",
    "Do nothing this time. Use it when the moment doesn't need you; a quiet teacher is better than a chatty one.",
    {},
  ),
];

export type ToolResult =
  | { kind: "op"; op: TeachOp }
  | { kind: "ops"; ops: TeachOp[] }
  | { kind: "read"; result: Json }
  | { kind: "pass" }
  | { kind: "error"; errors: string[] };

export interface ToolContext {
  game: GameState | null;
  teach: TeachState;
  /** Numbers the teacher may write literally (rules, the learner's own words). */
  allowedNumbers: ReadonlySet<number>;
  /** Makes an id for a new element. */
  newId: (prefix: string) => string;
  /** This game's settled rounds (for hand_history), as JSON. */
  history?: readonly Json[];
  /** Every count value the teacher may state in words: the current ones,
   * recent rounds', the last answer's. Built by the lane. */
  counts?: ReadonlySet<number>;
}

/** The tool call's arguments: a JSON object (empty text counts as `{}`). */
function argumentsOf(raw: string): JsonRecord | undefined {
  const parsed = raw.trim() ? parseJson(raw) : {};
  return isRecord(parsed) ? parsed : undefined;
}

const isStr = (v: Json | undefined): v is string =>
  (readString(v)?.trim().length ?? 0) > 0;

/** The strings in `value` that are not blank, or undefined for a non-array. */
function strings(value: Json | undefined): string[] | undefined {
  return readArray(value)?.filter(isStr);
}

function pick<T extends string>(
  value: Json | undefined,
  allowed: readonly T[],
  fallback: T,
): T {
  return readOneOf(value, allowed) ?? fallback;
}

/** A count stated in words ("the count is +3", "running count was −1"). */
const LITERAL_COUNT =
  /\b(?:count|net)(?:'s|\s+(?:is|was|of|at|now|=))\s*(?:now\s+|at\s+)?([+−-]?)(\d+)/gi;

/** Checks one piece of teacher text: bindings exist and have values, the
 * count isn't leaked while an ask waits, and no invented numbers. */
function checkText(
  label: string,
  text: string,
  ctx: ToolContext,
  errors: string[],
  speech = false,
): void {
  for (const name of bindingsIn(text)) {
    if (!isBinding(name)) continue;
    if (ctx.teach.ask && COUNT_BINDINGS.has(name))
      errors.push(
        `${label}: {{${name}}} would give away the answer to the question the learner is answering; wait for their answer.`,
      );
  }
  const resolved = resolveText(text, ctx.game, speech ? "words" : "digits");
  if ("errors" in resolved)
    errors.push(...resolved.errors.map((e) => `${label}: ${e}`));
  const literal = text.replace(BINDING_PATTERN, " ");
  // A count stated in words must be a real one (now, or from a recent
  // round), and none while a question about the count is waiting.
  for (const m of literal.matchAll(LITERAL_COUNT)) {
    const value = (m[1] === "-" || m[1] === "−" ? -1 : 1) * Number(m[2]);
    if (ctx.teach.ask) {
      errors.push(
        `${label}: a question about the count is waiting; don't state the count until they answer.`,
      );
      break;
    }
    if (!ctx.counts?.has(value)) {
      errors.push(
        `${label}: "${m[0].trim()}" isn't a count from this game. Write {{count.running}}, {{count.true}} or {{round.net}} for the current values, or check hand_history.`,
      );
      break;
    }
  }
  const stray = statedNumbers(literal).filter(
    (n) => !ctx.allowedNumbers.has(n),
  );
  if (stray.length)
    errors.push(
      `${label}: the number(s) ${[...new Set(stray)].join(", ")} aren't in this table's facts. Use a binding for live values, or leave the number out.`,
    );
}

function validTarget(target: string, game: GameState | null): boolean {
  if (
    target === "dealer" ||
    target === "discard" ||
    target === "shoe" ||
    target === "count"
  )
    return true;
  const hand = /^hand:(\d)$/.exec(target);
  if (hand) return !!game && Number(hand[1]) < game.hands.length;
  const card = /^card:(.+)$/.exec(target);
  if (card && game)
    return [...game.dealer.ids, ...game.hands.flatMap((h) => h.ids)].includes(
      card[1] ?? "",
    );
  return false;
}

/** What `clear` may clear by kind. */
const CLEAR_SCOPES = ["marks", "board", "ask", "all"] as const;

/** The count a binding asks the learner to keep in their head, if any. */
function trackedBy(binding: Binding): TrackItem | undefined {
  if (binding === "count.running") return "running";
  if (binding === "count.true") return "true";
  return undefined;
}

/** Turns one tool call into a checked op, a read result, or errors. */
export function runTool(
  name: string,
  rawArgs: string,
  ctx: ToolContext,
): ToolResult {
  const a = argumentsOf(rawArgs);
  if (!a) return { kind: "error", errors: ["arguments must be a JSON object"] };
  const errors: string[] = [];
  switch (name) {
    case "table_state":
      return { kind: "read", result: tableFacts(ctx.game, ctx.teach) };
    case "pass":
      return { kind: "pass" };
    case "reply":
      if (!isStr(a.text))
        return { kind: "error", errors: ["text is required"] };
      return replyOp(a.text, ctx);
    case "say": {
      if (!isStr(a.text))
        return { kind: "error", errors: ["text is required"] };
      const text = a.text.trim().slice(0, 300);
      checkText("say.text", text, ctx, errors, true);
      if (errors.length) return { kind: "error", errors };
      return {
        kind: "op",
        op: {
          type: "say",
          id: ctx.newId("s"),
          text,
          emotion: pick(a.emotion, EMOTIONS, "confident"),
          gesture: pick(a.gesture, GESTURES, "none"),
        },
      };
    }
    case "mark": {
      const targets = (strings(a.targets) ?? []).map((t) => t.trim());
      if (!targets.length)
        return { kind: "error", errors: ["targets is required"] };
      const bad = targets.filter((t) => !validTarget(t, ctx.game));
      if (bad.length)
        errors.push(
          `no such target(s) on the table now: ${bad.join(", ")}. Valid: ${TARGET_HELP}; call table_state for card ids.`,
        );
      const label = isStr(a.label) ? a.label.trim().slice(0, 60) : undefined;
      if (label) checkText("mark.label", label, ctx, errors);
      if (errors.length) return { kind: "error", errors };
      const op: Extract<TeachOp, { type: "mark" }> = {
        type: "mark",
        id: isStr(a.id) ? a.id.trim().slice(0, 24) : ctx.newId("m"),
        targets: targets.slice(0, 12),
        style: pick(a.style, MARK_STYLES, "glow"),
        tone: pick(a.tone, TONES, "info"),
        until: pick(a.until, UNTILS, "nextRound"),
      };
      if (label) op.label = label;
      return { kind: "op", op };
    }
    case "board": {
      const template = pick(a.template, BOARD_TEMPLATES, "concept");
      if (!isStr(a.title))
        return { kind: "error", errors: ["title is required"] };
      const title = a.title.trim().slice(0, 80);
      const body = isStr(a.body) ? a.body.trim().slice(0, 900) : undefined;
      const steps = strings(a.steps)
        ?.map((s) => s.trim().slice(0, 160))
        .slice(0, 6);
      if (template === "concept" && !body)
        errors.push("concept boards need a body");
      if (template === "steps" && (!steps || steps.length < 2))
        errors.push("steps boards need 2–6 steps");
      checkText("board.title", title, ctx, errors);
      if (body) checkText("board.body", body, ctx, errors);
      for (const [i, s] of (steps ?? []).entries())
        checkText(`board.steps[${i}]`, s, ctx, errors);
      if (errors.length) return { kind: "error", errors };
      const op: Extract<TeachOp, { type: "board" }> = {
        type: "board",
        id: isStr(a.id) ? a.id.trim().slice(0, 24) : ctx.newId("b"),
        template,
        title,
        until: pick(a.until, UNTILS, "dismissed"),
      };
      if (template === "concept" && body) op.body = body;
      if (template === "steps" && steps) op.steps = steps;
      return { kind: "op", op };
    }
    case "ask": {
      const kind = pick(a.kind, ASK_KINDS, "number");
      if (!isStr(a.prompt))
        return { kind: "error", errors: ["prompt is required"] };
      const prompt = a.prompt.trim().slice(0, 160);
      const options = strings(a.options)
        ?.map((o) => o.trim().slice(0, 60))
        .slice(0, 5);
      const hint = isStr(a.hint) ? a.hint.trim().slice(0, 160) : undefined;
      // expect is a binding (the answer is a live number) or an integer.
      const expectText = readString(a.expect);
      const expectNumber = readNumber(a.expect);
      let binding: Binding | undefined;
      let index: number | undefined;
      if (a.expect === undefined || a.expect === null) {
        // no expected answer
      } else if (expectText !== undefined && isBinding(expectText))
        binding = expectText;
      else if (expectNumber !== undefined && Number.isInteger(expectNumber))
        index = expectNumber;
      else
        errors.push(
          `expect must be a binding name (${BINDINGS.join(", ")}) or an integer`,
        );
      if (kind === "choice") {
        if (!options || options.length < 2)
          errors.push("choice asks need 2–5 options");
        else if (binding !== undefined)
          errors.push(
            "for a choice, expect is the 0-based index of the right option",
          );
        else if (index !== undefined && (index < 0 || index >= options.length))
          errors.push("expect is out of range of the options");
      }
      // A count kept across hands can only be asked for once the learner was
      // told to keep it (or can see it): never quiz them on something they
      // didn't know to track.
      const item = binding === undefined ? undefined : trackedBy(binding);
      if (item && !ctx.teach.track.includes(item) && !ctx.teach.aids[item])
        errors.push(
          `the learner hasn't been asked to keep ${TRACK_LABELS[item]} in their head. First explain it and call track (with "${item}"); ask after they've had a hand or two to do it.`,
        );
      if (kind === "number" && binding !== undefined && ctx.game) {
        const r = resolveText(`{{${binding}}}`, ctx.game, "digits");
        if ("errors" in r) errors.push(...r.errors);
      }
      checkText("ask.prompt", prompt, ctx, errors);
      for (const [i, o] of (options ?? []).entries())
        checkText(`ask.options[${i}]`, o, ctx, errors);
      if (hint) checkText("ask.hint", hint, ctx, errors);
      if (errors.length) return { kind: "error", errors };
      const op: Extract<TeachOp, { type: "ask" }> = {
        type: "ask",
        id: ctx.newId("a"),
        kind,
        prompt,
      };
      if (kind === "choice" && options) op.options = options;
      const expect = binding ?? index;
      if (expect !== undefined) op.expect = expect;
      if (hint) op.hint = hint;
      return { kind: "op", op };
    }
    case "pace": {
      const mode =
        a.mode === "hold" ? "hold" : a.mode === "normal" ? "normal" : undefined;
      if (!mode)
        return { kind: "error", errors: ["mode must be hold or normal"] };
      const reason = isStr(a.reason) ? a.reason.trim().slice(0, 80) : undefined;
      if (reason) checkText("pace.reason", reason, ctx, errors);
      if (errors.length) return { kind: "error", errors };
      const op: Extract<TeachOp, { type: "pace" }> = { type: "pace", mode };
      if (reason && mode === "hold") op.reason = reason;
      return { kind: "op", op };
    }
    case "aids": {
      const op: Extract<TeachOp, { type: "aids" }> = { type: "aids" };
      for (const key of AID_KEYS) {
        const value = readBoolean(a[key]);
        if (value === undefined) continue;
        if (
          ctx.teach.learnerAids.includes(key) &&
          value !== ctx.teach.aids[key]
        )
          errors.push(
            `the learner set "${key}" ${ctx.teach.aids[key] ? "on" : "off"} themselves; leave it, or ask them if they'd like it changed.`,
          );
        else op[key] = value;
      }
      if (errors.length) return { kind: "error", errors };
      if (AID_KEYS.every((k) => op[k] === undefined))
        return {
          kind: "error",
          errors: [`set at least one of ${AID_KEYS.join(", ")}`],
        };
      return { kind: "op", op };
    }
    case "sheet": {
      const requested = readArray(a.unlock) ?? [];
      const unlock = requested.flatMap((v) => {
        const id = readOneOf(v, SHEET_IDS);
        return id === undefined ? [] : [id];
      });
      const open = readOneOf(a.open, SHEET_IDS);
      if (
        unlock.length < requested.length ||
        (a.open !== undefined && open === undefined)
      )
        return {
          kind: "error",
          errors: [`sheets are: ${SHEET_IDS.join(", ")}`],
        };
      if (!unlock.length && !a.open)
        return { kind: "error", errors: ["give unlock and/or open"] };
      const op: Extract<TeachOp, { type: "sheet" }> = { type: "sheet" };
      if (unlock.length) op.unlock = unlock;
      if (open !== undefined) op.open = open;
      return { kind: "op", op };
    }
    case "focus": {
      // (Older calls used `text` for the goal.)
      const goal = a.goal !== undefined ? a.goal : a.text;
      const ops: TeachOp[] = [];
      for (const [field, value, type] of [
        ["goal", goal, "focus"],
        ["next", a.next, "next"],
      ] as const) {
        if (value === undefined) continue;
        if (value === null) {
          ops.push({ type, text: null });
          continue;
        }
        if (!isStr(value)) {
          errors.push(`${field} must be a string or null`);
          continue;
        }
        const text = value.trim().slice(0, 110);
        checkText(`focus.${field}`, text, ctx, errors);
        ops.push({ type, text });
      }
      if (errors.length) return { kind: "error", errors };
      if (!ops.length)
        return { kind: "error", errors: ["give goal and/or next"] };
      const [only] = ops;
      return ops.length === 1 && only
        ? { kind: "op", op: only }
        : { kind: "ops", ops };
    }
    case "track": {
      const requested = readArray(a.items);
      if (!requested)
        return {
          kind: "error",
          errors: ["items is required (an empty list stops tracking)"],
        };
      const items = requested.flatMap((i) => {
        const item = readOneOf(i, TRACK_ITEMS);
        return item === undefined ? [] : [item];
      });
      if (items.length < requested.length)
        return {
          kind: "error",
          errors: [`items are: ${TRACK_ITEMS.join(", ")}`],
        };
      return { kind: "op", op: { type: "track", items } };
    }
    case "hand_history": {
      const requested = readNumber(a.last);
      const last =
        requested !== undefined && Number.isInteger(requested)
          ? Math.min(20, Math.max(1, requested))
          : 5;
      return { kind: "read", result: ctx.history?.slice(-last) ?? [] };
    }
    case "clear": {
      const ids = strings(a.ids);
      const scope = readOneOf(a.scope, CLEAR_SCOPES);
      if (!ids?.length && !scope)
        return { kind: "error", errors: ["give ids or a scope"] };
      const op: Extract<TeachOp, { type: "clear" }> = { type: "clear" };
      if (ids?.length) op.ids = ids;
      if (scope) op.scope = scope;
      return { kind: "op", op };
    }
    default:
      return { kind: "error", errors: [`unknown tool ${name}`] };
  }
}

/** A chat reply (the model's plain text), checked like any other text. */
export function replyOp(text: string, ctx: ToolContext): ToolResult {
  const clean = text
    .replace(/[*_`#>]/g, "")
    .trim()
    .slice(0, 1200);
  if (!clean) return { kind: "pass" };
  const errors: string[] = [];
  checkText("reply", clean, ctx, errors);
  if (errors.length) return { kind: "error", errors };
  return { kind: "op", op: { type: "reply", id: ctx.newId("r"), text: clean } };
}

/** What `table_state` returns. Counts are always there for the teacher;
 * `learnerCanSee` says whether the learner can see them right now. */
export function tableFacts(
  game: GameState | null,
  teach: TeachState,
): JsonRecord {
  if (!game) return { phase: "no game" };
  const card = (code: CardCode, id: string): JsonRecord => ({
    id: `card:${id}`,
    card: code,
    tag: hiLoTag(code),
  });
  const holeHidden = game.dealer.cards.length >= 2 && !game.dealer.holeRevealed;
  const facts: JsonRecord = {
    phase: game.phase,
    round: game.round,
    bankroll: game.bankroll,
    hands: game.hands.map((h, i) => {
      const hand: JsonRecord = {
        target: `hand:${i}`,
        cards: h.cards.map((c, j) => card(c, h.ids[j] ?? "")),
        total: handValue(h.cards).total,
        soft: handValue(h.cards).soft,
        bet: h.bet,
      };
      if (h.outcome) hand.outcome = h.outcome;
      hand.active = game.phase === "playerTurn" && i === game.activeHand;
      return hand;
    }),
    dealer: {
      cards: game.dealer.cards.map((c, i) =>
        i === 1 && holeHidden
          ? { id: `card:${game.dealer.ids[i]}`, card: "face down" }
          : card(c, game.dealer.ids[i] ?? ""),
      ),
    },
    count: {
      running: game.count.running,
      roundNet: game.count.roundNet,
      trueCount: indexCount(trueCount(game)) || 0,
      decksLeft: halfDeck(decksRemaining(game)),
      cardsSeen: game.count.seen,
      learnerCanSee: teach.ask
        ? "nothing (a question is waiting)"
        : AID_KEYS.filter((k) => k !== "tags" && teach.aids[k]),
    },
    onScreen: {
      pace: teach.pace,
      aids: toJson(teach.aids),
      aidsTheLearnerSetThemselves: teach.learnerAids,
      cheatSheetsUnlocked: teach.sheets,
      marks: toJson(
        teach.marks.map((m) => ({
          id: m.id,
          targets: m.targets,
          label: m.label,
        })),
      ),
      board: teach.board
        ? { id: teach.board.id, title: teach.board.title }
        : null,
      ask: teach.ask ? { id: teach.ask.id, prompt: teach.ask.prompt } : null,
      focus: teach.focus,
      next: teach.next,
      keepInHead: teach.track,
    },
  };
  const hand = game.hands[game.activeHand];
  const up = game.dealer.cards[0];
  if (game.phase === "playerTurn" && hand && up) {
    const rec = recommend(
      hand.cards,
      up,
      availableActions(game),
      game.rules,
      trueCount(game),
      false,
    );
    facts.bookPlay = { situation: rec.situation, play: rec.basic };
  }
  return facts;
}
