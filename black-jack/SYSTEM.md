# SYSTEM.md

Not loaded by anything. The agent's own program (`bun dist/agent.bundle.js`)
does not read SOUL.md or SYSTEM.md, and neither file is in the `files`
allowlist.

Where things actually live:

- **What the dealer says and how the model is prompted:** `prompts/`
  (see `prompts/README.md`): Delphine in `prompts/casino/persona.md`, each
  table's words in `prompts/<game>/`.
- **How the LLM teacher teaches (blackjack):** `prompts/blackjack/teacher.md`,
  plus the core sheet that `src/games/blackjack/teacher/sheet.ts` generates
  from the engine.
- **The rules of each game:** `src/games/<game>/engine` (`docs/rules/`). The
  Hold'em and baccarat rules the model reads are printed from the engine by
  `src/games/<game>/sheet.ts`.
- **The design:** `README.md`.
