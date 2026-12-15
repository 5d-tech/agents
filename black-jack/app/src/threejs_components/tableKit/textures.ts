// Textures every table shares, all generated locally (no image downloads):
// the felt cloth (each table prints its own layout on it), the wood and
// leather grain, and the pedestal's badge.

import { CanvasTexture, RepeatWrapping, SRGBColorSpace } from "three";

function canvas(width: number, height: number) {
  const element = document.createElement("canvas");
  element.width = width;
  element.height = height;
  const context = element.getContext("2d");
  if (!context)
    throw new Error("A 2D canvas is required to create the table materials.");
  return { element, context };
}

function randomGenerator() {
  let seed = 2107;
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
    return (seed >>> 0) / 4294967296;
  };
}

export function trackedText(
  context: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  spacing: number,
) {
  const width = context.measureText(text).width + (text.length - 1) * spacing;
  let cursor = x - width / 2;
  for (const character of text) {
    context.fillText(character, cursor, y);
    cursor += context.measureText(character).width + spacing;
  }
}

/** Draws on a cloth canvas: the table's own printing (logo, betting areas). */
export type FeltPrint = (ctx: CanvasRenderingContext2D) => void;

/** The cloth's tonal colours: the lamp's glow (centre, middle, edge), the
 * woven suits, and the light and dark fibers. */
export interface ClothTint {
  glow: readonly [string, string, string];
  suits: string;
  fibers: readonly [string, string];
}

/** Neutral tones that sit on any felt colour. */
export const NEUTRAL_TINT: ClothTint = {
  glow: ["#ffffff16", "#00000008", "#00000070"],
  suits: "#0000001f",
  fibers: ["#ffffff0d", "#00000020"],
};

/**
 * The cloth every table shares: the felt colour with a soft pendant-lamp
 * glow, tonal suits, and fine crossed fibers; then the table's own `print`
 * on top. 2048 by 1024, mapped over the playing surface by planar UVs
 * (x left to right, y from the dealer's edge to the players').
 */
export function createFeltTexture(
  color: string,
  print?: FeltPrint,
  tint: ClothTint = NEUTRAL_TINT,
) {
  const { element, context: ctx } = canvas(2048, 1024);
  const random = randomGenerator();
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, 2048, 1024);
  const glow = ctx.createRadialGradient(1000, 340, 50, 1024, 450, 1120);
  glow.addColorStop(0, tint.glow[0]);
  glow.addColorStop(0.5, tint.glow[1]);
  glow.addColorStop(1, tint.glow[2]);
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, 2048, 1024);
  const suits = ["♠", "♦", "♣", "♥"];
  ctx.font = "23px Georgia, serif";
  ctx.fillStyle = tint.suits;
  for (let row = 0; row < 15; row++) {
    for (let column = 0; column < 27; column++) {
      ctx.save();
      ctx.translate(column * 80 + (row % 2) * 40, row * 78);
      ctx.rotate((column % 2 ? 1 : -1) * 0.22);
      ctx.fillText(suits[(row + column) % suits.length], 0, 0);
      ctx.restore();
    }
  }
  // Fine, crossed fibers extend over both the pattern and the printing.
  for (let i = 0; i < 150000; i++) {
    const x = random() * 2048;
    const y = random() * 1024;
    ctx.strokeStyle = i % 2 ? tint.fibers[0] : tint.fibers[1];
    ctx.lineWidth = 0.45;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + random() * 2.8 - 1.4, y + 1 + random() * 2);
    ctx.stroke();
  }
  print?.(ctx);
  const texture = new CanvasTexture(element);
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

export function createGrainTexture() {
  const { element, context } = canvas(256, 256);
  const pixels = context.createImageData(256, 256);
  const random = randomGenerator();
  for (let i = 0; i < pixels.data.length; i += 4) {
    const shade = 95 + Math.floor(random() * 65);
    pixels.data.set([shade, shade, shade, 255], i);
  }
  context.putImageData(pixels, 0, 0);
  const texture = new CanvasTexture(element);
  texture.wrapS = texture.wrapT = RepeatWrapping;
  texture.repeat.set(14, 7);
  texture.anisotropy = 8;
  return texture;
}

export function createLogoTexture(label: string) {
  const { element, context: ctx } = canvas(1536, 384);
  ctx.fillStyle = "#dfc990";
  ctx.font = "108px Georgia, serif";
  const spacing = 18;
  const width =
    ctx.measureText(label.toUpperCase()).width + (label.length - 1) * spacing;
  ctx.save();
  ctx.translate(768, 0);
  ctx.scale(Math.min(1, 1370 / width), 1);
  trackedText(ctx, label.toUpperCase(), 0, 235, spacing);
  ctx.restore();
  ctx.fillStyle = "#b39b66";
  ctx.fillRect(570, 292, 396, 2);
  ctx.beginPath();
  ctx.moveTo(768, 65);
  ctx.lineTo(780, 80);
  ctx.lineTo(768, 95);
  ctx.lineTo(756, 80);
  ctx.closePath();
  ctx.fill();
  const texture = new CanvasTexture(element);
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}
