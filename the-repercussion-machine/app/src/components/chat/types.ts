export interface ChatMessage {
  id: string;
  role: "user" | "scholar";
  text: string;
}

/** The Scholar message being typed out right now. */
export interface LiveLine {
  id: string;
  shown: string;
  done: boolean;
}

/** Beside the scene, or under it (the phone held upright). */
export type ChatSide = "left" | "right" | "bottom";
