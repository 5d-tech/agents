// One completion per turn. A tool call proposes a payment. The bank host
// shows the details for confirmation before the agent checks the grant.

import { Database } from "bun:sqlite";
import {
  parseJsonText,
  TurnFailedError,
  type Usage,
} from "@portal-protocol/core/v1";
import { z } from "zod";

const SYSTEM = `You are Example Bank's assistant. Everything is fictional play money.
Answer directly in under 90 words. Use the previous exchange to understand follow-ups.
Only the current bank snapshot below is authoritative for funds. Never claim to perform an action.
When asked to send play money now, call send_payment once. Interpret "ten bucks" as 10 dollars. Copy the recipient name exactly. The bank will ask for confirmation. Never use a tool for a question about fees, a hypothetical, a negation, a scheduled or conditional payment, or multiple payments. If the amount or recipient is missing or unclear, ask for clarification. Never invent details.
For affordability, suggest a realistic type of purchase and a concrete cash budget using the snapshot. Show the math and what remains. Respect any requested reserve. Label assumptions, include costs like tax and repairs, and distinguish cash on hand from monthly affordability. Do not invent income, loan terms or market prices. No real financial advice or requests for personal details.
If you need balances and have no snapshot, suggest "use my balances" in the question.
Wires usually arrive the same business day and ACH takes one to three business days.`;

export interface QuestionContext {
  accounts?: readonly { name: string; balance: number }[];
  previous?: { question: string; answer: string };
}

/** Compute totals in cents. Only the demo account labels and amounts leave
 * the bank. Never serialize the principal, session or raw tool events. */
function messages(question: string, { accounts, previous }: QuestionContext) {
  let system = SYSTEM;
  if (accounts) {
    const total = accounts.reduce(
      (sum, a) => sum + Math.round(a.balance * 100),
      0,
    );
    const balances = accounts.map((a) => `${a.name} $${a.balance.toFixed(2)}`);
    system += `\nCurrent bank snapshot (USD): ${balances.join(", ")}. Total cash $${(total / 100).toFixed(2)}.`;
    const example = Math.floor((total * 0.8) / 100);
    system += `\nIllustrative 20% buffer if none specified: spending up to $${example} all-in leaves $${((total - example * 100) / 100).toFixed(2)}.`;
  }
  const result = [{ role: "system", content: system }];
  if (previous) {
    result.push(
      { role: "user", content: previous.question },
      { role: "assistant", content: previous.answer },
    );
  }
  result.push({ role: "user", content: question });
  return result;
}

const paymentTool = {
  type: "function",
  function: {
    name: "send_payment",
    description:
      "Propose a single immediate play-money payment for confirmation.",
    parameters: {
      type: "object",
      properties: {
        amount: {
          type: "number",
          description:
            "Positive USD amount in dollars with at most two decimal places.",
        },
        to: {
          type: "string",
          description: "One fictional recipient name or handle.",
        },
      },
      required: ["amount", "to"],
      additionalProperties: false,
    },
  },
};

/** Validate both the amount and the name shown on the confirmation card. */
export const PaymentInput = z.strictObject({
  amount: z
    .number()
    .positive()
    .max(999_999_999.99)
    .refine((n) => Number(n.toFixed(2)) === n),
  to: z
    .string()
    .trim()
    .min(1)
    .max(80)
    .regex(/^@?[\p{L}\p{N}][\p{L}\p{M}\p{N} ._'’-]*$/u),
});

const PaymentCall = z.object({
  type: z.literal("function"),
  function: z.object({
    name: z.literal("send_payment"),
    arguments: z
      .string()
      .transform((value) => parseJsonText(value))
      .pipe(PaymentInput),
  }),
});

const Completion = z.object({
  usage: z.object({
    prompt_tokens: z.int().nonnegative(),
    completion_tokens: z.int().nonnegative(),
  }),
  choices: z.array(
    z.object({
      finish_reason: z.string().nullish(),
      message: z.object({
        content: z.string().nullish(),
        tool_calls: z.array(z.unknown()).nullish(),
      }),
    }),
  ),
});

type Answer =
  | { text: string; payment?: never; usage?: Usage }
  | { payment: z.infer<typeof PaymentInput>; text?: never; usage: Usage };

/** Shares the two-turn allowance across sessions, including concurrent ones. */
export function createBankModel(
  apiKey: string,
  database = ":memory:",
  send: (request: Request) => Promise<Response> = fetch,
) {
  const db = new Database(database, { create: true });
  db.exec(`
    CREATE TABLE IF NOT EXISTS model_turns (subject TEXT NOT NULL, day TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS by_subject ON model_turns(subject);
    CREATE INDEX IF NOT EXISTS by_day ON model_turns(day);
  `);
  // A single write reserves a turn before any network I/O. Even a timeout
  // might have been billed. Open sign-up also warrants a site-wide ceiling.
  const reserve = db.query(`
    INSERT INTO model_turns (subject, day)
    SELECT ?1, date('now')
    WHERE (SELECT count(*) FROM model_turns WHERE subject = ?1) < 2
      AND (SELECT count(*) FROM model_turns WHERE day = date('now')) < 1000
  `);

  /** Sends at most one completion and reports the provider's token counts. */
  return async function answer(
    subject: string,
    question: string,
    signal: AbortSignal,
    context: QuestionContext = {},
  ): Promise<Answer> {
    if (!reserve.run(subject).changes) {
      return {
        text: "Demo limit reached. Each account gets two AI turns, including payment requests. The prefilled account is shared. You can still check your balance or type **help**.",
      };
    }
    try {
      const response = await send(
        new Request("https://openrouter.ai/api/v1/chat/completions", {
          method: "POST",
          headers: {
            authorization: `Bearer ${apiKey}`,
            "content-type": "application/json",
          },
          body: JSON.stringify({
            model: "upstage/solar-mini-4-5",
            max_tokens: 160,
            reasoning: { enabled: false },
            messages: messages(question, context),
            tools: [paymentTool],
            tool_choice: "auto",
            parallel_tool_calls: false,
          }),
          signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
          redirect: "error",
        }),
      );
      if (!response.ok) throw new Error(`Model HTTP ${response.status}`);
      const result = Completion.parse(await response.json());
      const usage = {
        inputTokens: result.usage.prompt_tokens,
        outputTokens: result.usage.completion_tokens,
      };
      const choice = result.choices[0];
      const calls = choice?.message.tool_calls;
      if (calls?.length || choice?.finish_reason === "tool_calls") {
        const call = PaymentCall.safeParse(calls?.[0]);
        if (
          result.choices.length !== 1 ||
          calls?.length !== 1 ||
          choice?.finish_reason !== "tool_calls" ||
          !call.success
        ) {
          throw new TurnFailedError(
            "I couldn't verify a single payment. Nothing was sent.",
            { usage },
          );
        }
        return { payment: call.data.function.arguments, usage };
      }
      const text = choice?.message.content?.trim();
      if (!text)
        throw new TurnFailedError("The model returned no answer.", { usage });
      return { text, usage };
    } catch (error) {
      if (error instanceof TurnFailedError) throw error;
      // Provider errors and validation messages may contain confidential data.
      throw new TurnFailedError(
        "The model is unavailable. This attempt counts toward the two-turn limit.",
      );
    }
  };
}
