import { useEffect, useRef } from "react";
import { Speaker, SpeakerOff } from "../layout/icons";
import { Avatar } from "./Avatar";
import type { Voice } from "./useVoice";

interface Props {
  /** What the guide is saying now. */
  line?: { id: string; text: string; replay?: boolean };
  voice: Voice;
  /** "One moment…" while the agent is working. */
  thinking?: boolean;
  compact?: boolean;
}

export const GUIDE_NAME = "June";

/** The avatar + a large caption bubble + clear voice controls. Captions are always on. */
export function Guide({ line, voice, thinking, compact }: Props) {
  const spoken = useRef<string | undefined>(undefined);

  // Speak each new live line once, only when voice is on. Never on replay.
  useEffect(() => {
    if (!line || line.replay || !voice.enabled || spoken.current === line.id)
      return;
    spoken.current = line.id;
    voice.speak(line.text);
  }, [line, voice]);

  const text = thinking
    ? "One moment — I'm reading what you wrote…"
    : line?.text;

  return (
    <section
      id="june"
      className={`guide${compact ? " guide--compact" : ""}`}
      aria-label={`${GUIDE_NAME}, your guide`}
    >
      <div className="guide__who">
        <Avatar
          size={compact ? 72 : 112}
          talking={voice.speaking}
          mouthOpen={voice.mouthOpen}
        />
        <span className="guide__name">{GUIDE_NAME}</span>
      </div>
      <div className="guide__bubble">
        <p
          className={`guide__text${thinking ? " is-thinking" : ""}`}
          aria-live="polite"
        >
          {text ?? "Hello."}
          {thinking && (
            <span className="guide__dots" aria-hidden="true">
              <i />
              <i />
              <i />
            </span>
          )}
        </p>
        {voice.supported && (
          <div className="guide__controls">
            <button
              type="button"
              id="voice"
              className={`guide__btn${voice.enabled ? " is-on" : ""}`}
              aria-pressed={voice.enabled}
              onClick={() => {
                const on = !voice.enabled;
                voice.setEnabled(on);
                if (on && line) {
                  spoken.current = line.id;
                  voice.speak(line.text);
                }
              }}
            >
              {voice.enabled ? <Speaker /> : <SpeakerOff />}
              {voice.enabled ? "Voice is on" : "Turn on voice"}
            </button>
            {line && (
              <button
                type="button"
                id="say-again"
                className="guide__btn guide__btn--quiet"
                onClick={() => voice.speak(line.text)}
              >
                Say that again
              </button>
            )}
            {voice.speaking && (
              <button
                type="button"
                className="guide__btn guide__btn--quiet"
                onClick={voice.stop}
              >
                Stop talking
              </button>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
