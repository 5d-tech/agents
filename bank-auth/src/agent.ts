// The bank's agent. Help is public. Account actions and optional model
// requests need a signed-in customer.
//
// Every account action goes to the bank's backend with the session's grant.
// Without one, the backend refuses and the tool call fails where the user can
// see it. The agent then asks the host to sign the user in with an
// `authorization` request and waits; the host answers on `respond`, whose
// token the guard has already checked by the time the turn resumes, and the
// agent tries the same action again.
//
// "Open my dashboard" installs a scene (src/dashboard.ts) whose "Show
// balances" button sends a `custom` command. That custom turn acts like the
// chat's balance question, so a signed-out user is asked to sign in from a
// scene the same way: the scene never sees the sign-in.
//
// Budget questions use the same read-only tool. Only the bank executes actions.

import {
  type CustomTurnContext,
  createAgentServer,
  type JsonObject,
  promptText,
  protectedResourceMetadataUrl,
  protocolRoot,
  type TurnContext,
  type TurnOutputContext,
  type TurnResult,
} from "@portal-protocol/core/v1";
import {
  BALANCES,
  DASHBOARD_HTML,
  SHOW_BALANCES,
  SIGNED_OUT,
} from "./dashboard.ts";
import {
  createBankModel,
  PaymentInput,
  type QuestionContext,
} from "./model.ts";
import { type Principal, ResourceGuard } from "./resource-guard.ts";
import { BANK_SCOPES, READ_ACCOUNTS, WRITE_PAYMENTS } from "./scopes.ts";

// Type aliases, not interfaces, so that results are assignable to JSON.
type Account = { name: string; balance: number };
type Payment = { amount: number; to: string; newBalance: number };

/** The bank's backend refused: the session lacks a grant. */
class NotAuthorized extends Error {
  override readonly name = "NotAuthorized";
  readonly scopes: readonly string[];

  constructor(scopes: readonly string[]) {
    super(`requires ${scopes.join(" ")}`);
    this.scopes = scopes;
  }
}

/** The bank's core system, keyed by customer email. Every call checks the
 * caller's grant, as a real backend would. A customer it has not seen yet (one
 * who just signed up) gets play money. Balances live in memory. */
export class Bank {
  readonly #ledger = new Map<string, Account[]>([
    [
      "alice@example.com",
      [
        { name: "Checking", balance: 2340.12 },
        { name: "Savings", balance: 10000 },
      ],
    ],
    ["bob@example.com", [{ name: "Checking", balance: 512 }]],
  ]);

  /** Lists the caller's accounts. Needs accounts:read. */
  listAccounts(who: Principal | undefined): Account[] {
    const user = authorized(who, [READ_ACCOUNTS]);
    return this.#accounts(user).map((a) => ({ ...a }));
  }

  /** Pays `amount` from the caller's first account. Needs accounts:read and payments:write. */
  sendPayment(who: Principal | undefined, amount: number, to: string): Payment {
    const user = authorized(who, [READ_ACCOUNTS, WRITE_PAYMENTS]);
    const from = this.#accounts(user)[0];
    const cents = Math.round(amount * 100);
    if (!Number.isSafeInteger(cents) || cents <= 0) {
      throw new Error("invalid payment amount");
    }
    if (from === undefined || Math.round(from.balance * 100) < cents) {
      throw new Error("insufficient funds");
    }
    from.balance = (Math.round(from.balance * 100) - cents) / 100;
    return { amount, to, newBalance: from.balance };
  }

  /** The caller's accounts, opened with play money on first use. */
  #accounts(user: Principal): Account[] {
    const key = user.email ?? user.sub;
    let accounts = this.#ledger.get(key);
    if (accounts === undefined) {
      accounts = [
        { name: "Checking", balance: 1000 },
        { name: "Savings", balance: 5000 },
      ];
      this.#ledger.set(key, accounts);
    }
    return accounts;
  }
}

/** Returns the principal when it holds every scope, or throws NotAuthorized. */
function authorized(
  who: Principal | undefined,
  scopes: readonly string[],
): Principal {
  if (who === undefined || !scopes.every((s) => who.scopes.has(s))) {
    throw new NotAuthorized(scopes);
  }
  return who;
}

export interface BankAgentOptions {
  origin: string;
  issuer: string;
  jwksUrl: string;
  /** Default false: anyone can chat, and sign-in is asked for when needed. */
  required?: boolean;
  model?: ReturnType<typeof createBankModel>;
}

/** The no-key tutorial has one explicit command, "send $40 to Bob".
 * A configured model handles all payment phrasing, including this form. */
function offlinePayment(command: string) {
  const [, price, preposition, to, extra] = command.split(" ");
  if (
    !price?.startsWith("$") ||
    preposition?.toLowerCase() !== "to" ||
    extra !== undefined
  )
    return;
  const value = price.slice(1);
  if (!value || !Array.from(value).every((c) => "0123456789.".includes(c)))
    return;
  return PaymentInput.safeParse({ amount: Number(value), to }).data;
}

/** Match the whole command so a question about a balance or a hypothetical
 * payment cannot be mistaken for a request to perform the action. */
function isBalanceCommand(command: string) {
  const noun = command.replace(
    /^(?:check|show|list|get|tell|display|view|what'?s|what is|what are)(?: me)? /,
    "",
  );
  return (
    /^(?:(?:my|the|our) )?(?:current )?(?:account )?(?:balances?|accounts?)$/.test(
      noun,
    ) ||
    /^how much (?:money )?(?:do i have(?: left)?|is available|is)(?: in my accounts?)?$/.test(
      command,
    )
  );
}

/** A budget question can need a fresh read even when it never says "balance". */
function needsBalances(text: string) {
  return (
    /\b(?:afford|affordability|my budget|my checking|my savings|my funds|my accounts?)\b/.test(
      text,
    ) ||
    /\b(?:my|the|those|these|our|current|using) (?:demo |account )?balances?\b/.test(
      text,
    ) ||
    /\b(?:(?:can|could|should) i (?:buy|spend|pay|save|cover)|do i have enough|would i have left)\b/.test(
      text,
    )
  );
}

interface Exchange {
  subject: string;
  question: string;
  answer: string;
  usedBalances: boolean;
}

/** Builds the bank's agent behind its resource guard. Serve `fetch`. */
export function createBankAgent(opts: BankAgentOptions, bank = new Bank()) {
  // Remember only an exchange this server completed. A host can supply a
  // session log on resume, so never recover trusted bank facts from it.
  const exchanges = new Map<string, Exchange>();
  const welcome = [
    "Welcome to Example Bank! This demo shows how to sign in to an external service from chat.",
    "",
    "1. Type **Sign in** to start.",
    "2. Choose **Sign in** when prompted. Use the prefilled login on the bank’s page and approve access.",
    "3. Back here, ask **Who am I?** to check that the chat remembers you.",
    "",
    "Use fictional details only. Never type a password in chat. Type **help** to see these steps again.",
  ].join("\n");
  // Assigned below; turns only run after a request reaches the guard.
  let guard: ResourceGuard | undefined;

  /**
   * Runs one bank action as a tool call. When the backend refuses for want
   * of a grant, the call fails visibly, the agent asks the host to sign the
   * user in (or widen the grant), and on success runs the action again as a
   * new call. Undefined when the user did not sign in.
   */
  async function act<T extends JsonObject>(
    ctx: TurnOutputContext,
    tool: string,
    input: JsonObject,
    reason: string,
    action: (who: Principal | undefined) => T,
  ): Promise<{ who: Principal; result: T } | undefined> {
    for (let attempt = 0; ; attempt++) {
      const who = guard?.principal(ctx.sessionId);
      const call = ctx.toolCall(tool, input);
      let result: T;
      try {
        result = action(who);
      } catch (error) {
        if (!(error instanceof NotAuthorized)) {
          call.fail({ error: String(error) });
          throw error;
        }
        call.fail({
          error: "not_authorized",
          requires: error.scopes.join(" "),
        });
        if (attempt > 0) return undefined;
        const wanted = new Set([...(who?.scopes ?? []), ...error.scopes]);
        const answer = await ctx.request("authorization", {
          scope: [...wanted].join(" "),
          reason,
        });
        if (answer.decision !== "authorized") return undefined;
        continue;
      }
      call.complete(result);
      // The action succeeded, so the backend saw a principal.
      return who === undefined ? undefined : { who, result };
    }
  }

  /** Sends one complete text message. */
  function say(ctx: TurnOutputContext, text: string) {
    const message = ctx.message();
    message.text(text);
    message.end();
  }

  /** The same bank tool checks the grant for offline and confirmed payments. */
  async function pay(ctx: TurnContext, amount: number, to: string) {
    let done: { who: Principal; result: Payment } | undefined;
    try {
      done = await act(
        ctx,
        "send_payment",
        { amount, to },
        `To send $${amount.toFixed(2)} to ${to} from your account.`,
        (who) => bank.sendPayment(who, amount, to),
      );
    } catch {
      say(ctx, `Your checking account doesn't have $${amount.toFixed(2)}.`);
      return;
    }
    if (done === undefined) {
      say(
        ctx,
        "I can't send money without your permission. No play money moved.",
      );
      return;
    }
    say(
      ctx,
      `Done, ${done.who.name ?? done.who.email}: sent $${amount.toFixed(2)} to ${to}. Checking now has $${done.result.newBalance.toFixed(2)}.`,
    );
  }

  /** Keep sign-in, the dashboard and direct balance checks free. */
  async function runTurn(ctx: TurnContext): Promise<TurnResult | undefined> {
    const question = promptText(ctx).trim();
    const input = question
      .replace(/\s+/g, " ")
      .replace(/^please[, ]+/i, "")
      .replace(/[.!?]+$/, "")
      .replace(/,? please$/i, "")
      .trim();
    const request = input.replace(/^(?:can|could|would) you (?:please )?/i, "");
    const lookup = request.toLowerCase().replaceAll("’", "'");
    if (!lookup || /^(?:help|hi|hello|hey)$/.test(lookup)) {
      say(ctx, welcome);
      return;
    }

    if (
      /^(?:(?:sign|log)(?: me |[ -]?)in|who am i|am i signed in)$/.test(lookup)
    ) {
      let who = guard?.principal(ctx.sessionId);
      if (!who) {
        const answer = await ctx.request("authorization", {
          scope: "openid profile",
          reason:
            "Let Example Bank confirm your identity and show your demo name in this chat.",
        });
        if (answer.decision === "authorized")
          who = guard?.principal(ctx.sessionId);
      }
      say(
        ctx,
        who
          ? `You’re signed in to Example Bank${who.name ? ` as ${who.name}` : ""}.`
          : "You’re signed out. Type **Sign in** whenever you’re ready.",
      );
      return;
    }

    if (!opts.model && lookup.startsWith("send ")) {
      const payment = offlinePayment(request);
      if (!payment) {
        say(
          ctx,
          "I didn’t send anything. In the offline demo, use the form “send $10 to Erik”.",
        );
        return;
      }
      await pay(ctx, payment.amount, payment.to);
      return;
    }

    if (
      /^(?:(?:open|show|view|launch)(?: me)? )?(?:(?:my|the) )?dashboard$/.test(
        lookup,
      )
    ) {
      ctx.setScene({
        html: DASHBOARD_HTML,
        sceneId: ctx.newSceneId(),
        title: "Example Bank",
      });
      say(ctx, "I opened your dashboard. Press Show balances there.");
      return;
    }

    if (isBalanceCommand(lookup)) {
      const done = await act(
        ctx,
        "list_accounts",
        {},
        "To look up your balances.",
        (who) => ({ accounts: bank.listAccounts(who) }),
      );
      if (done === undefined) {
        say(
          ctx,
          "Without signing in I can't see your accounts. Type 'help' for the demo commands.",
        );
        return;
      }
      const lines = done.result.accounts.map(
        (a) => `- ${a.name}: $${a.balance.toFixed(2)}`,
      );
      say(
        ctx,
        `Here are your accounts, ${done.who.name ?? done.who.email}:\n${lines.join("\n")}`,
      );
      return;
    }

    let signedIn = guard?.principal(ctx.sessionId);
    if (opts.model) {
      if (question.length > 1000) {
        say(ctx, "Please shorten your question to 1,000 characters or fewer.");
        return;
      }
      const previous = exchanges.get(ctx.sessionId);
      const context: QuestionContext = {};
      const followUp =
        previous?.usedBalances &&
        previous.subject === signedIn?.sub &&
        signedIn.scopes.has(READ_ACCOUNTS);
      if (needsBalances(lookup) || followUp) {
        const read = await act(
          ctx,
          "list_accounts",
          {},
          "To use demo account labels and balances in this AI answer and your next follow-up. Use fictional details only.",
          (who) => ({ accounts: bank.listAccounts(who) }),
        );
        if (!read) {
          say(
            ctx,
            "I need read access to use your demo balances. I didn't send your question or spend an AI turn.",
          );
          return;
        }
        signedIn = read.who;
        context.accounts = read.result.accounts;
      } else if (!signedIn) {
        const answer = await ctx.request("authorization", {
          scope: "openid",
          reason:
            "Sign in to use up to two AI turns per demo account, including payment requests. Use fictional details only.",
        });
        if (answer.decision === "authorized") {
          signedIn = guard?.principal(ctx.sessionId);
        }
      }
      if (!signedIn) {
        say(
          ctx,
          "I didn't send your question. Type 'help' for the demo commands.",
        );
        return;
      }
      if (
        previous?.subject === signedIn.sub &&
        (!previous.usedBalances || context.accounts)
      ) {
        context.previous = {
          question: previous.question,
          answer: previous.answer,
        };
      }
      const reply = await opts.model(
        signedIn.sub,
        question,
        ctx.signal,
        context,
      );
      if (ctx.signal.aborted) return { usage: reply.usage };
      if (reply.payment) {
        const { amount, to } = reply.payment;
        const answer = await ctx.request("question", {
          question: `Send $${amount.toFixed(2)} in play money to ${to} from checking?`,
          options: ["yes", "no"],
        });
        if (answer.decision === "yes" && !ctx.signal.aborted) {
          await pay(ctx, amount, to);
        } else {
          say(ctx, "Payment cancelled. No play money moved.");
        }
        return { usage: reply.usage };
      }
      if (reply.usage) {
        exchanges.set(ctx.sessionId, {
          subject: signedIn.sub,
          question,
          answer: reply.text,
          usedBalances: context.accounts !== undefined,
        });
      }
      say(ctx, reply.text);
      return { usage: reply.usage };
    }
    say(
      ctx,
      `${signedIn ? `Hi ${signedIn.name ?? signedIn.email}. ` : ""}I'm Example Bank's assistant. Wires usually arrive the same business day. ACH transfers take one to three. Type **help** for the sign-in demo.`,
    );
  }

  /** Answers the dashboard's "Show balances": the balances as a scene
   * event, after a sign-in when the session has none. */
  async function runCustomTurn(ctx: CustomTurnContext): Promise<undefined> {
    const { name, sceneId } = ctx.input;
    if (name !== SHOW_BALANCES) {
      say(ctx, `The dashboard asked for "${name}", which I don't know.`);
      return;
    }
    const done = await act(
      ctx,
      "list_accounts",
      {},
      "To show your balances on the dashboard.",
      (who) => ({ accounts: bank.listAccounts(who) }),
    );
    if (done === undefined) {
      ctx.custom(sceneId, SIGNED_OUT, {});
      say(ctx, "Without signing in I can't show your balances.");
      return;
    }
    ctx.custom(sceneId, BALANCES, { accounts: done.result.accounts });
    say(ctx, "Your balances are on the dashboard.");
  }

  const resourceMetadata = protectedResourceMetadataUrl(
    protocolRoot(opts.origin),
  );
  if (resourceMetadata === undefined) {
    throw new Error(`not an absolute origin: ${opts.origin}`);
  }
  const server = createAgentServer({
    name: "example-bank",
    description:
      "Try external sign-in and see how Example Bank recognizes you in chat.",
    openingPrompt: "help",
    capabilities: ["scene.v1"],
    // The SDK puts this on the card; the guard serves the metadata it names.
    auth: { required: opts.required ?? false, resourceMetadata },
    onSessionClosed: (id) => exchanges.delete(id),
    runTurn,
    runCustomTurn,
  });
  guard = new ResourceGuard(server, {
    origin: opts.origin,
    issuer: opts.issuer,
    jwksUrl: opts.jwksUrl,
    scopesSupported: BANK_SCOPES,
  });
  return { guard, fetch: guard.fetch };
}

if (import.meta.main) {
  const port = Number(process.env.AGENT_PORT ?? 4200);
  const issuer = process.env.AUTH_ISSUER ?? "http://localhost:4100/api/auth";
  const key = process.env.OPENROUTER_API_KEY?.trim();
  const agent = createBankAgent({
    origin: `http://localhost:${port}`,
    issuer,
    jwksUrl: `${issuer}/jwks`,
    required: process.env.AUTH_REQUIRED === "1",
    model: key ? createBankModel(key) : undefined,
  });
  Bun.serve({ port, fetch: agent.fetch, idleTimeout: 0 });
  console.log(`agent: http://localhost:${port}/portal.v1`);
  console.log(
    `protected-resource metadata: ${agent.guard.resourceMetadataUrl}`,
  );
}
