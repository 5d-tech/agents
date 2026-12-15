// The poker cloth: deep blue with the table's name across the middle, a
// thin betting line inside the rail, and the dealer's spot at the far edge.

import {
  type ClothTint,
  type FeltPrint,
  trackedText,
} from "../tableKit/textures";

export const BLUE_TINT: ClothTint = {
  glow: ["#9cc4e624", "#0d2a4008", "#02101c80"],
  suits: "#03162630",
  fibers: ["#b8d8f012", "#00101c26"],
};

export const printPokerFelt: FeltPrint = (ctx) => {
  ctx.strokeStyle = "#d8c28c66";
  ctx.lineWidth = 2;
  // Betting line: an oval inside the rail.
  ctx.beginPath();
  ctx.ellipse(1024, 512, 1024 * 0.8, 512 * 0.74, 0, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = "#e2cf9c70";
  ctx.font = "54px Georgia, serif";
  trackedText(ctx, "TEXAS HOLD'EM", 1024, 610, 16);
  ctx.font = "18px Georgia, serif";
  ctx.fillStyle = "#d8c28c60";
  trackedText(ctx, "NO LIMIT", 1024, 650, 8);
};
