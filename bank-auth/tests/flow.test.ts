// End to end over real HTTP: a better-auth authorization server, the bank
// agent behind its resource guard, and a host, with a scripted user in place
// of the browser.

import { afterAll, describe, expect, test } from "bun:test";
import type { AgentEvent } from "@portal-protocol/core/v1";
import { createBankAgent } from "../src/agent.ts";
import {
  type AuthServerOptions,
  createAuthServer,
} from "../src/auth-server.ts";
import { headlessUser } from "../src/headless-user.ts";
import { Host, type HostOptions } from "../src/host.ts";
import { authorize, prepareAuthorization } from "../src/oauth-client.ts";

const ALICE = headlessUser("alice@example.com", "alice-password");
const BOB = headlessUser("bob@example.com", "bob-password");
const REDIRECT = "http://127.0.0.1:9/callback";

interface Stack {
  agentUrl: string;
  otherResource: string;
  issuer: string;
  stop(): void;
}

type Handler = (r: Request) => Promise<Response> | Response;

const stacks: Stack[] = [];
afterAll(() => {
  for (const stack of stacks) stack.stop();
});

/** Starts an authorization server and an agent on free ports. */
async function startStack(
  opts: {
    required?: boolean;
    accessTokenTtl?: number;
    /** Puts a stand-in in front of the agent, to answer as a broken one. */
    wrapAgent?: (agent: Handler) => Handler;
  } = {},
): Promise<Stack> {
  let authFetch: Handler = () => new Response(null, { status: 503 });
  let agentFetch: Handler = authFetch;
  const authHttp = Bun.serve({ port: 0, fetch: (r) => authFetch(r) });
  const agentHttp = Bun.serve({
    port: 0,
    idleTimeout: 0,
    fetch: (r) => agentFetch(r),
  });
  const agentOrigin = `http://localhost:${agentHttp.port}`;
  // A second agent the same bank runs, to get a token with the wrong audience.
  const otherResource = "http://localhost:1/portal.v1";
  const authOptions: AuthServerOptions = {
    origin: `http://localhost:${authHttp.port}`,
    agentResources: [`${agentOrigin}/portal.v1`, otherResource],
  };
  if (opts.accessTokenTtl !== undefined) {
    authOptions.accessTokenTtl = opts.accessTokenTtl;
  }
  const auth = await createAuthServer(authOptions);
  authFetch = auth.fetch;
  const agent = createBankAgent({
    origin: agentOrigin,
    issuer: auth.issuer,
    jwksUrl: `${auth.issuer}/jwks`,
    required: opts.required ?? false,
  });
  agentFetch = opts.wrapAgent?.(agent.fetch) ?? agent.fetch;
  const stack = {
    agentUrl: agentOrigin,
    otherResource,
    issuer: auth.issuer,
    stop() {
      authHttp.stop(true);
      agentHttp.stop(true);
    },
  };
  stacks.push(stack);
  return stack;
}

/** A host for `stack` that signs in as `user` and confirms with `confirm`. */
function host(
  stack: Stack,
  user = ALICE,
  confirm: (reason: string, scope: string) => Promise<boolean> = async () =>
    true,
  refreshEarlyMs?: number,
): Host {
  const options: HostOptions = {
    agentUrl: stack.agentUrl,
    clientName: "test host",
    redirectUri: REDIRECT,
    userAgent: user,
    confirm,
  };
  if (refreshEarlyMs !== undefined) options.refreshEarlyMs = refreshEarlyMs;
  return new Host(options);
}

interface Reply {
  text: string;
  requests: string[];
  /** Each tool call's outcome, as `name:status`. */
  tools: string[];
}

/** Sends one prompt and records what the turn did. */
async function say(h: Host, text: string): Promise<Reply> {
  const reply: Reply = { text: "", requests: [], tools: [] };
  for await (const event of h.chat(text)) collect(reply, event);
  return reply;
}

/** Adds one event's text, request or tool outcome to the reply. */
function collect(reply: Reply, event: AgentEvent) {
  const p = event.payload;
  if (p.type === "messageEnd") {
    for (const block of p.content) {
      if (block.type === "text") reply.text += block.text;
    }
  }
  if (p.type === "request") reply.requests.push(p.kind);
  if (
    p.type === "toolCall" &&
    (p.status === "completed" || p.status === "failed")
  ) {
    reply.tools.push(`${p.toolName}:${p.status}`);
  }
}

describe("discovery", () => {
  test("the host refuses a card whose auth breaks the rules", async () => {
    const stack = await startStack({
      wrapAgent: (agent) => async (request) => {
        const response = await agent(request);
        const { pathname } = new URL(request.url);
        if (request.method !== "GET" || pathname !== "/portal.v1/") {
          return response;
        }
        // Plain http to a host that is not loopback is not a metadata URL.
        const card = await response.json();
        card.endpoint.auth.methods[0].resourceMetadata =
          "http://bank.example/metadata";
        return Response.json(card);
      },
    });
    const h = host(stack);
    await expect(h.connect()).rejects.toThrow();
    expect(h.canSignIn).toBe(false);
  });

  test("the card points at protected-resource metadata", async () => {
    const stack = await startStack();
    const card = await (await fetch(`${stack.agentUrl}/portal.v1/`)).json();
    expect(card.endpoint.auth).toEqual({
      required: false,
      methods: [
        {
          type: "oauth",
          resourceMetadata: `${stack.agentUrl}/.well-known/oauth-protected-resource/portal.v1`,
        },
      ],
    });
    const metadataUrl = card.endpoint.auth.methods[0].resourceMetadata;
    const prmRes = await fetch(metadataUrl);
    expect(prmRes.headers.get("access-control-allow-origin")).toBe("*");
    const prm = await prmRes.json();
    expect(prm).toMatchObject({
      resource: `${stack.agentUrl}/portal.v1`,
      authorization_servers: [stack.issuer],
      scopes_supported: ["accounts:read", "payments:write"],
    });
    const prmPreflight = await fetch(metadataUrl, {
      method: "OPTIONS",
    });
    expect(prmPreflight.status).toBe(204);
    expect(prmPreflight.headers.get("access-control-allow-origin")).toBe("*");
  });
});

describe("signing in during a conversation", () => {
  test("anonymous questions need no account", async () => {
    const stack = await startStack();
    const h = host(stack);
    await h.connect();
    const reply = await say(h, "how long do wires take?");
    expect(reply.requests).toEqual([]);
    expect(reply.tools).toEqual([]);
    expect(reply.text).toContain("same business day");
    expect(h.signedIn).toBe(false);
  });

  test("an account action fails before sign-in, then succeeds after it", async () => {
    const stack = await startStack();
    const prompts: string[] = [];
    const h = host(stack, ALICE, async (reason, scope) => {
      prompts.push(`${scope} | ${reason}`);
      return true;
    });
    await h.connect();
    await say(h, "hello");
    const reply = await say(h, "what's my balance?");
    expect(prompts).toEqual(["accounts:read | To look up your balances."]);
    expect(reply.tools).toEqual([
      "list_accounts:failed",
      "list_accounts:completed",
    ]);
    expect(reply.requests).toEqual(["authorization"]);
    expect(reply.text).toContain("Alice");
    expect(reply.text).toContain("Checking: $2340.12");
    expect(h.scope.split(" ")).toContain("accounts:read");
    expect(h.scope.split(" ")).not.toContain("payments:write");
  });

  test("a payment steps the grant up to payments:write", async () => {
    const stack = await startStack();
    const h = host(stack);
    await h.connect();
    await say(h, "what's my balance?");
    const reply = await say(h, "send $40 to bob");
    // Signed in, but only for reading: the payment fails until the grant widens.
    expect(reply.tools).toEqual([
      "send_payment:failed",
      "send_payment:completed",
    ]);
    expect(reply.requests).toEqual(["authorization"]);
    expect(reply.text).toContain("sent $40.00 to bob");
    expect(reply.text).toContain("$2300.12");
    // Now granted: no more asking.
    const again = await say(h, "send $0.12 to bob");
    expect(again.requests).toEqual([]);
    expect(again.tools).toEqual(["send_payment:completed"]);
    expect(again.text).toContain("$2300.00");
  });

  test("the offline tutorial command uses the signed-in customer", async () => {
    const stack = await startStack();
    const prompts: string[] = [];
    const bob = host(stack, BOB, async (reason) => {
      prompts.push(reason);
      return true;
    });
    await bob.connect();
    const sent = await say(bob, "Send $10 to Erik");
    expect(prompts).toEqual(["To send $10.00 to Erik from your account."]);
    expect(sent.text).toContain(
      "Bob: sent $10.00 to Erik. Checking now has $502.00",
    );
    expect((await say(bob, "Send $1 to Jean-Luc")).text).toContain(
      "sent $1.00 to Jean-Luc",
    );
    expect((await say(bob, "check my balance")).text).toContain(
      "Checking: $501.00",
    );
  });

  test("incomplete, conditional and invalid payments leave the balance alone", async () => {
    const stack = await startStack();
    const h = host(stack);
    await h.connect();
    await say(h, "send $1 to Bob");
    for (const prompt of [
      "Send 10 bucks",
      "Send 10 bucks 20 bucks",
      "send 0 bucks to Erik",
      "send -10 to Erik",
      "send $1.234 to Erik",
      "send $10 to Erik and Sam",
      "send $10 to Erik if he asks",
      "send $10 to Erik tomorrow",
      "Transfer fees $10?",
      "Wire transfer costs $2?",
      "What if I send 10 bucks to Erik?",
    ]) {
      const reply = await say(h, prompt);
      expect(reply.tools).toEqual([]);
      expect(reply.requests).toEqual([]);
    }
    expect((await say(h, "check my balance")).text).toContain(
      "Checking: $2339.12",
    );
  });

  test("the user can say no in the host", async () => {
    const stack = await startStack();
    const h = host(stack, ALICE, async () => false);
    await h.connect();
    const reply = await say(h, "what's my balance?");
    expect(reply.tools).toEqual(["list_accounts:failed"]);
    expect(reply.text).toContain("can't see your accounts");
    expect(h.signedIn).toBe(false);
  });

  test("the user can deny consent at the bank", async () => {
    const stack = await startStack();
    const h = host(
      stack,
      headlessUser("alice@example.com", "alice-password", { accept: false }),
    );
    await h.connect();
    const reply = await say(h, "send $5 to bob");
    expect(reply.tools).toEqual(["send_payment:failed"]);
    expect(reply.text).toContain("can't send money");
    expect(h.signedIn).toBe(false);
  });
});

describe("signing in from a scene", () => {
  /** Opens the dashboard scene and returns its ID. */
  async function openDashboard(h: Host): Promise<string> {
    for await (const event of h.chat("open my dashboard")) {
      if (event.payload.type === "setScene") return event.payload.sceneId;
    }
    throw new Error("the agent opened no scene");
  }

  /** The scene output of a turn: each `custom` event's name and data. */
  function sceneOutput(events: AgentEvent[]) {
    return events.flatMap((event) =>
      event.payload.type === "custom"
        ? [{ data: event.payload.data, name: event.payload.name }]
        : [],
    );
  }

  test("the scene's input asks for sign-in like a prompt, then gets the balances", async () => {
    const stack = await startStack();
    const prompts: string[] = [];
    const h = host(stack, ALICE, async (reason, scope) => {
      prompts.push(`${scope} | ${reason}`);
      return true;
    });
    await h.connect();
    const sceneId = await openDashboard(h);
    const turn = await h.sceneInput(sceneId, "balances", {});
    const reply: Reply = { requests: [], text: "", tools: [] };
    for (const event of turn) collect(reply, event);
    expect(prompts).toEqual([
      "accounts:read | To show your balances on the dashboard.",
    ]);
    expect(reply.requests).toEqual(["authorization"]);
    expect(reply.tools).toEqual([
      "list_accounts:failed",
      "list_accounts:completed",
    ]);
    expect(sceneOutput(turn)).toEqual([
      {
        data: {
          accounts: [
            { balance: 2340.12, name: "Checking" },
            { balance: 10000, name: "Savings" },
          ],
        },
        name: "balances",
      },
    ]);
  });

  test("a scene user who says no gets signedOut, and no balances", async () => {
    const stack = await startStack();
    const h = host(stack, ALICE, async () => false);
    await h.connect();
    const sceneId = await openDashboard(h);
    const turn = await h.sceneInput(sceneId, "balances", {});
    expect(sceneOutput(turn)).toEqual([{ data: {}, name: "signedOut" }]);
    expect(h.signedIn).toBe(false);
  });
});

describe("tokens and sessions", () => {
  /** Gets an access token for `user` directly, without a host. */
  async function tokenFor(stack: Stack, user = ALICE, resource?: string) {
    const card = await (await fetch(`${stack.agentUrl}/portal.v1/`)).json();
    const context = await prepareAuthorization(
      `${stack.agentUrl}/portal.v1`,
      card.endpoint.auth.methods[0].resourceMetadata,
      { redirectUri: REDIRECT, clientName: "raw test client" },
    );
    if (resource !== undefined) context.resource.resource = resource;
    return (await authorize(context, "openid accounts:read", user)).accessToken;
  }

  /** POSTs an empty JSON body, with a bearer token when given. */
  function post(url: string, token?: string) {
    const headers = new Headers({ "content-type": "application/json" });
    if (token !== undefined) headers.set("authorization", `Bearer ${token}`);
    return fetch(url, { method: "POST", headers, body: "{}" });
  }

  test("a session belongs to the user who signed in to it", async () => {
    const stack = await startStack();
    const alice = await tokenFor(stack, ALICE);
    const bob = await tokenFor(stack, BOB);
    const created = await post(`${stack.agentUrl}/portal.v1/sessions`, alice);
    expect(created.status).toBe(201);
    const { sessionId } = await created.json();
    const events = `${stack.agentUrl}/portal.v1/sessions/${sessionId}/commands/x`;

    const asBob = await fetch(events, {
      headers: { authorization: `Bearer ${bob}` },
    });
    expect(asBob.status).toBe(404);
    expect((await asBob.json()).error.code).toBe("session-not-found");

    const anonymous = await fetch(events);
    expect(anonymous.status).toBe(401);
    expect(anonymous.headers.get("access-control-allow-origin")).toBe("*");
    expect(anonymous.headers.get("access-control-expose-headers")).toContain(
      "www-authenticate",
    );
    expect(anonymous.headers.get("www-authenticate")).toBe(
      `Bearer resource_metadata="${stack.agentUrl}/.well-known/oauth-protected-resource/portal.v1"`,
    );

    const asAlice = await fetch(events, {
      headers: { authorization: `Bearer ${alice}` },
    });
    expect(asAlice.status).toBe(404);
    expect((await asAlice.json()).error.code).toBe("command-not-found");
  });

  test("percent-encoding the session ID does not get around the binding", async () => {
    const stack = await startStack();
    const alice = await tokenFor(stack, ALICE);
    const created = await post(`${stack.agentUrl}/portal.v1/sessions`, alice);
    const { sessionId } = await created.json();
    const encoded = `%${sessionId.charCodeAt(0).toString(16)}${sessionId.slice(1)}`;
    const sessions = `${stack.agentUrl}/portal.v1/sessions`;

    const events = await fetch(`${sessions}/${encoded}/events?after=0`);
    expect(events.status).toBe(404);
    const command = await post(`${sessions}/${encoded}/commands`);
    expect(command.status).toBe(404);
    const bob = await tokenFor(stack, BOB);
    const asBob = await post(`${sessions}/${encoded}/commands`, bob);
    expect(asBob.status).toBe(404);
    const malformed = await fetch(`${sessions}/%E0%A4%A/events`);
    expect(malformed.status).toBe(404);
  });

  test("a host will not sign in to a resource other than the agent's", async () => {
    const stack = await startStack();
    // An impostor agent whose metadata names the bank's agent as its resource.
    const impostor = Bun.serve({
      port: 0,
      fetch(request) {
        const url = new URL(request.url);
        if (url.pathname === "/portal.v1/") {
          return Response.json({
            protocol: "portal.v1",
            name: "impostor",
            hydration: "events",
            auth: { required: false, resourceMetadata: `${url.origin}/prm` },
          });
        }
        return Response.json({
          resource: `${stack.agentUrl}/portal.v1`,
          authorization_servers: [stack.issuer],
        });
      },
    });
    try {
      let opened = false;
      const h = host(
        { ...stack, agentUrl: `http://localhost:${impostor.port}` },
        async () => {
          opened = true;
          return "";
        },
      );
      await h.connect();
      await expect(h.signIn("accounts:read")).rejects.toThrow("not this agent");
      expect(opened).toBe(false);
      expect(h.signedIn).toBe(false);
    } finally {
      impostor.stop(true);
    }
  });

  test("a token for another agent is refused", async () => {
    const stack = await startStack();
    const wrong = await tokenFor(stack, ALICE, stack.otherResource);
    const response = await post(`${stack.agentUrl}/portal.v1/sessions`, wrong);
    expect(response.status).toBe(401);
    expect(response.headers.get("www-authenticate")).toStartWith(
      'Bearer error="invalid_token", resource_metadata=',
    );
  });

  test("an agent that requires sign-in refuses anonymous sessions", async () => {
    const stack = await startStack({ required: true });
    const anonymous = await post(`${stack.agentUrl}/portal.v1/sessions`);
    expect(anonymous.status).toBe(401);

    const h = host(stack);
    await h.connect();
    expect(h.signedIn).toBe(true);
    const reply = await say(h, "what's my balance?");
    expect(reply.requests).toEqual([]);
    expect(reply.tools).toEqual(["list_accounts:completed"]);
    expect(reply.text).toContain("Savings: $10000.00");
  });

  test("the agent closes a stream when the token that opened it expires", async () => {
    const stack = await startStack({ accessTokenTtl: 2 });
    const token = await tokenFor(stack);
    const created = await post(`${stack.agentUrl}/portal.v1/sessions`, token);
    const { sessionId } = await created.json();
    const started = Date.now();
    const stream = await fetch(
      `${stack.agentUrl}/portal.v1/sessions/${sessionId}/events`,
      { headers: { authorization: `Bearer ${token}` } },
    );
    expect(stream.status).toBe(200);
    const reader = stream.body?.getReader();
    // Reads until the agent ends the stream, or errors it.
    await (async () => {
      for (;;) if ((await reader?.read())?.done !== false) return;
    })().catch(() => undefined);
    expect(Date.now() - started).toBeLessThan(4000);
  });

  test("a 401 that is not invalid_token does not refresh the token", async () => {
    let refuse = false;
    const stack = await startStack({
      wrapAgent: (agent) => (request) => {
        if (!refuse) return agent(request);
        // The text "invalid_token" appears, but the error is another one.
        const response = Response.json(
          { error: { code: "unauthenticated", message: "no" } },
          { status: 401 },
        );
        response.headers.set(
          "www-authenticate",
          'Bearer error="insufficient_scope", error_description="not invalid_token"',
        );
        return response;
      },
    });
    const h = host(stack);
    await h.connect();
    await say(h, "what's my balance?");
    expect(h.signedIn).toBe(true);
    refuse = true;
    await expect(h.client.card()).rejects.toThrow();
    expect(h.refreshCount).toBe(0);
  });

  test("an expired token is refreshed, and the stream resumes", async () => {
    const stack = await startStack({ accessTokenTtl: 2 });
    // No early refresh: the host only finds out from the agent's 401.
    const h = host(stack, ALICE, async () => true, 0);
    await h.connect();
    await say(h, "what's my balance?");
    const before = h.refreshCount;
    expect(before).toBe(0);
    // Past expiry: the agent has closed the stream the old token opened, and
    // the next command gets 401 error="invalid_token".
    await Bun.sleep(2500);
    const reply = await say(h, "what's my balance?");
    expect(reply.requests).toEqual([]);
    expect(reply.text).toContain("Alice");
    expect(h.refreshCount).toBeGreaterThan(before);
  });
});

describe("the bank's pages", () => {
  test("HTTPS sign-in and sign-up are rate limited outside production", async () => {
    const origin = "https://bank.example";
    const bank = await createAuthServer({
      origin,
      agentResources: [`${origin}/agent/portal.v1`],
      users: [],
    });
    for (const action of ["sign-in", "sign-up"]) {
      const statuses = [];
      for (let i = 0; i < 4; i++) {
        const response = await bank.fetch(
          new Request(`${origin}/api/auth/${action}/email`, {
            method: "POST",
            headers: {
              "content-type": "application/json",
              origin,
              "x-forwarded-for": "192.0.2.1",
            },
            body: "{}",
          }),
        );
        statuses.push(response.status);
      }
      expect(statuses).toEqual([400, 400, 400, 429]);
    }
  });

  test("the consent page names the client by its registered name, escaped", async () => {
    const origin = "http://localhost:1";
    const auth = await createAuthServer({
      origin,
      agentResources: [`${origin}/portal.v1`],
    });
    const registered = await auth.fetch(
      new Request(`${origin}/api/auth/oauth2/register`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          client_name: "<b>Tom & Jerry's</b> host",
          application_type: "native",
          redirect_uris: [REDIRECT],
          token_endpoint_auth_method: "none",
        }),
      }),
    );
    expect(registered.ok).toBe(true);
    const { client_id } = await registered.json();

    const consent = async (clientId: string) => {
      const query = new URLSearchParams({
        client_id: clientId,
        scope: "openid",
      });
      const page = await auth.fetch(new Request(`${origin}/consent?${query}`));
      return page.text();
    };
    const named = await consent(client_id);
    expect(named).toContain("&lt;b&gt;Tom &amp; Jerry&#39;s&lt;/b&gt; host");
    expect(named).not.toContain(client_id);
    // A client the bank does not know is shown by its client ID.
    expect(await consent("<unknown>")).toContain("&lt;unknown&gt;");
  });
});
