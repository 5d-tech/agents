import { useSyncExternalStore } from "react";
import { type SpeechState, voice } from "./speech";

export function useVoice(): SpeechState {
  return useSyncExternalStore(
    (l) => voice.subscribe(l),
    () => voice.state,
  );
}
