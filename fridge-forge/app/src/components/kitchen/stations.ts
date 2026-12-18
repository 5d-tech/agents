// Scene geometry for Kitchen.webp. Every number here is in source-image
// pixels; Kitchen.tsx converts to screen pixels with the live scene scale.
//
// Calibrated by eye against the image with a grid overlay (open the app
// with ?debug to see these drawn on top). The image is 1905×826.

import type { ChefActivity, ChefFacing } from "../chef_avatar";
import {
  CHEF_ARTBOARD_SIZE,
  CHEF_HEIGHT_ARTBOARD_PX,
  WALK_CYCLE_SECONDS,
  WALK_STRIDE_ARTBOARD_PX,
} from "../chef_avatar";

export const SCENE_WIDTH = 1905;
export const SCENE_HEIGHT = 826;

export type Point = { x: number; y: number };

// ---------------------------------------------------------------- depth
//
// The floor recedes toward the back wall, so she shrinks as her feet move up
// the image. depthScale is 1 at y = 650 and 0 at y = 130 (roughly the
// horizon), linear in between:
//
//   depthScale(y) = (y − 130) / (650 − 130)
//
// At y = 650 she is CHEF_HEIGHT_AT_REF = 315 image px tall (feet to top of
// the toque). That gives ≈ 280 px at the hearth and ≈ 365 px at the front.
export const DEPTH_HORIZON_Y = 130;
export const DEPTH_REF_Y = 650;
export const CHEF_HEIGHT_AT_REF = 315;

export function depthScale(y: number): number {
  return (y - DEPTH_HORIZON_Y) / (DEPTH_REF_Y - DEPTH_HORIZON_Y);
}

// Her artboard is square and taller than she is (head-room for the cake and
// the wave). REF_HEIGHT is the artboard box height in image px at y = 650.
export const REF_HEIGHT =
  (CHEF_ARTBOARD_SIZE * CHEF_HEIGHT_AT_REF) / CHEF_HEIGHT_ARTBOARD_PX;

/** Artboard px → image px at depth y. */
export function artboardToImage(y: number): number {
  return (REF_HEIGHT / CHEF_ARTBOARD_SIZE) * depthScale(y);
}

// ---------------------------------------------------------------- walking
//
// No foot sliding: one walk cycle covers WALK_STRIDE_ARTBOARD_PX of ground in
// her own artboard px. Converted to image px at her current depth:
//
//   speed(y) = strideArtboardPx / cycleSeconds · (REF_HEIGHT / 1024) · depthScale(y)
//
// so she walks a little slower (in image px) toward the back, exactly as her
// shorter legs would.
export function walkSpeed(y: number): number {
  return (WALK_STRIDE_ARTBOARD_PX / WALK_CYCLE_SECONDS) * artboardToImage(y);
}

// ---------------------------------------------------------------- floor

/** Walkable floor, clockwise. The island and the right-hand furniture are cut out. */
export const WALKABLE: Point[] = [
  { x: 0, y: 684 },
  { x: 110, y: 672 },
  { x: 345, y: 604 },
  { x: 600, y: 588 },
  { x: 985, y: 566 },
  { x: 985, y: 652 },
  { x: 1545, y: 702 },
  { x: 1700, y: 704 },
  { x: 1905, y: 736 },
  { x: 1905, y: 826 },
  { x: 0, y: 826 },
];

/** Extra no-go rectangles inside the polygon (none needed yet; kept for occluders). */
export const BLOCKED: { x: number; y: number; w: number; h: number }[] = [];

// ---------------------------------------------------------------- stations

export type StationId = "center" | "hearth" | "table" | "sink";

export interface Station extends Point {
  id: StationId;
  facing: ChefFacing;
  /** What she usually does here. */
  activity: ChefActivity;
  label: string;
}

export const STATIONS = {
  // Open floor in front of everything: hang out, yap, wave at the user.
  center: {
    id: "center",
    x: 880,
    y: 745,
    facing: "right",
    activity: "none",
    label: "Center",
  },
  // In front of the hearth, just right of the fire and below the copper pot
  // (≈ 880, 425), facing left toward it. She stirs her own small saucepan:
  // the ledge is above a chibi's reach.
  hearth: {
    id: "hearth",
    x: 862,
    y: 600,
    facing: "left",
    activity: "stir",
    label: "Hearth",
  },
  // At the island's left end. Her board lands on the island's top-left corner
  // (top edge ≈ y 490 there), which is why she stands well back.
  table: {
    id: "table",
    x: 972,
    y: 574,
    facing: "right",
    activity: "chop",
    label: "Table",
  },
  // Beside the sink basin (≈ 465, 470). No washing animation yet.
  sink: {
    id: "sink",
    x: 520,
    y: 622,
    facing: "left",
    activity: "none",
    label: "Sink",
  },
} satisfies Record<StationId, Station>;

// Waypoints that route around the island's front-left corner and along the
// back of the room. Pathfinding links any two points (stations, waypoints,
// her current position) whose straight segment stays on the floor.
export const WAYPOINTS: Point[] = [
  { x: 960, y: 690 },
  { x: 1540, y: 728 },
  { x: 620, y: 640 },
  { x: 300, y: 690 },
];
