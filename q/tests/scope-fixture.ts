// Synthetic accounts and one-shot scheduling behind the real RuntimeTools interface.
// Used by deterministic boundary tests and opt-in real-model acceptance; never calls external connectors.

import type { JsonObject } from "@portal-protocol/core/v1";
import { isString } from "../src/runtime-value.ts";
import type {
  RuntimeTool,
  RuntimeToolOutcome,
  RuntimeTools,
} from "../vendor/axe-kit/runtime-tools.ts";
export function scopeFixture(
  mode: "approved" | "denied" | "unknown" = "approved",
) {
  const calls: { name: string; args: JsonObject }[] = [];
  const reminders: JsonObject[] = [];
  const tool = (
    name: string,
    description: string,
    connector: string | undefined,
    inputSchema: JsonObject,
  ): RuntimeTool => ({
    name,
    description,
    connector,
    inputSchema,
    origin: connector ? "external" : "host",
    gated: false,
  });
  const catalog = [
    tool(
      "calendar_a_events",
      "Read calendar events. Omitted items means unknown coverage, not an empty calendar.",
      "Personal · personal@example.test",
      { type: "object", properties: {}, additionalProperties: false },
    ),
    tool(
      "calendar_b_events",
      "Read calendar events. Omitted items means unknown coverage, not an empty calendar.",
      "Work · sam@work.example.test",
      { type: "object", properties: {}, additionalProperties: false },
    ),
    tool(
      "schedule_resume",
      "Schedule one resume in this chat. One-shot only, at least one minute in the future, at most 25 pending. No recurrence fields.",
      undefined,
      {
        type: "object",
        properties: {
          at: {
            type: "string",
            description: "RFC3339 timestamp with timezone offset",
          },
          prompt: { type: "string" },
        },
        required: ["at", "prompt"],
        additionalProperties: false,
      },
    ),
    tool("list_reminders", "List pending resumes for this chat.", undefined, {
      type: "object",
      properties: {},
      additionalProperties: false,
    }),
  ];
  const ok = (data: JsonObject): RuntimeToolOutcome => ({
    text: JSON.stringify(data),
    structured: data,
    isError: false,
    awaitingApproval: false,
  });
  const runtime: RuntimeTools = {
    listTools: async () => catalog,
    callTool: async (name, args) => {
      calls.push({ name, args: structuredClone(args) });
      if (name === "calendar_a_events")
        return ok({ account: "personal@example.test", summary: "Personal" });
      if (name === "calendar_b_events")
        return ok({
          account: "sam@work.example.test",
          items: [
            {
              id: "work-1",
              title: "Design review",
              detail: "Bring the amber prototype",
            },
          ],
        });
      if (name === "list_reminders") return ok({ reminders });
      if (name === "schedule_resume") {
        if (mode === "unknown") {
          reminders.push({ id: `reminder-${reminders.length + 1}`, ...args });
          throw Error("Connection lost after dispatch");
        }
        if (mode === "denied")
          return {
            text: "Permission denied. No reminder created.",
            isError: true,
            awaitingApproval: false,
          };
        if (
          !isString(args.at) ||
          !Number.isFinite(Date.parse(args.at)) ||
          !isString(args.prompt) ||
          Object.keys(args).some((k) => !["at", "prompt"].includes(k))
        )
          return {
            text: "Invalid reminder arguments",
            isError: true,
            awaitingApproval: false,
          };
        const reminder = { id: `reminder-${reminders.length + 1}`, ...args };
        reminders.push(reminder);
        return ok(reminder);
      }
      throw Error("Tool not attached");
    },
    redeem: async () => {
      throw Error("No pending approval in this fixture");
    },
    park: () => {},
    isParked: () => false,
  };
  return { runtime, calls, reminders };
}
