// Tests for runtime chess: SAN/FEN state transitions, inert rendering, and the
// portal turn loop with an injected model response (no network or token spend).

import { afterAll, describe, expect, test } from "bun:test";
import { AgentClient, contentText } from "@portal-protocol/core/v1";
import { Chess } from "chess.js";
import {
  applyAiSanMove,
  applySanMove,
  createChessAgent,
  initialFen,
  isSanNotation,
  legalSanMoves,
  parseHumanReadableMove,
  parseSanMove,
  renderBoard,
} from "./agent.ts";

describe("chess SAN/FEN logic", () => {
  test("applies SAN and preserves the updated FEN", () => {
    const after = applySanMove(initialFen(), "e4");
    expect(after).toContain("b KQkq");
    expect(parseSanMove("I played e4", initialFen())).toBe("e4");
    expect(legalSanMoves(after)).toContain("e5");
  });

  test("uses standard algebraic notation for castling", () => {
    const fen = "r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1";
    expect(parseSanMove("O-O", fen)).toBe("O-O");
  });

  test("distinguishes SAN shape from position legality", () => {
    expect(isSanNotation("Qe4")).toBe(true);
    expect(isSanNotation("not a move")).toBe(false);
    expect(parseSanMove("Qe4", initialFen())).toBeNull();
    expect(parseSanMove("e4", initialFen())).toBe("e4");
  });

  test("falls back from human-readable piece names to legal SAN", () => {
    expect(parseHumanReadableMove("knight f3", initialFen())).toBe("Nf3");
  });

  test("translates human-readable pawn captures to SAN", () => {
    const fen = "rnbqkbnr/pppp1ppp/8/4p3/4PP2/8/PPPP2PP/RNBQKBNR w KQkq - 0 2";
    expect(parseHumanReadableMove("pawn captures on e5", fen)).toBe("fxe5");
  });

  test("applies an AI SAN-shaped move without enforcing chess legality", () => {
    const afterHuman = applySanMove(initialFen(), "e4");
    const afterAi = applyAiSanMove(afterHuman, "Qe4");
    expect(afterAi).toContain("w - - 0 2");
    expect(new Chess(afterAi).get("e4")?.type).toBe("q");
  });

  test("resolves a pawn SAN move from its destination file", () => {
    // Play White's move first so that the AI move resolves for Black.
    const after = applyAiSanMove(applySanMove(initialFen(), "e4"), "d5");
    expect(new Chess(after).get("d5")?.type).toBe("p");
    expect(new Chess(after).get("a7")?.type).toBe("p");
    expect(new Chess(after).get("d7")).toBeUndefined();
    expect(new Chess(after).get("b7")?.type).toBe("p");
  });

  test("renderBoard renders every piece from the FEN position", () => {
    const html = renderBoard(initialFen(), "test");
    expect((html.match(/data-square=/g) ?? []).length).toBe(64);
    expect((html.match(/♙/g) ?? []).length).toBe(8);
    expect((html.match(/♟/g) ?? []).length).toBe(8);
    expect(html.indexOf("♜")).toBeLessThan(html.indexOf("♖"));
    expect(html).toContain('data-square="a8"');
    expect(html).toContain('data-square="a1"');
    expect((html.match(/class="file-label"/g) ?? []).length).toBe(16);
    expect((html.match(/class="rank-label"/g) ?? []).length).toBe(16);
    expect(html).not.toContain("<script");
    expect(html).not.toContain("fetch(");
  });
});

describe("runtime chess turn loop", () => {
  const agent = createChessAgent({
    moveProvider: async () => "e5",
    humanMoveProvider: async (input) =>
      input === "Queen E4" ? "e4" : "INVALID",
  });
  const server = Bun.serve({ port: 47683, fetch: agent.fetch });
  afterAll(() => server.stop(true));

  test("converts a human-readable move before applying it and asks the model for Black's move", async () => {
    const client = new AgentClient({
      baseUrl: `http://localhost:${server.port}`,
    });
    const session = await client.createSession();

    const outcome = await session.promptAndWait("Queen E4");
    expect(outcome.turnEnd.stopReason).toBe("endTurn");

    const messageEnd = [...session.log]
      .reverse()
      .find((event) => event.payload.type === "messageEnd");
    const content =
      messageEnd?.payload.type === "messageEnd"
        ? messageEnd.payload.content
        : [];
    // `find` on a ContentBlock union returns the union, so narrow on the
    // discriminant the predicate already tested rather than asserting a shape.
    const board = content.find((block) => block.type === "html");
    expect(board?.type === "html" ? board.html : undefined).toContain(
      'data-square="e4"',
    );
    expect(contentText(content)).toContain("You played e4. I played e5.");

    await session.close();
  }, 15000);
});
