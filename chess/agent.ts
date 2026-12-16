// Runtime-backed chess — a runnable portal.v1 agent that asks the Agency
// runtime's token broker for Black's move. The board is rendered as inert HTML;
// moves are entered in standard algebraic notation (SAN), and the durable
// state is a FEN string so chess.js can reconstruct every position exactly.
//
//   TOKENS_URL=http://localhost:3000/api/tokens/v1 \
//   AGRT_AUTH_TOKEN=... bun chess/agent.ts [--port 4748]

import { picAccessFrom } from "@5d-tech/agent-core";
import {
  type AgentEvent,
  type AgentServer,
  createAgentServer,
  htmlBlock,
  type JsonObject,
  type JsonValue,
  parseJsonObjectText,
  parseJsonText,
  promptText,
  textBlock,
} from "@portal-protocol/core/v1";
import { Chess, type Color, type PieceSymbol, type Square } from "chess.js";

const FILES = "abcdefgh";
const STATE_NOTICE = "chess.fen";
const DEFAULT_MODEL = "deepseek-v4-flash";
// Reasoning models can consume more than a handful of tokens before emitting
// the SAN tool call. A small limit makes an otherwise valid turn end with a
// truncated, move-less completion.
const TOKEN_LIMIT = 64;
const AI_RETRY_TOKEN_LIMIT = 128;
// How long one broker call may take before the turn gives up. Generous for a
// 64-token completion (they land in well under a second) while still failing
// fast enough that a user is told something went wrong rather than watching an
// idle transcript. Must stay well below Bun's 300s default fetch timeout,
// which is the behaviour this replaces.
const COMPLETION_TIMEOUT_MS = 30_000;
const PLAY_MOVE_TOOL = {
  type: "function",
  function: {
    name: "play_move",
    description: "Submit one chess move in standard algebraic notation (SAN).",
    parameters: {
      type: "object",
      properties: { san: { type: "string", description: "The SAN move." } },
      required: ["san"],
      additionalProperties: false,
    },
  },
} as const;
const AI_PLAY_MOVE_TOOL = {
  type: "function",
  function: {
    name: "play_move",
    description: "Submit a SAN move and one short, playful chess taunt.",
    parameters: {
      type: "object",
      properties: {
        san: { type: "string", description: "The SAN move." },
        commentary: {
          type: "string",
          description: "One brief, good-natured bit of chess trash talk.",
        },
      },
      required: ["san", "commentary"],
      additionalProperties: false,
    },
  },
} as const;

/** The OpenAI-compatible request used by the runtime token broker. */
export type RuntimeCompletionRequest = {
  model: string;
  messages: { role: "system" | "user"; content: string }[];
  max_tokens: number;
  temperature: number;
  tools?: readonly unknown[];
  tool_choice?: "auto" | "required";
};

/** A narrow completion client so tests can provide a deterministic model. */
export type ChessMoveProvider = (
  fen: string,
  signal: AbortSignal,
) => Promise<string | null | AiMoveResolution>;

/** Model result for an AI turn: SAN plus optional visible trash talk. */
export type AiMoveResolution = {
  san: string;
  text: string | null;
};

/** Converts a user's natural-language move description into model output. */
export type HumanMoveProvider = (
  input: string,
  fen: string,
  signal: AbortSignal,
) => Promise<string | null | HumanMoveResolution>;

/** Model result for a human turn: optional SAN plus visible conversational text. */
export type HumanMoveResolution = {
  san: string | null;
  text: string | null;
};

/** Returns the standard starting FEN used by chess.js. */
export function initialFen(): string {
  return new Chess().fen();
}

/** Applies one legal SAN move and returns the updated FEN. */
export function applySanMove(fen: string, san: string): string {
  const chess = new Chess(fen);
  chess.move(san, { strict: true });
  return chess.fen();
}

/** Applies an AI SAN-shaped move without checking chess legality. */
export function applyAiSanMove(fen: string, san: string): string {
  if (!isSanNotation(san)) {
    throw new Error(`AI move is not SAN-shaped: ${san}`);
  }
  const fields = fen.split(" ");
  const board = new Chess(fen).board();
  const turn = fields[1] === "b" ? "b" : "w";
  const normalized = san
    .trim()
    .replace(/^0-0(-0)?$/, (match) => match.replaceAll("0", "O"));
  const castle = normalized === "O-O" || normalized === "O-O-O";
  const destination = castle
    ? turn === "w"
      ? normalized === "O-O"
        ? "g1"
        : "c1"
      : normalized === "O-O"
        ? "g8"
        : "c8"
    : normalized.match(/[a-h][1-8](?:=[QRBN])?[+#]?$/)?.[0]?.slice(0, 2);
  if (!destination) throw new Error(`AI move has no destination: ${san}`);

  const pieceLetter = castle
    ? "K"
    : /^[KQRBN]/.test(normalized)
      ? (normalized[0] ?? "P")
      : "P";
  const destinationFile = FILES.indexOf(destination[0] ?? "");
  const destinationRank = Number(destination[1]);
  const promotion = normalized.match(/=([QRBN])/i)?.[1]?.toLowerCase();
  const sourceHint = castle
    ? ""
    : normalized
        .slice(0, normalized.lastIndexOf(destination))
        .replace(/^[KQRBN]/, "")
        .replace("x", "");
  const sources: Array<{ rank: number; file: number; score: number }> = [];
  for (let rank = 0; rank < 8; rank += 1) {
    for (let file = 0; file < 8; file += 1) {
      const piece = board[rank]?.[file];
      if (
        piece?.color === turn &&
        piece.type.toUpperCase() === pieceLetter &&
        (!sourceHint ||
          sourceHint === FILES[file] ||
          sourceHint === String(8 - rank))
      ) {
        const sourceRank = 8 - rank;
        // SAN pawn moves identify the destination file, so prefer the pawn
        // already on that file. This keeps `d5` attached to d7 instead of
        // whichever pawn happens to appear first in the FEN scan.
        const filePenalty =
          pieceLetter === "P" && file !== destinationFile ? 100 : 0;
        const directionPenalty =
          pieceLetter === "P" &&
          (turn === "b"
            ? sourceRank <= destinationRank
            : sourceRank >= destinationRank)
            ? 50
            : 0;
        sources.push({
          rank,
          file,
          score:
            filePenalty +
            directionPenalty +
            Math.abs(sourceRank - destinationRank),
        });
      }
    }
  }
  sources.sort((left, right) => left.score - right.score);
  const source = sources[0] ?? null;

  const nextBoard = board.map((row) => row.map((piece) => piece));
  const movingPiece = source ? nextBoard[source.rank]?.[source.file] : null;
  const sourceRow = source ? nextBoard[source.rank] : undefined;
  const destinationRow = nextBoard[8 - destinationRank];
  if (!destinationRow) throw new Error(`AI destination is off board: ${san}`);
  if (source && movingPiece && sourceRow) sourceRow[source.file] = null;
  // SAFETY: chess.js types these three as string-literal unions, and all three
  // values were derived from a SAN token this function already validated:
  // `destination` is a file+rank pair matched by the SAN regex, `turn` is
  // narrowed to "b" | "w" above, and the piece letter comes from the same
  // match. The regex cannot express the union, so the check happens in code and
  // the types are asserted here.
  destinationRow[destinationFile] = {
    square: destination as Square,
    color: turn as Color,
    type: (promotion ?? pieceLetter.toLowerCase()) as PieceSymbol,
  };

  if (castle && source) {
    const rookSourceFile = normalized === "O-O" ? 7 : 0;
    const rookDestinationFile = normalized === "O-O" ? 5 : 3;
    const castleRow = nextBoard[source.rank];
    if (castleRow) {
      castleRow[rookDestinationFile] = castleRow[rookSourceFile] ?? null;
      castleRow[rookSourceFile] = null;
    }
  }

  const placement = nextBoard
    .map((row) => {
      let empty = 0;
      let result = "";
      for (const piece of row) {
        if (!piece) {
          empty += 1;
        } else {
          if (empty) result += String(empty);
          empty = 0;
          result += piece.color === "w" ? piece.type.toUpperCase() : piece.type;
        }
      }
      return result + (empty ? String(empty) : "");
    })
    .join("/");
  const nextTurn = turn === "w" ? "b" : "w";
  const fullmove = Number(fields[5] ?? "1") + (turn === "b" ? 1 : 0);
  return `${placement} ${nextTurn} - - 0 ${fullmove}`;
}

/** Returns the current game's legal SAN moves, useful for tests and callers. */
export function legalSanMoves(fen: string): string[] {
  return new Chess(fen).moves();
}

/** Escapes text inserted into the inert board card. */
function escapeHtml(value: string): string {
  return value.replace(
    /[&<>"']/g,
    (character) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        character
      ] ?? character,
  );
}

/** Renders a FEN position as an inert HTML board, with White at the bottom. */
export function renderBoard(fen: string, caption: string): string {
  const chess = new Chess(fen);
  const cells: string[] = [];
  // chess.js returns rows from rank 8 to rank 1; HTML lays them out top to
  // bottom, so this order keeps Black at the top and White at the bottom.
  cells.push('<div class="corner" style="grid-row:1;grid-column:1"></div>');
  for (let file = 0; file < 8; file += 1) {
    cells.push(
      `<span class="file-label" style="grid-row:1;grid-column:${file + 2}">${FILES[file]}</span>`,
    );
  }
  cells.push('<div class="corner" style="grid-row:1;grid-column:10"></div>');
  for (let rank = 0; rank < 8; rank += 1) {
    const gridRow = rank + 2;
    const rankLabel = 8 - rank;
    cells.push(
      `<span class="rank-label" style="grid-row:${gridRow};grid-column:1">${rankLabel}</span>`,
    );
    for (let file = 0; file < 8; file += 1) {
      const piece = chess.board()[rank]?.[file];
      const square = `${FILES[file]}${8 - rank}`;
      const light = (file + 7 - rank) % 2 === 1;
      const glyph = piece ? pieceGlyph(piece.color, piece.type) : "";
      cells.push(
        `<div class="sq ${light ? "l" : "d"}" style="grid-row:${gridRow};grid-column:${file + 2}" data-square="${square}">${glyph}</div>`,
      );
    }
    cells.push(
      `<span class="rank-label" style="grid-row:${gridRow};grid-column:10">${rankLabel}</span>`,
    );
  }
  cells.push('<div class="corner" style="grid-row:10;grid-column:1"></div>');
  for (let file = 0; file < 8; file += 1) {
    cells.push(
      `<span class="file-label" style="grid-row:10;grid-column:${file + 2}">${FILES[file]}</span>`,
    );
  }
  cells.push('<div class="corner" style="grid-row:10;grid-column:10"></div>');
  return `<style>
    :root { color-scheme: light; }
    * { box-sizing: border-box; margin: 0; }
    body { font-family: system-ui, sans-serif; }
    .caption { padding: 6px 2px; font-size: 13px; color: #333; }
    .board { display: grid; grid-template-columns: 20px repeat(8, 56px) 20px;
             grid-template-rows: 20px repeat(8, 56px) 20px; width: 488px; }
    .file-label, .rank-label { display: flex; align-items: center;
          justify-content: center; color: #333; font-size: 12px; font-weight: 600; }
    .rank-label { width: 20px; height: 56px; }
    .sq { width: 56px; height: 56px; display: flex; align-items: center;
          justify-content: center; font-size: 40px; line-height: 1; }
    .l { background: #eeeed2; } .d { background: #769656; }
  </style>
  <div class="caption">${escapeHtml(caption)}</div>
  <div class="board">${cells.join("")}</div>`;
}

/** Maps a chess.js piece to the Unicode glyph used by the board card. */
function pieceGlyph(color: "w" | "b", type: string): string {
  // A Map, because the key is built at runtime from a color and a piece type:
  // `Map.get` accepts that string and reports the miss, where an object index
  // would need an open dictionary type to allow the lookup at all.
  const glyphs = new Map([
    ["wK", "♔"],
    ["wQ", "♕"],
    ["wR", "♖"],
    ["wB", "♗"],
    ["wN", "♘"],
    ["wP", "♙"],
    ["bK", "♚"],
    ["bQ", "♛"],
    ["bR", "♜"],
    ["bB", "♝"],
    ["bN", "♞"],
    ["bP", "♟"],
  ]);
  return glyphs.get(`${color}${type.toUpperCase()}`) ?? "";
}

/** Creates a display-only board card; the user moves by sending a prompt. */
function boardCard(fen: string, caption: string) {
  return htmlBlock(renderBoard(fen, caption), {
    title: "Runtime Chess",
    height: 500,
  });
}

/** Reconstructs the latest FEN from the durable agent event history. */
function fenFromHistory(history: readonly AgentEvent[]): string {
  for (let index = history.length - 1; index >= 0; index -= 1) {
    const payload = history[index]?.payload;
    if (payload?.type === "notice" && payload.kind === STATE_NOTICE) {
      try {
        const fen = readString(parseJsonText(payload.message));
        if (fen !== undefined) {
          new Chess(fen);
          return fen;
        }
      } catch {
        // Ignore malformed or stale state and fall back to the opening position.
      }
    }
  }
  return initialFen();
}

/** Finds a legal SAN token in free-form user text. */
export function parseSanMove(
  text: string | null | undefined,
  fen: string,
): string | null {
  if (!text) return null;
  const legalMoves = legalSanMoves(fen);
  const candidates = text
    .split(/\s+/)
    .map((token) => token.replace(/^[^A-Za-z0-9O]+|[^A-Za-z0-9+#=-]+$/g, ""))
    .filter(Boolean)
    .reverse();
  for (const candidate of candidates) {
    const normalized = candidate.replace(/^0-0(-0)?$/, (value) =>
      value.replaceAll("0", "O"),
    );
    const match = legalMoves.find((move) => move === normalized);
    if (match) return match;
  }
  return null;
}

/** Converts simple piece-name input such as `Knight F3` into legal SAN. */
export function parseHumanReadableMove(
  text: string | null | undefined,
  fen: string,
): string | null {
  if (!text) return null;
  const match = text
    .trim()
    .toLowerCase()
    .match(
      /^(king|queen|rook|bishop|knight|pawn|[kqrbnp])(?:\s+(captures?|takes?)(?:\s+(?:on|at))?)?\s*([a-h][1-8])$/,
    );
  if (!match) return null;
  // Keyed by whatever the player typed, so the lookup is a Map (see pieceGlyph).
  const pieceLetters = new Map([
    ["king", "K"],
    ["queen", "Q"],
    ["rook", "R"],
    ["bishop", "B"],
    ["knight", "N"],
    ["pawn", ""],
    ["k", "K"],
    ["q", "Q"],
    ["r", "R"],
    ["b", "B"],
    ["n", "N"],
    ["p", ""],
  ]);
  const prefix = pieceLetters.get(match[1] ?? "") ?? "";
  const captureRequested = match[2] !== undefined;
  const destination = match[3] ?? "";
  return (
    legalSanMoves(fen).find(
      (move) =>
        move.startsWith(prefix) &&
        move.replace(/[+#]$/, "").endsWith(destination) &&
        (captureRequested ? move.includes("x") : !move.includes("x")),
    ) ?? null
  );
}

/** Sends one text completion request through the runtime token broker. */
async function runtimeCompletion(
  request: RuntimeCompletionRequest,
  signal: AbortSignal,
  env: Record<string, string | undefined>,
): Promise<CompletionResult> {
  const { tokensUrl, bearer: authToken } = picAccessFrom(env);
  if (!tokensUrl || !authToken) {
    throw new Error(
      "TOKENS_URL and AGRT_AUTH_TOKEN are required for runtime chess",
    );
  }
  const completionUrl = `${tokensUrl.replace(/\/$/, "")}/chat/completions`;
  console.info(`[chess] POST ${completionUrl} model=${request.model}`);
  let response: Response;
  // The turn's own cancellation, plus a deadline of our own. Without the
  // deadline this inherits Bun's 300s default fetch timeout, which is far
  // longer than any legitimate completion and turns a broker or network fault
  // into a five-minute silent stall before the user is told anything.
  const deadline = AbortSignal.timeout(COMPLETION_TIMEOUT_MS);
  try {
    response = await fetch(completionUrl, {
      method: "POST",
      headers: {
        authorization: `Bearer ${authToken}`,
        "content-type": "application/json",
      },
      body: JSON.stringify(request),
      signal: AbortSignal.any([signal, deadline]),
    });
  } catch (error) {
    console.error(
      `[chess] request failed ${completionUrl}: ${error instanceof Error ? error.message : String(error)}`,
    );
    // Name our own deadline rather than letting a bare `TimeoutError: The
    // operation timed out.` reach the transcript. That message says nothing
    // about which call failed or how long it waited, and it is what the user
    // ends up reading when a turn dies.
    if (deadline.aborted && !signal.aborted) {
      throw new Error(
        `the model call exceeded its ${COMPLETION_TIMEOUT_MS}ms deadline`,
      );
    }
    throw error;
  }
  console.info(`[chess] response ${response.status} ${completionUrl}`);
  if (!response.ok) {
    throw new Error(`runtime token broker returned HTTP ${response.status}`);
  }
  const responseText = await response.text();
  console.info(`[chess] response body ${responseText.slice(0, 1000)}`);
  return completionResult(responseText);
}

/** The visible text and optional SAN tool result from a model response. */
type CompletionResult = { move: string | null; text: string | null };

/**
 * Reads a string field, or undefined when it is absent or another type.
 *
 * The broker speaks the OpenAI chat-completions shape, but this agent is
 * talking to whatever model the platform routed it to. Every field below is
 * therefore read rather than asserted: a response that omits one, or sends a
 * number where a string belongs, degrades to "no move, no text" instead of
 * reaching the board as a lie.
 *
 * Both readers test by identity against a coercion rather than with `typeof`,
 * which asks about a representation instead of the value's contract. The SDK
 * has the same two guards internally; they are not exported yet, so an example
 * that must stay self-contained repeats them. See the PR notes.
 */
function readString(value: JsonValue | undefined): string | undefined {
  return String(value) === value ? value : undefined;
}

/** True when a JSON value is an object and not an array. */
function isObject(value: JsonValue | undefined): value is JsonObject {
  return (
    value !== null &&
    value !== undefined &&
    !Array.isArray(value) &&
    Object.prototype.toString.call(value) === "[object Object]"
  );
}

/** Reads a nested object field, or undefined when it is not an object. */
function readObject(value: JsonValue | undefined): JsonObject | undefined {
  return isObject(value) ? value : undefined;
}

/**
 * Flattens a `content` field into the text it carries.
 *
 * Two shapes are in the wild: a plain string, and the multi-part array whose
 * `text` members concatenate. Anything else contributes nothing.
 */
function contentToText(content: JsonValue | undefined): string | null {
  const direct = readString(content);
  if (direct !== undefined) return direct.trim() || null;
  if (!Array.isArray(content)) return null;
  const joined = content
    .map((part) => readString(readObject(part)?.text) ?? "")
    .join("")
    .trim();
  return joined || null;
}

/** The text a choice shows the user, from either the completion or chat shape. */
function visibleText(choice: JsonObject): string | null {
  const direct = readString(choice.text)?.trim();
  if (direct) return direct;
  return contentToText(readObject(choice.message)?.content);
}

/**
 * Reads the SAN tool call's arguments.
 *
 * `arguments` is a JSON *string* in the OpenAI shape, but several
 * OpenAI-compatible servers send the decoded object instead, so both are
 * accepted. A string that is not valid JSON yields no arguments.
 */
function toolArguments(choice: JsonObject): JsonObject | undefined {
  const toolCalls = readObject(choice.message)?.tool_calls;
  if (!Array.isArray(toolCalls)) return undefined;
  const fnArguments = readObject(readObject(toolCalls[0])?.function)?.arguments;
  const asObject = readObject(fnArguments);
  if (asObject !== undefined) return asObject;
  const asText = readString(fnArguments);
  if (asText === undefined) return undefined;
  return parseJsonObjectText(asText);
}

/** Extracts visible text and a SAN string from a model response body. */
function completionResult(bodyText: string): CompletionResult {
  const empty: CompletionResult = { move: null, text: null };
  const choices = parseJsonObjectText(bodyText)?.choices;
  if (!Array.isArray(choices)) return empty;
  const choice = readObject(choices[0]);
  if (choice === undefined) return empty;

  const args = toolArguments(choice);
  const toolSan = readString(args?.san)?.trim();
  if (toolSan !== undefined && isSanNotation(toolSan)) {
    return {
      move: toolSan,
      text: readString(args?.commentary)?.trim() ?? visibleText(choice),
    };
  }

  const text = visibleText(choice);
  if (text === null) return empty;
  // A model that ignored the tool sometimes answers with the bare move.
  return isSanNotation(text)
    ? { move: text, text: null }
    : { move: null, text };
}

/**
 * True when a provider answered with the bare-SAN shorthand.
 *
 * Both provider seams accept either a plain SAN string or the fuller
 * resolution object, which keeps a test provider as short as
 * `async () => "e5"`. Discriminating the two is a question about the value's
 * own contract, so it is asked once here — by identity against the string
 * coercion, the same technique the SDK's JSON guards use.
 */
function isSanShorthand<T>(raw: string | T): raw is string {
  return String(raw) === raw;
}

/** Normalizes a human-turn provider reply into its resolution form. */
function toHumanResolution(
  raw: string | null | HumanMoveResolution,
): HumanMoveResolution | null {
  if (raw === null) return null;
  return isSanShorthand(raw) ? { san: raw, text: null } : raw;
}

/** Normalizes an AI-turn provider reply into its resolution form. */
function toAiResolution(
  raw: string | null | AiMoveResolution,
): AiMoveResolution | null {
  if (raw === null) return null;
  if (!isSanShorthand(raw)) return raw;
  return raw ? { san: raw, text: null } : null;
}

/** Returns whether a string has the shape of standard algebraic notation. */
export function isSanNotation(value: string): boolean {
  return /^(?:O-O(?:-O)?|[KQRBN]?(?:[a-h]|[1-8])?(?:x)?[a-h][1-8](?:=[QRBN])?[+#]?)$/.test(
    value.trim().replace(/^0-0(-0)?$/, (match) => match.replaceAll("0", "O")),
  );
}

/** Requests one legal Black SAN move from the runtime token broker. */
export async function runtimeChessMove(
  fen: string,
  signal: AbortSignal,
  env: Record<string, string | undefined> = process.env,
): Promise<string | null | AiMoveResolution> {
  const request = {
    model: env.TOKENS_MODEL?.trim() || DEFAULT_MODEL,
    messages: [
      {
        role: "system" as const,
        content:
          "You play Black in chess. Submit exactly one move using the play_move tool, " +
          "and include one short, playful bit of trash talk with each move. Keep it witty, " +
          "confident, and good-natured—never hateful or abusive. The SAN may be impossible " +
          "for the position; only its SAN shape matters. Do not put the trash talk in the " +
          "tool argument.",
      },
      { role: "user" as const, content: `Current position in FEN: ${fen}` },
    ],
    max_tokens: TOKEN_LIMIT,
    temperature: 0.2,
    tools: [AI_PLAY_MOVE_TOOL],
    tool_choice: "required" as const,
  } satisfies RuntimeCompletionRequest;
  const result = await runtimeCompletion(request, signal, env);
  if (result.move) return { san: result.move, text: result.text };

  // Some reasoning providers finish without a tool call when the first
  // completion is truncated. Retry the AI turn with a larger budget rather
  // than discarding the already-accepted human move.
  const retry = await runtimeCompletion(
    { ...request, max_tokens: AI_RETRY_TOKEN_LIMIT },
    signal,
    env,
  );
  return retry.move ? { san: retry.move, text: retry.text } : null;
}

/** Converts a human-readable move into SAN through the runtime token broker. */
export async function runtimeHumanMove(
  input: string,
  fen: string,
  signal: AbortSignal,
  env: Record<string, string | undefined> = process.env,
): Promise<HumanMoveResolution> {
  const result = await runtimeCompletion(
    {
      model: env.TOKENS_MODEL?.trim() || DEFAULT_MODEL,
      messages: [
        {
          role: "system",
          content:
            "Convert the user's human-readable chess move into exactly one standard algebraic notation (SAN) move. " +
            "Return only SAN, with no explanation. For example, 'Pawn E4' becomes 'e4', 'Knight F3' becomes 'Nf3', " +
            "'Pawn captures on E5' becomes 'fxe5' when the pawn on f4 can capture there, and 'castle kingside' becomes 'O-O'. " +
            "If the input is not a chess move, return INVALID.",
        },
        { role: "user", content: `Position FEN: ${fen}\nUser move: ${input}` },
      ],
      max_tokens: TOKEN_LIMIT,
      temperature: 0,
      tools: [PLAY_MOVE_TOOL],
      tool_choice: "auto",
    },
    signal,
    env,
  );
  return { san: result.move, text: result.text };
}

/** Builds the runtime-backed chess agent. A provider override keeps tests offline. */
export function createChessAgent(
  options: {
    moveProvider?: ChessMoveProvider;
    humanMoveProvider?: HumanMoveProvider;
  } = {},
): AgentServer {
  const moveProvider = options.moveProvider ?? runtimeChessMove;
  const humanMoveProvider =
    options.humanMoveProvider ??
    ((input, fen, signal) => runtimeHumanMove(input, fen, signal));
  return createAgentServer({
    name: "hallucination-chess",
    description:
      "Play legal chess against an LLM backed by the Agency runtime token broker. " +
      'You are White; describe your move naturally, like "Pawn E4" or "Knight F3".',
    capabilities: ["htmlSnippets"],
    runTurn: async (ctx) => {
      const fen = fenFromHistory(ctx.history);
      const input = promptText(ctx).trim();
      const message = ctx.message();

      if (!input) {
        ctx.notice(STATE_NOTICE, JSON.stringify(fen));
        message.end([
          textBlock(
            'You are White. Reply with a legal SAN move like "e4" or "Nf3".',
          ),
          boardCard(fen, "Your move (White)"),
        ]);
        return;
      }

      const conversion = toHumanResolution(
        await humanMoveProvider(input, fen, ctx.signal),
      );
      const convertedMove = conversion?.san ?? null;
      // The model performs the natural-language conversion first. Accepting a
      // legal SAN token from the original input as a fallback keeps standard
      // notation reliable if the converter adds formatting or fails to echo it.
      const describedMove = parseHumanReadableMove(input, fen);
      const convertedSan = parseSanMove(convertedMove, fen);
      const humanMove = describedMove
        ? // A converter can return a legal move for the wrong piece (for
          // example `c3` for `Knight C3`). Preserve the user's piece intent.
          convertedSan === describedMove
          ? convertedSan
          : describedMove
        : (convertedSan ??
          (isSanNotation(input) ? parseSanMove(input, fen) : null));
      if (!humanMove) {
        ctx.notice(STATE_NOTICE, JSON.stringify(fen));
        const conversationalText = conversion?.text ?? null;
        message.end([
          textBlock(
            conversationalText ??
              `Let's play chess! Please make a legal move such as "e4", "Nf3", or "Knight F3".`,
          ),
          boardCard(fen, "Your move (White)"),
        ]);
        return;
      }

      const afterHuman = applySanMove(fen, humanMove);
      const humanGame = new Chess(afterHuman);
      if (humanGame.isGameOver()) {
        ctx.notice(STATE_NOTICE, JSON.stringify(afterHuman));
        message.end([
          textBlock(`You played ${humanMove} — game over.`),
          boardCard(afterHuman, "Game over"),
        ]);
        return;
      }

      const aiResolution = toAiResolution(
        await moveProvider(afterHuman, ctx.signal),
      );
      const aiMove = aiResolution?.san.trim() ?? null;
      const aiText = aiResolution?.text;
      if (!aiMove || !isSanNotation(aiMove)) {
        ctx.notice(STATE_NOTICE, JSON.stringify(afterHuman));
        message.end([
          textBlock(
            `You played ${humanMove}, but I couldn't choose a SAN move. Your move was accepted; please make your next move.`,
          ),
          boardCard(afterHuman, "Your move (White)"),
        ]);
        return;
      }
      let nextFen: string;
      try {
        nextFen = applyAiSanMove(afterHuman, aiMove);
      } catch {
        ctx.notice(STATE_NOTICE, JSON.stringify(afterHuman));
        message.end([
          textBlock(
            `I chose ${aiMove}, but couldn't apply it to the current board. Please try your move again.`,
          ),
          boardCard(afterHuman, "Your move (White)"),
        ]);
        return;
      }
      ctx.notice(STATE_NOTICE, JSON.stringify(nextFen));
      const game = new Chess(nextFen);
      const over = game.isGameOver();
      message.end([
        textBlock(
          over
            ? `You played ${humanMove}. I played ${aiMove}.${aiText ? ` ${aiText}` : ""} Game over.`
            : `You played ${humanMove}. I played ${aiMove}.${aiText ? ` ${aiText}` : ""} Your move — reply with SAN like "e4".`,
        ),
        boardCard(nextFen, over ? "Game over" : "Your move (White)"),
      ]);
    },
  });
}

if (import.meta.main) {
  const flagIndex = process.argv.indexOf("--port");
  const port = Number.parseInt(
    flagIndex === -1
      ? (process.env.PORT ?? "8082")
      : (process.argv[flagIndex + 1] ?? "8082"),
    10,
  );
  const agent = createChessAgent();
  const server = Bun.serve({
    port,
    hostname: process.env.HOST ?? "0.0.0.0",
    fetch: agent.fetch,
    idleTimeout: 255,
  });
  console.log(`listening on http://localhost:${server.port}`);
}
