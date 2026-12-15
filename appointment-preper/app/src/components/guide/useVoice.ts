// Browser speech (speechSynthesis) — the only voice available inside a scene
// (no platform TTS; the microphone is blocked). Off until the person turns it
// on with a tap, which also satisfies the browser's user-gesture rule.
// Never speaks replayed lines: a reload must not read the whole visit aloud.
import { useCallback, useEffect, useRef, useState } from "react";

const synth: SpeechSynthesis | undefined =
  "speechSynthesis" in window ? window.speechSynthesis : undefined;

function pickVoice(): SpeechSynthesisVoice | undefined {
  const voices = synth?.getVoices() ?? [];
  const en = voices.filter((v) => v.lang?.toLowerCase().startsWith("en"));
  const prefer = [
    "Samantha",
    "Natural",
    "Google US English",
    "Karen",
    "Moira",
    "Serena",
    "Daniel",
  ];
  for (const p of prefer) {
    const v = en.find((x) => x.name.includes(p));
    if (v) return v;
  }
  return en.find((v) => v.default) ?? en[0];
}

export interface Voice {
  supported: boolean;
  enabled: boolean;
  speaking: boolean;
  /** Toggles between closed and open while speaking, for the avatar's mouth. */
  mouthOpen: boolean;
  setEnabled: (on: boolean) => void;
  /** Speak now, regardless of `enabled` (an explicit "Read it to me"). */
  speak: (text: string) => void;
  stop: () => void;
}

export function useVoice(): Voice {
  const [enabled, setEnabledState] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [mouthOpen, setMouthOpen] = useState(false);
  const flap = useRef<number | undefined>(undefined);

  useEffect(() => {
    if (!speaking) {
      window.clearInterval(flap.current);
      setMouthOpen(false);
      return;
    }
    flap.current = window.setInterval(() => setMouthOpen((o) => !o), 140);
    return () => window.clearInterval(flap.current);
  }, [speaking]);

  const stop = useCallback(() => {
    synth?.cancel();
    setSpeaking(false);
  }, []);

  const speak = useCallback((text: string) => {
    if (!synth || !text.trim()) return;
    synth.cancel();
    const u = new SpeechSynthesisUtterance(text);
    const v = pickVoice();
    if (v) u.voice = v;
    u.rate = 0.92; // a little slower than default — easier to follow
    u.pitch = 1;
    u.onstart = () => setSpeaking(true);
    u.onend = () => setSpeaking(false);
    u.onerror = () => setSpeaking(false);
    synth.speak(u);
  }, []);

  const setEnabled = useCallback(
    (on: boolean) => {
      setEnabledState(on);
      if (!on) stop();
    },
    [stop],
  );

  useEffect(() => () => synth?.cancel(), []);

  return {
    supported: !!synth,
    enabled,
    speaking,
    mouthOpen,
    setEnabled,
    speak,
    stop,
  };
}
