# Prompts

Every word Delphine says comes from this folder. Nothing here changes a
game: cards, totals, counts, bets and payouts are always computed by each
game's engine (`src/games/<game>/engine`), and the model only ever adds
personality on top of facts it is given.

| Folder / file | Used for | Model? |
|---|---|---|
| `casino/persona.md` | Who Delphine is, at every table; first part of every model system prompt | Yes |
| `casino/floor.md` | Replies when the player types on the casino floor, before sitting down | Yes |
| `blackjack/dealer-lines.md` | Instant callouts at fixed blackjack moments ("Blackjack!", "That's a bust", "Dealer has nineteen") | No — scripted, picked per moment |
| `blackjack/coach-lines.md` | Instant teaching lines when the counting overlay is on | No — scripted |
| `blackjack/banter.md` | One extra reaction line after a notable blackjack moment, delivered between turns | Yes |
| `blackjack/chat.md` | Replies when the player types at blackjack | Yes |
| `blackjack/coach-voice.md` | How she teaches when asked in chat (teacher off) | Yes |
| `blackjack/teacher.md` | The LLM teacher: how to teach through the table, the path, the rules on facts. Followed by the core sheet the code generates from the engine (`src/games/blackjack/teacher/sheet.ts`) | Yes (the `teacher` model, with tools) |
| `holdem/dealer-lines.md` | Callouts in a Hold'em hand (blinds, raises, all-ins, the board, the winner) | No — scripted |
| `holdem/chat.md` | Replies when the player types at Hold'em. Followed by the house rules printed from the engine (`src/games/holdem/sheet.ts`) and the table's facts | Yes |
| `baccarat/dealer-lines.md` | Callouts in a coup (naturals, draws, the winner, your result) | No — scripted |
| `baccarat/chat.md` | Replies when the player types at baccarat. Followed by the house rules printed from the engine (`src/games/baccarat/sheet.ts`) and the table's facts | Yes |

The model's context holds one table at a time: the persona, that table's
chat notes and rules sheet, its facts, and one line about each other table
(`src/casino/chat.ts`; blackjack's chat is in `src/agent/brain.ts`).

The agent reads these files when it starts (from the bundle root's
`prompts/`), so an edit needs a restart, not a rebuild. Keep the `## key`
headings in the line files: the code looks them up by key. A missing key
just means that moment has no line.

Without model access (no `PIC_TOKENS_URL`/`PIC_AUTH_TOKEN` and no
`OPENROUTER_API_KEY`) every game is complete: callouts and coaching are
scripted, and chat falls back to short canned answers.
