# Croaker: notes for coding agents

[README.md](README.md) says what Croaker is, how it works, and how to run it.

## Rules

- Build before you pack: `dist/agent.js` is an artifact. `files` ships it,
  `vendor/three.iife.min.js` and `icon.png`.
- Change the scene's contract in three places together: `scene.html`,
  `protocol.ts`, and the system prompt in `prompt.ts`. The lists of moves,
  moods and hats are in `protocol.ts`; the prompt and the tool schema read
  them from there, and the scene has its own copy.
- Keep `scene.html` free of network use. It would fail silently in the
  sandbox.
