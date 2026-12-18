// The blackjack table's printing on the shared cloth: the woven name, the
// pay line, and the insurance-style double arc.

import {
  type ClothTint,
  type FeltPrint,
  trackedText,
} from "../tableKit/textures";

/** The emerald cloth's own tones (from App.css). */
export const EMERALD_TINT: ClothTint = {
  glow: ["#75a57628", "#16472b08", "#001d1880"],
  suits: "#032d212b",
  fibers: ["#c3df9913", "#001c2424"],
};

export const printBlackjackFelt: FeltPrint = (ctx) => {
  ctx.fillStyle = "#c7ba7b9c";
  ctx.font = "48px Georgia, serif";
  trackedText(ctx, "BLACK JACK", 1024, 310, 13);
  ctx.fillStyle = "#d6c99178";
  ctx.font = "15px Georgia, serif";
  trackedText(ctx, "BLACKJACK PAYS 3 TO 2", 1024, 355, 4);
  ctx.strokeStyle = "#c7ba7b60";
  ctx.lineWidth = 1.7;
  for (const radius of [0.69, 0.706]) {
    ctx.beginPath();
    ctx.ellipse(1024, 45, 1024 * radius, 990 * radius, 0, 0.22, Math.PI - 0.22);
    ctx.stroke();
  }
};
