// The model's context for a chat answer away from blackjack: on the floor,
// or at another table. It holds only the table the player sits at: Delphine,
// that table's chat notes, its house rules printed from the engine, and its
// live facts. Other tables get one line each. Chat history starts at the
// last switch (see recentChat in brain.ts), so a context never carries
// another game's conversation.

import type { ChatMessage } from "../agent/model.ts";
import type { Prompts } from "../agent/prompts.ts";
import type { GameId } from "./module.ts";
import { allTables, boundTable, type CasinoTables } from "./tables.ts";
import { type CasinoSession, tableSummaries } from "./view.ts";

/** One line per table the player is not sitting at. */
function elsewhere(session: CasinoSession, here: GameId | null): string {
  const lines: string[] = [];
  for (const t of tableSummaries(session)) {
    if (t.id === here) continue;
    lines.push(
      t.started && t.bankroll !== null
        ? `- ${t.label}: ${t.bankroll} chips, game in progress (kept while they are away).`
        : `- ${t.label}: not started.`,
    );
  }
  return lines.join("\n");
}

/** System and user messages for a chat answer at `session.current` (not
 * blackjack, which has its own). */
export function tableChatMessages(
  prompts: Prompts,
  session: CasinoSession & { tables: CasinoTables },
  history: ChatMessage[],
  text: string,
): ChatMessage[] {
  const current = session.current;
  const table =
    current && current !== "blackjack"
      ? boundTable(session.tables, current)
      : undefined;
  if (!table) {
    return [
      { role: "system", content: `${prompts.persona}\n\n${prompts.floor}` },
      ...history,
      {
        role: "user",
        content: `Tables on the floor:\n${elsewhere(session, null)}\n\nPlayer: ${text}`,
      },
    ];
  }
  const system = [
    prompts.persona,
    prompts.tables[table.id].chat,
    `House rules at this table (printed from the game engine; they are the only rules that apply here):\n${table.sheet()}`,
  ].join("\n\n");
  return [
    { role: "system", content: system },
    ...history,
    {
      role: "user",
      content: `Table facts (JSON, computed by the game engine):\n${JSON.stringify(table.facts())}\n\nOther tables:\n${elsewhere(session, table.id)}\n\nPlayer: ${text}`,
    },
  ];
}

/** A short answer when no model is configured. */
export function cannedTableReply(session: CasinoSession): string {
  const current = session.current;
  if (!current) {
    const open = allTables(session.tables).map((t) => t.label);
    return `Pick a table on the floor: Blackjack, ${open.join(", ")}. At blackjack I can teach you to count cards.`;
  }
  return "The table's all yours: chips down, then deal. I'll call every card.";
}
