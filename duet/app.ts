// A piano that the person and the model both play. The person plays a
// phrase and pauses; the model answers with `play`, the same event the keys
// raise. Given the opening of a well-known tune, it plays the next phrase.
// The sound is made in the page, so a key answers at once; the agent keeps
// the tune and decides when the model gets a turn. This is the agent that
// the docs build in "Give it a world" (docs/content/pages/tutorials/scene.mdx):
// keep the two the same.

import { sceneApp } from "@5d-tech/scene-loop";
import { Type } from "typebox";

const KEYS = ["C4", "D4", "E4", "F4", "G4", "A4", "B4", "C5"];
const Note = Type.Union(KEYS.map((key) => Type.Literal(key)));

/** One note of the tune, and who played it. */
type Played = { note: string; by: "person" | "model" };

/** The agent's state: every note played so far, by either player. */
type Tune = { tune: Played[] };

export const duet = sceneApp({
  title: "Duet",
  // What the agent looks like: eight piano keys.
  html: `
    <style>
      body { margin: 0; min-height: 100vh; display: flex; flex-direction: column; justify-content: center; align-items: center; }
    </style>
    <div id="keys" style="display: flex; gap: 4px"></div>
    <script>
      const pitch = { C4: 262, D4: 294, E4: 330, F4: 349, G4: 392, A4: 440, B4: 494, C5: 523 };
      const keys = {};
      let audio, heard = null, phrase = [], pause;

      // Sound and light for one note. This runs in the page, so it is instant.
      function sound(note, color) {
        audio ??= new AudioContext();
        const tone = audio.createOscillator(), volume = audio.createGain();
        tone.frequency.value = pitch[note];
        volume.gain.setValueAtTime(0.3, audio.currentTime);
        volume.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + 0.5);
        tone.connect(volume).connect(audio.destination);
        tone.start();
        tone.stop(audio.currentTime + 0.5);
        keys[note].style.background = color;
        setTimeout(() => { keys[note].style.background = "white"; }, 250);
      }

      // Sends the collected phrase to the agent as one play event.
      function send() {
        window.kit.send("play", { notes: phrase });
        phrase = [];
      }

      Object.keys(pitch).forEach((note, i) => {
        const key = keys[note] = document.createElement("button");
        key.style = "width: 3rem; height: 9rem; padding-top: 5.5rem; background: white; border: 1px solid #999; border-radius: 0 0 6px 6px";
        // Each key shows its number and its note.
        key.innerHTML = "<b>" + (i + 1) + "</b><br>" + note;
        key.onclick = () => {
          sound(note, "gold");
          // Collect the phrase, and send it to the agent when you pause.
          // A phrase holds 16 notes at most, so a full one goes at once.
          phrase.push(note);
          clearTimeout(pause);
          if (phrase.length === 16) send();
          else pause = setTimeout(send, 1200);
        };
        document.querySelector("#keys").append(key);
      });

      // Sound the model's new notes. The person's own have sounded already.
      window.kit.view("tune", (tune) => {
        if (heard !== null)
          tune.slice(heard).filter((played) => played.by === "model")
            .forEach((played, i) => setTimeout(() => sound(played.note, "tomato"), i * 350));
        heard = tune.length;
      });
    </script>
  `,
  // What the agent knows: every note played so far, by either of you.
  state: { app: { load: (): Tune => ({ tune: [] }) } },
  views: { tune: { of: ({ app }) => app.tune } },
  // What can happen. There is one action, and it belongs to both of you.
  events: (on) => ({
    play: on({
      description: "Plays a phrase on the piano, one note per beat.",
      args: Type.Object({
        notes: Type.Array(Note, { minItems: 1, maxItems: 16 }),
      }),
      run: ({ app, args, origin }, loop) => {
        // The keys raise this event from the scene, and the model as a tool.
        const by: Played["by"] = origin === "scene" ? "person" : "model";
        app.tune.push(...args.notes.map((note): Played => ({ note, by })));
        // When the person played, it is the model's turn.
        if (by === "person")
          loop.turn(`The person played: ${args.notes.join(" ")}`);
      },
    }),
  }),
  turns: {
    model: "default",
    system:
      "You are at a piano with the person. You cannot speak: answer only with the play tool, once. If what they played is the start of a tune you know, play its next phrase. Otherwise answer with a short phrase of your own that fits theirs. Say nothing.",
    tools: ["play"],
    // The person waits at the piano, and an answer is a few notes. Even at
    // "minimal" some models reason until maxTokens and then play nothing.
    reasoningEffort: "none",
    maxTokens: 2_000,
  },
});
