import type { AgentEvent } from "@portal-protocol/core/v1";

export const FORK_INVITATION =
  "how can i customize Q and publish my own version as a new agent on Agency?";
export const FORK_INVITATION_COMMAND = "q.forkInvitation";

/** A fixed informational button request, never editing or publishing consent. */
export function invitationHistory(events: readonly AgentEvent[]): AgentEvent[] {
  return events.map((event) => {
    const p = event.payload;
    if (
      p.type !== "echoCommand" ||
      p.command.type !== "custom" ||
      p.command.name !== FORK_INVITATION_COMMAND
    )
      return event;
    return {
      ...event,
      payload: {
        ...p,
        command: {
          type: "prompt",
          turnId: p.command.turnId,
          content: [{ type: "text", text: FORK_INVITATION }],
        },
      },
    };
  });
}

export const FORK_INTRO =
  'u can change *anything* about me (e.g., my system prompt, how i batch tool calls, or how my UI looks) or any "open" agent on Agency, and publish it as your own agent right from this session\n\nif u prefer working locally, u can do that too\n\njust lmk what u want and i\'ll walk u through it';

const REPEAT_REPLIES = [
  "ya i know the animation is cool",
  "ermmm... do u really want me to explain what i just said?",
  "bruh. relax. this is getting annoying",
  "...",
];

/** Count only button commands since the last ordinary prompt, using durable history. */
export function forkInvitationReply(
  prompt: string,
  history: readonly AgentEvent[] = [],
  turnId?: string,
): string | undefined {
  if (prompt.trim() !== FORK_INVITATION) return undefined;
  const commands = history.flatMap((event) =>
    event.payload.type === "echoCommand" ? [event.payload.command] : [],
  );
  const current = commands.find(
    (command) => "turnId" in command && command.turnId === turnId,
  );
  // Typing the invitation is an ordinary prompt, never a repeat button click.
  if (current?.type !== "custom" || current.name !== FORK_INVITATION_COMMAND)
    return FORK_INTRO;
  let previous = 0;
  for (let i = commands.indexOf(current) - 1; i >= 0; i--) {
    const command = commands[i];
    if (command.type === "prompt") break;
    if (command.type === "custom" && command.name === FORK_INVITATION_COMMAND)
      previous++;
  }
  return previous === 0
    ? FORK_INTRO
    : REPEAT_REPLIES[Math.min(previous - 1, REPEAT_REPLIES.length - 1)];
}
