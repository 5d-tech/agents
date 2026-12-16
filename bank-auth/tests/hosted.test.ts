// The hosted bank: authorization server and agent on one origin, kept in
// SQLite, as `src/server.ts` runs it behind a tunnel.

import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentEvent } from "@portal-protocol/core/v1";
import { headlessUser } from "../src/headless-user.ts";
import { Host } from "../src/host.ts";
import { createBankModel } from "../src/model.ts";
import { authorize, prepareAuthorization } from "../src/oauth-client.ts";
import { createHostedBank } from "../src/server.ts";

const dir = mkdtempSync(join(tmpdir(), "bank-auth-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

/** Starts the bank on `port` (0 for any) with the given SQLite file. */
async function start(
  database: string,
  port = 0,
  model?: ReturnType<typeof createBankModel>,
) {
  let handler: (r: Request) => Promise<Response> | Response = () =>
    new Response(null, { status: 503 });
  const http = Bun.serve({ port, idleTimeout: 0, fetch: (r) => handler(r) });
  const origin = `http://localhost:${http.port}`;
  const bank = await createHostedBank({
    origin,
    localOrigin: origin,
    database,
    secret: "hosted-test-secret",
    model,
  });
  handler = bank.fetch;
  return { origin, port: http.port, stop: () => http.stop(true) };
}

test("only signed-in AI questions spend model turns and report usage across sessions", async () => {
  const requests: Request[] = [];
  const model = createBankModel("fake-key", ":memory:", async (request) => {
    requests.push(request);
    return Response.json({
      choices: [{ message: { content: "Usually the same business day." } }],
      usage: { prompt_tokens: 123, completion_tokens: 6 },
    });
  });
  const bank = await start(join(dir, "questions.sqlite"), 0, model);
  /** Connects a fresh client to the same bank account. */
  async function connect(consent = true, agentUrl = bank.origin) {
    const host = new Host({
      agentUrl,
      clientName: "model test",
      redirectUri: "http://127.0.0.1:9/callback",
      userAgent: headlessUser("alice@example.com", "alice-password"),
      confirm: async () => consent,
    });
    await host.connect();
    return host;
  }
  try {
    const prompt = "How long do wires take?";
    const declined = await connect(false);
    const welcome = await declined.welcome();
    expect(welcome).toContain("Welcome to Example Bank");
    expect(welcome).toContain("Who am I?");
    expect(welcome).not.toMatch(/balance|send \$|dashboard|wires|afford/i);
    expect(welcome).toContain("Sign in");
    expect(declined.signedIn).toBe(false);
    const opening = (await declined.session()).log;
    expect(opening.filter((e) => e.payload.type === "messageEnd")).toHaveLength(
      1,
    );
    expect(opening.some((e) => e.payload.type === "request")).toBe(false);
    expect(opening.at(-1)?.payload).toMatchObject({
      type: "turnEnd",
      turnId: "opening",
    });
    expect(opening.at(-1)?.payload).not.toHaveProperty("usage");
    expect(requests).toHaveLength(0);
    const cancel = await collect(declined.chat("Sign in"));
    expect(JSON.stringify(cancel)).toContain("signed out");
    expect(declined.signedIn).toBe(false);
    const identity = await connect(true);
    const signIn = await collect(identity.chat("Sign in"));
    expect(JSON.stringify(signIn)).toContain(
      "signed in to Example Bank as Alice",
    );
    expect(identity.scope.split(" ")).toContain("profile");
    expect(identity.scope).not.toMatch(/accounts:read|payments:write/);
    const who = await collect(identity.chat("Who am I?"));
    expect(who.some((e) => e.payload.type === "request")).toBe(false);
    expect(JSON.stringify(who)).toContain("signed in to Example Bank as Alice");
    expect(requests).toHaveLength(0);
    expect(JSON.stringify(await collect(declined.chat(prompt)))).toContain(
      "didn't send",
    );
    const denied = await collect(declined.chat("What can I afford?"));
    expect(tools(denied)).toEqual(["list_accounts:failed"]);
    expect(JSON.stringify(denied)).toContain("didn't send");
    expect(requests).toHaveLength(0);
    const host = await connect();
    await collect(host.chat("help"));
    await collect(host.chat("a".repeat(1001)));
    expect(requests).toHaveLength(0);
    const first = await collect(host.chat(prompt));
    expect(
      first.some(
        (e) =>
          e.payload.type === "request" && e.payload.kind === "authorization",
      ),
    ).toBe(true);
    expect(host.scope).not.toContain("accounts:read");
    expect(JSON.stringify(first)).toContain("Usually the same business day.");
    expect(first.at(-1)?.payload).toMatchObject({
      type: "turnEnd",
      usage: { inputTokens: 123, outputTokens: 6 },
    });
    expect(tools(await collect(host.chat("what's my balance?")))).toEqual([
      "list_accounts:failed",
      "list_accounts:completed",
    ]);
    const direct = await collect(host.chat("whats my balance?"));
    expect(JSON.stringify(direct)).toContain("Checking:");
    expect(requests).toHaveLength(1);
    const followUp = "How much does a wire cost from a checking account?";
    const second = await collect(host.chat(followUp));
    expect(tools(second)).toEqual([]);
    expect(second.at(-1)?.payload).toMatchObject({
      usage: { inputTokens: 123, outputTokens: 6 },
    });
    const otherSession = await connect(true);
    const third = await collect(otherSession.chat(prompt));
    expect(JSON.stringify(third)).toContain("Demo limit reached");
    expect(third.at(-1)?.payload).not.toHaveProperty("usage");
    expect(requests).toHaveLength(2);
    for (const [index, request] of requests.entries()) {
      expect(request.url).toBe("https://openrouter.ai/api/v1/chat/completions");
      expect(request.headers.get("authorization")).toBe("Bearer fake-key");
      expect(await request.json()).toEqual({
        model: "upstage/solar-mini-4-5",
        max_tokens: 160,
        reasoning: { enabled: false },
        tools: [
          {
            type: "function",
            function: expect.objectContaining({ name: "send_payment" }),
          },
        ],
        tool_choice: "auto",
        parallel_tool_calls: false,
        messages: [
          { role: "system", content: expect.not.stringContaining("2340.12") },
          { role: "user", content: prompt },
          ...(index === 0
            ? []
            : [
                {
                  role: "assistant",
                  content: "Usually the same business day.",
                },
                { role: "user", content: followUp },
              ]),
        ],
      });
    }
  } finally {
    bank.stop();
  }
});

test("the model interprets a payment once and the person confirms each debit", async () => {
  const prompts: string[] = [];
  const confirmations: string[] = [];
  const model = createBankModel("fake", ":memory:", async (request) => {
    const body = await request.json();
    prompts.push(body.messages.at(-1).content);
    const args =
      prompts.length === 1
        ? { amount: 5.25, to: "Zoë O’Connor" }
        : { amount: 10, to: "Erik" };
    return Response.json({
      choices: [
        {
          finish_reason: "tool_calls",
          message: {
            content: null,
            tool_calls: [
              {
                type: "function",
                function: {
                  name: "send_payment",
                  arguments: JSON.stringify(args),
                },
              },
            ],
          },
        },
      ],
      usage: { prompt_tokens: 181, completion_tokens: 23 },
    });
  });
  const bank = await start(join(dir, "payments.sqlite"), 0, model);
  const host = new Host({
    agentUrl: bank.origin,
    clientName: "payment test",
    redirectUri: "http://127.0.0.1:9/callback",
    userAgent: headlessUser("bob@example.com", "bob-password"),
    confirm: async () => true,
    confirmPayment: async (question) => {
      confirmations.push(question);
      return confirmations.length === 1;
    },
  });
  try {
    await host.connect();
    const first = "Please get five bucks and a quarter over to Zoë O’Connor.";
    const sent = await collect(host.chat(first));
    expect(prompts).toEqual([first]);
    expect(tools(sent)).toEqual([
      "send_payment:failed",
      "send_payment:completed",
    ]);
    expect(JSON.stringify(sent)).toContain(
      "Bob: sent $5.25 to Zoë O’Connor. Checking now has $506.75",
    );
    expect(host.scope).toContain("payments:write");
    const second = "Send 10 bucks to Erik";
    const declined = await collect(host.chat(second));
    expect(prompts).toEqual([first, second]);
    expect(confirmations).toEqual([
      "Send $5.25 in play money to Zoë O’Connor from checking?",
      "Send $10.00 in play money to Erik from checking?",
    ]);
    expect(tools(declined)).toEqual([]);
    expect(JSON.stringify(declined)).toContain("Payment cancelled");
    for (const events of [sent, declined]) {
      expect(events.at(-1)?.payload).toMatchObject({
        usage: { inputTokens: 181, outputTokens: 23 },
      });
    }
    const third = await collect(host.chat("send $1 to bob"));
    expect(JSON.stringify(third)).toContain("Demo limit reached");
    expect(tools(third)).toEqual([]);
    const balance = await collect(host.chat("check my balance"));
    expect(JSON.stringify(balance)).toContain("Checking: $506.75");
    expect(prompts).toHaveLength(2);
  } finally {
    bank.stop();
  }
});

test("transfer fee questions use read-only access and never send money", async () => {
  const question = "Transfer fees: how should I include them in my budget?";
  const bank = await start(
    join(dir, "fees.sqlite"),
    0,
    async (_, prompt, _signal, context) => {
      expect(prompt).toBe(question);
      expect(context?.accounts?.[0]?.balance).toBe(2340.12);
      return { text: "Budget for each fee." };
    },
  );
  try {
    const host = new Host({
      agentUrl: bank.origin,
      clientName: "fees test",
      redirectUri: "http://127.0.0.1:9/callback",
      userAgent: headlessUser("alice@example.com", "alice-password"),
      confirm: async (_, scope) => scope === "accounts:read",
    });
    await host.connect();
    const reply = await collect(host.chat(question));
    expect(tools(reply)).toEqual([
      "list_accounts:failed",
      "list_accounts:completed",
    ]);
    expect(JSON.stringify(reply)).toContain("Budget for each fee.");
    expect(host.scope).not.toContain("payments:write");
  } finally {
    bank.stop();
  }
});

test("budget questions use current authorized balances and the last AI exchange", async () => {
  const requests: Request[] = [];
  const model = createBankModel("fake", ":memory:", async (request) => {
    requests.push(request);
    return Response.json({
      choices: [
        { message: { content: "For a used car, leave room for tax." } },
      ],
      usage: { prompt_tokens: 245, completion_tokens: 12 },
    });
  });
  const bank = await start(join(dir, "budget.sqlite"), 0, model);
  const host = new Host({
    agentUrl: bank.origin,
    clientName: "budget test",
    redirectUri: "http://127.0.0.1:9/callback",
    userAgent: headlessUser("alice@example.com", "alice-password"),
    confirm: async (_, scope) => scope.includes("accounts:read"),
  });
  try {
    await host.connect();
    const question = "What value of car could I afford?";
    const first = await collect(host.chat(question));
    expect(tools(first)).toEqual([
      "list_accounts:failed",
      "list_accounts:completed",
    ]);
    expect(host.scope).not.toContain("payments:write");
    expect(first.at(-1)?.payload).toMatchObject({
      usage: { inputTokens: 245, outputTokens: 12 },
    });
    const lookup = await collect(host.chat("Check the balances."));
    expect(tools(lookup)).toEqual(["list_accounts:completed"]);
    expect(requests).toHaveLength(1);
    const followUp =
      "Use those balances to tell me what kind of car I could afford.";
    const second = await collect(host.chat(followUp));
    expect(tools(second)).toEqual(["list_accounts:completed"]);
    expect(JSON.stringify(second)).toContain("For a used car");
    const third = await collect(host.chat("What if I send $40 to Bob?"));
    expect(tools(third)).not.toContain("send_payment:completed");
    expect(JSON.stringify(third)).toContain("Demo limit reached");
    expect(requests).toHaveLength(2);
    const [before, after] = await Promise.all(requests.map((r) => r.json()));
    expect(before.messages[0].content).toContain("Total cash $12340.12");
    expect(after.messages[0].content).toContain("Checking $2340.12");
    expect(after.messages[0].content).toContain("Savings $10000.00");
    expect(after.messages[0].content).toContain("Total cash $12340.12");
    expect(after.messages.slice(1)).toEqual([
      { role: "user", content: question },
      { role: "assistant", content: "For a used car, leave room for tax." },
      { role: "user", content: followUp },
    ]);
    expect(JSON.stringify(after.messages)).not.toMatch(
      /alice|@example|bearer|send \$40|check the balances/i,
    );
  } finally {
    bank.stop();
  }
});

/** Each completed or failed tool call, as `name:status`. */
function tools(events: AgentEvent[]): string[] {
  return events.flatMap((e) =>
    e.payload.type === "toolCall" &&
    (e.payload.status === "completed" || e.payload.status === "failed")
      ? [`${e.payload.toolName}:${e.payload.status}`]
      : [],
  );
}

/** Reads a turn's events to the end. */
async function collect(stream: AsyncIterable<AgentEvent>) {
  const events: AgentEvent[] = [];
  for await (const event of stream) events.push(event);
  return events;
}

test("one origin serves the card, both metadata documents, and the pages", async () => {
  const bank = await start(join(dir, "routes.sqlite"));
  try {
    const card = await (await fetch(`${bank.origin}/portal.v1/`)).json();
    const prm = await (
      await fetch(card.endpoint.auth.methods[0].resourceMetadata)
    ).json();
    expect(prm.resource).toBe(`${bank.origin}/portal.v1`);
    expect(prm.authorization_servers).toEqual([`${bank.origin}/api/auth`]);
    const asRes = await fetch(
      `${bank.origin}/.well-known/oauth-authorization-server/api/auth`,
    );
    expect(asRes.headers.get("access-control-allow-origin")).toBe("*");
    const as = await asRes.json();
    expect(as.issuer).toBe(`${bank.origin}/api/auth`);
    expect(as.client_id_metadata_document_supported).toBe(true);
    const landing = await (await fetch(bank.origin)).text();
    expect(landing).toContain("Who am I?");
    expect(landing).not.toMatch(/balance|send \$|dashboard|wires|afford/i);
    expect(landing).toContain(
      `href="https://app.agency/?remoteUrl=${encodeURIComponent(bank.origin)}">Try it on Agency`,
    );
    expect(card.endpoint.auth.methods[0].resourceMetadata).toBe(
      `${bank.origin}/.well-known/oauth-protected-resource/portal.v1`,
    );
    // One agent, at one base URL: no second mount under a path.
    expect((await fetch(`${bank.origin}/agent/portal.v1/`)).status).toBe(404);
    for (const page of ["/sign-in", "/sign-up"]) {
      expect((await fetch(bank.origin + page)).status).toBe(200);
    }
  } finally {
    bank.stop();
  }
});

test("a new customer signs up during sign-in and gets play money", async () => {
  const bank = await start(join(dir, "signup.sqlite"));
  try {
    const host = new Host({
      agentUrl: bank.origin,
      clientName: "hosted test",
      redirectUri: "http://127.0.0.1:9/callback",
      userAgent: headlessUser("carol@example.com", "carol-password", {
        signUpAs: "Carol",
      }),
      confirm: async () => true,
    });
    await host.connect();
    expect(await host.welcome()).toContain("Who am I?");
    const events = await collect(host.chat("what's my balance?"));
    expect(tools(events)).toEqual([
      "list_accounts:failed",
      "list_accounts:completed",
    ]);
    expect(host.registration).toBe("dynamic");
    const text = JSON.stringify(events);
    expect(text).toContain("Carol");
    expect(text).toContain("Checking: $1000.00");
  } finally {
    bank.stop();
  }
});

test("registered hosts and issued tokens survive a restart", async () => {
  const database = join(dir, "restart.sqlite");
  const first = await start(database);
  const resource = `${first.origin}/portal.v1`;
  const context = await prepareAuthorization(
    resource,
    `${first.origin}/.well-known/oauth-protected-resource/portal.v1`,
    { redirectUri: "http://127.0.0.1:9/callback", clientName: "restart test" },
  );
  const tokens = await authorize(
    context,
    "openid accounts:read",
    headlessUser("alice@example.com", "alice-password"),
  );
  first.stop();

  const second = await start(database, first.port);
  try {
    const created = await fetch(`${resource}/sessions`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${tokens.accessToken}`,
        "content-type": "application/json",
      },
      body: "{}",
    });
    expect(created.status).toBe(201);
  } finally {
    second.stop();
  }
});

test("a pre-registered client ID wins over registering", async () => {
  const bank = await start(join(dir, "order.sqlite"));
  try {
    const context = await prepareAuthorization(
      `${bank.origin}/portal.v1`,
      `${bank.origin}/.well-known/oauth-protected-resource/portal.v1`,
      {
        redirectUri: "http://127.0.0.1:9/callback",
        clientName: "order test",
        clientIdMetadataDocument: "https://host.example/client.json",
        preRegistered: new Map([[`${bank.origin}/api/auth`, "issued-id"]]),
      },
    );
    expect(context.registration).toBe("pre-registered");
    expect(context.clientId).toBe("issued-id");
  } finally {
    bank.stop();
  }
});
