// The baccarat cloth: the two card boxes in front of the dealer, three
// betting bands (Tie, Banker, Player) with their pay lines, and the two pair
// circles. Positions come from layout.ts.

import {
  type ClothTint,
  type FeltPrint,
  trackedText,
} from "../tableKit/textures";
import {
  ARC_CENTER,
  BANDS,
  bandPoint,
  CARD_BOXES,
  PAIR_CIRCLES,
} from "./layout";

/** Burgundy cloth tones. */
export const BURGUNDY_TINT: ClothTint = {
  glow: ["#e0a08a22", "#40101808", "#12030880"],
  suits: "#2a050f30",
  fibers: ["#f0c0a812", "#1a020a26"],
};

const INK = "#e2cf9ca8";
const LINE = "#d8c28c70";

function roundRect(
  ctx: CanvasRenderingContext2D,
  box: { x: number; y: number; w: number; h: number },
  radius: number,
): void {
  const left = box.x - box.w / 2;
  const top = box.y - box.h / 2;
  ctx.beginPath();
  ctx.roundRect(left, top, box.w, box.h, radius);
  ctx.stroke();
}

function band(
  ctx: CanvasRenderingContext2D,
  [inner, outer]: readonly [number, number],
): void {
  for (const r of [inner, outer]) {
    ctx.beginPath();
    ctx.ellipse(
      ARC_CENTER.x,
      ARC_CENTER.y,
      ARC_CENTER.rx * r,
      ARC_CENTER.ry * r,
      0,
      0.2,
      Math.PI - 0.2,
    );
    ctx.stroke();
  }
}

export function baccaratPrint(
  commission: number,
  tiePays: number,
  pairPays: number,
): FeltPrint {
  return (ctx) => {
    ctx.strokeStyle = LINE;
    ctx.lineWidth = 2;
    ctx.fillStyle = INK;
    ctx.textAlign = "left";
    // Card boxes.
    for (const [side, box] of Object.entries(CARD_BOXES)) {
      roundRect(ctx, box, 24);
      ctx.font = "30px Georgia, serif";
      trackedText(ctx, side.toUpperCase(), box.x, box.y - box.h / 2 - 22, 10);
    }
    ctx.font = "44px Georgia, serif";
    trackedText(ctx, "BACCARAT", 1024, 120, 14);
    // Betting bands, each named at the bottom centre.
    ctx.lineWidth = 1.8;
    band(ctx, BANDS.tie);
    band(ctx, BANDS.banker);
    band(ctx, BANDS.player);
    const bankerPays =
      commission === 0
        ? "1 TO 1"
        : `${Math.round((1 - commission) * 20)} TO 20`;
    const labels = [
      ["tie", `TIE PAYS ${tiePays} TO 1`],
      ["banker", `BANKER PAYS ${bankerPays}`],
      ["player", "PLAYER PAYS 1 TO 1"],
    ] as const;
    ctx.font = "24px Georgia, serif";
    for (const [name, text] of labels) {
      const p = bandPoint(name, 0);
      trackedText(ctx, text, p.x, p.y + 9, 5);
    }
    // Pair circles.
    for (const [name, c] of Object.entries(PAIR_CIRCLES)) {
      ctx.beginPath();
      ctx.arc(c.x, c.y, c.r, 0, Math.PI * 2);
      ctx.stroke();
      ctx.font = "19px Georgia, serif";
      trackedText(
        ctx,
        name === "playerPair" ? "P PAIR" : "B PAIR",
        c.x,
        c.y - 4,
        3,
      );
      ctx.font = "15px Georgia, serif";
      trackedText(ctx, `${pairPays} TO 1`, c.x, c.y + 20, 2);
    }
  };
}
