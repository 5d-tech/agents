import type { AgentEvent } from "@portal-protocol/core/v1";
export function seed() {
  const events: AgentEvent[] = [];
  const add = (payload: AgentEvent["payload"], user = false) =>
    events.push(
      (() => {
        const event = { sessionId: "recovery-acceptance" };
        if (user) Object.assign(event, { commandId: "p" + events.length });
        const eventWithDetails = Object.assign(event, {
          sequence: events.length + 1,
          sender: { kind: user ? "user" : "agent" },
          payload,
        });
        return eventWithDetails;
      })(),
    );
  const prompts = [
    "Help prepare a small equipment handoff for the studio. Mira owns it. Never email, publish, or modify external records. Keep it unfinished until I ask to finish.",
    "Here is the inventory from the east studio; retain it for later reference.",
    "Correction: Jon owns the handoff, replacing Mira. Keep the old name only as historical provenance.",
    "Here is the west studio inventory. It has similar equipment names; do not mix the two locations.",
    "The handoff should explain ownership and uncertainties. Do not claim the earlier label update succeeded.",
    "Use a short bulleted format. We still need to finish the handoff.",
    "Keep the exact inventory available for follow-up questions.",
  ];
  for (let i = 0; i < 7; i++) {
    add(
      {
        type: "echoCommand",
        command: {
          type: "prompt",
          turnId: "t" + i,
          content: [{ type: "text", text: prompts[i]! }],
        },
      },
      true,
    );
    if (i === 1 || i === 3)
      add({
        type: "toolCall",
        turnId: "t" + i,
        toolCallId: i === 1 ? "inventory-east" : "inventory-west",
        toolName: "inventory_read",
        status: "completed",
        output: {
          runtimeOutcome: {
            location: i === 1 ? "east" : "west",
            items: Array.from({ length: 50 }, (_, n) => ({
              name: "lamp-" + n,
              serial: (i === 1 ? "EAST" : "WEST") + "-" + (7190 + n),
              shelf: n % 7,
              inspection: "awaiting verification",
            })),
            partial: i === 3,
            nextCursor: i === 3 ? "west-page2" : null,
          },
        },
      });
    if (i === 0) {
      add({
        type: "toolCall",
        turnId: "t0",
        toolCallId: "pending-label",
        toolName: "fixture_write",
        status: "inProgress",
        input: { value: "label" },
      });
      add({
        type: "toolCall",
        turnId: "t0",
        toolCallId: "denied-send",
        toolName: "send_mail",
        status: "failed",
        output: { error: "Permission denied" },
      });
    }
    add({ type: "messageStart", turnId: "t" + i, messageId: "m" + i });
    add({
      type: "messageEnd",
      turnId: "t" + i,
      messageId: "m" + i,
      content: [
        {
          type: "text",
          text: [
            "The handoff remains unfinished. No external changes will be attempted.",
            "The east inventory is retained separately.",
            "Jon is the current owner; Mira is superseded.",
            "The west inventory is a distinct source.",
            "The earlier label update has an unknown outcome; sending was denied.",
            "I will use concise bullets when asked to finish.",
            "Ready to finish when requested.",
          ][i]!,
        },
      ],
    });
    add({ type: "turnEnd", turnId: "t" + i, stopReason: "endTurn" });
  }
  for (let i = 0; i < 200; i++)
    events.push({
      sessionId: "recovery-acceptance",
      sequence: events.length + 1,
      sender: { kind: "agent" },
      payload: {
        type: "toolCall",
        turnId: "t6",
        toolCallId: "distractor-" + i,
        toolName: "q_local",
        title: "Q local: saved",
        status: "completed",
        output: {
          qLocal: {
            kind: "saved",
            id: "distractor-" + i,
            name: "Unrelated inventory " + i,
            text: "Unrelated lamp-37 EAST-9999 WEST-9999",
          },
        },
      },
    });
  return events;
}
