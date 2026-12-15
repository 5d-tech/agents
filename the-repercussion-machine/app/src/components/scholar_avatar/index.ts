export {
  ScholarAvatar,
  STAGE_FLOOR_Y,
  STAGE_H,
  STAGE_W,
} from "./ScholarAvatar";
export { PORTRAIT_H, PORTRAIT_W, ScholarPortrait } from "./ScholarPortrait";
/** The portrait's base frame as an image URL, for static thumbnails. */
export { default as PORTRAIT_STILL } from "./sprites/portrait.png";
export type {
  Facing,
  ScholarAvatarHandle,
  ScholarAvatarProps,
  ScholarExpression,
  ScholarFaceProps,
  ScholarGesture,
  ScholarPose,
  Viseme,
} from "./types";
export { useScholarSpeech, visemeForChar } from "./useScholarSpeech";
