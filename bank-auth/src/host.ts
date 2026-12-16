// A host: the client side of user sign-in (Portal.md, "Authentication").
//
// - Reads the card's `endpoint.auth` to learn how to sign in.
// - Signs the user in at the agent's own authorization server (oauth-client.ts)
//   and keeps the token per agent. The agent never sees a password, and the
//   host never shows a login form of its own or one drawn by the agent.
// - Attaches the token to every Portal request, refreshes it before it
//   expires, and retries once on `error="invalid_token"`.
// - Answers an `authorization` request by signing in with the scope it names,
//   then sending `respond` (which carries the new token), whether the turn
//   came from a prompt or from a scene's `custom` input.

import {
  AgentClient,
  type AgentEvent,
  type AgentSession,
  contentText,
  type JsonValue,
  OPENING_TURN_ID,
  parseAuthorizationRequest,
  parseBearerChallenge,
  protocolRoot,
  type RequestEvent,
} from "@portal-protocol/core/v1";
import { z } from "zod";
import {
  type AgentAuthorization,
  AuthorizationDenied,
  authorize,
  prepareAuthorization,
  type Registration,
  refresh,
  type TokenSet,
  type UserAgent,
} from "./oauth-client.ts";

const REFRESH_EARLY_MS = 30_000;
const PaymentQuestion = z.object({
  question: z.string().min(1).max(200),
  options: z.tuple([z.literal("yes"), z.literal("no")]),
});

export interface HostOptions {
  agentUrl: string;
  clientName: string;
  redirectUri: string;
  userAgent: UserAgent;
  /** Asks the user whether to sign in. The reason comes from the agent and
   * is shown as the agent's words, never as the host's. */
  confirm: (reason: string, scope: string) => Promise<boolean>;
  /** Ask separately before sending play money. Without a prompt, decline. */
  confirmPayment?: (question: string) => Promise<boolean>;
  /** Refresh this long before expiry. Default 30 s. */
  refreshEarlyMs?: number;
  /** This host's client ID metadata document (an HTTPS URL), if it has one. */
  clientIdMetadataDocument?: string;
  /** Client IDs this host was issued, by authorization server issuer. */
  preRegistered?: ReadonlyMap<string, string>;
}

export class Host {
  readonly #opts: HostOptions;
  readonly client: AgentClient;
  #resourceMetadata?: string;
  #required = false;
  #context?: AgentAuthorization;
  #tokens?: TokenSet;
  #session?: AgentSession;
  #refreshing?: Promise<void>;
  /** How many times the token was refreshed (for the tests). */
  refreshCount = 0;

  constructor(opts: HostOptions) {
    this.#opts = opts;
    this.client = new AgentClient({
      baseUrl: opts.agentUrl,
      fetch: Object.assign(this.#fetch, { preconnect: fetch.preconnect }),
    });
  }

  /** Whether the agent's card offers sign-in. Known after `connect()`. */
  get canSignIn(): boolean {
    return this.#resourceMetadata !== undefined;
  }

  /** How this host got its client ID, once it has signed in. */
  get registration(): Registration | undefined {
    return this.#context?.registration;
  }

  get signedIn(): boolean {
    return this.#tokens !== undefined;
  }

  get scope(): string {
    return this.#tokens?.scope ?? "";
  }

  /** The agent's protocol root: the only resource this host signs in to. */
  get #resource(): string {
    return protocolRoot(this.#opts.agentUrl);
  }

  /** Reads the card with the SDK's parser, which refuses a malformed
   * `endpoint.auth`, and takes its `oauth` sign-in method. Signs in first
   * when the agent requires it. */
  async connect(): Promise<void> {
    const { auth } = (await this.client.card()).endpoint;
    const oauth = auth?.methods.find((method) => method.type === "oauth");
    this.#resourceMetadata = oauth?.resourceMetadata;
    this.#required = auth?.required ?? false;
    if (this.#required) await this.signIn("");
  }

  /** Signs in (or widens the grant) at the agent's authorization server. */
  async signIn(scope: string): Promise<void> {
    if (this.#resourceMetadata === undefined) {
      throw new Error("this agent does not accept sign-in");
    }
    this.#context ??= await prepareAuthorization(
      this.#resource,
      this.#resourceMetadata,
      this.#opts,
    );
    const supported = this.#context.resource.scopes_supported ?? [];
    const requested = new Set([
      "openid",
      "email",
      "offline_access",
      ...(scope ? scope.split(" ") : supported),
    ]);
    this.#tokens = await authorize(
      this.#context,
      [...requested].join(" "),
      this.#opts.userAgent,
    );
  }

  /** Forgets the token. A real host would also revoke it (RFC 7009). */
  signOut(): void {
    this.#tokens = undefined;
  }

  /** This host's session with the agent, created on first use. */
  async session(): Promise<AgentSession> {
    this.#session ??= await this.client.createSession({ platform: "cli" });
    return this.#session;
  }

  /** Reads the bank's opening message before the first terminal prompt. */
  async welcome(): Promise<string> {
    const session = await this.session();
    if (session.state.lastSequence === 0) return "";
    const done = Promise.withResolvers<void>();
    const finished = ({ payload }: AgentEvent) =>
      payload.type === "turnEnd" && payload.turnId === OPENING_TURN_ID;
    const stop = session.onEvent((event) => {
      if (finished(event)) done.resolve();
    });
    const timeout = setTimeout(() => done.resolve(), 5000);
    try {
      if (!session.log.some(finished)) {
        void session.connect();
        await done.promise;
      }
      return session.log
        .flatMap(({ payload }) =>
          payload.type === "messageEnd" && payload.turnId === OPENING_TURN_ID
            ? [contentText(payload.content)]
            : [],
        )
        .join("\n");
    } finally {
      clearTimeout(timeout);
      stop();
    }
  }

  /** Sends a prompt and handles sign-in and payment confirmations. */
  async *chat(text: string): AsyncGenerator<AgentEvent> {
    const session = await this.session();
    for await (const event of session.prompt(text)) {
      yield event;
      if (isAuthorizationRequest(event)) {
        await this.#answerAuthorization(session, event);
      } else if (event.payload.type === "request") {
        const { kind, payload } = event.payload;
        const question = PaymentQuestion.safeParse(payload);
        const yes =
          kind === "question" &&
          question.success &&
          (await this.#opts.confirmPayment?.(question.data.question));
        await session.respond(
          { ...event, payload: event.payload },
          { decision: yes ? "yes" : "decline" },
        );
      }
    }
  }

  /**
   * Sends a scene's `custom` input and returns its turn's events, answering
   * sign-in as for a prompt: a scene never signs the user in itself
   * (Portal.md, "Sign-in during a turn").
   */
  async sceneInput(
    sceneId: string,
    name: string,
    data: JsonValue,
  ): Promise<AgentEvent[]> {
    const session = await this.session();
    await session.connect();
    const turnId = session.newTurnId();
    const events: AgentEvent[] = [];
    const answers: Promise<void>[] = [];
    const ended = Promise.withResolvers<void>();
    const stop = session.onEvent((event) => {
      const payload = event.payload;
      if (!("turnId" in payload) || payload.turnId !== turnId) return;
      events.push(event);
      if (isAuthorizationRequest(event)) {
        answers.push(this.#answerAuthorization(session, event));
      }
      if (payload.type === "turnEnd") ended.resolve();
    });
    try {
      await session.custom(sceneId, name, data, { turnId });
      await ended.promise;
      await Promise.all(answers);
    } finally {
      stop();
    }
    return events;
  }

  /** Asks the user, signs in for the requested scope, and answers the request. */
  async #answerAuthorization(
    session: AgentSession,
    event: AgentEvent & { payload: RequestEvent },
  ): Promise<void> {
    const request = parseAuthorizationRequest(event.payload.payload);
    if (request === undefined) {
      // Not a scope string, or not a request at all: nothing to sign in for.
      await session.respond(event, { decision: "decline" });
      return;
    }
    const ok = await this.#opts.confirm(request.reason ?? "", request.scope);
    if (!ok) {
      await session.respond(event, { decision: "decline" });
      return;
    }
    try {
      await this.signIn(request.scope);
    } catch (error) {
      if (!(error instanceof AuthorizationDenied)) throw error;
      await session.respond(event, { decision: "decline" });
      return;
    }
    // This command is the first to carry the new token.
    await session.respond(event, { decision: "authorized" });
  }

  /** Every Portal request goes through here to get the current token. */
  #fetch = async (
    input: string | URL | Request,
    init?: RequestInit,
  ): Promise<Response> => {
    await this.#refreshIfDue();
    const response = await fetch(input, this.#withToken(init));
    const challenge = parseBearerChallenge(
      response.headers.get("www-authenticate") ?? "",
    );
    if (
      response.status !== 401 ||
      challenge?.error !== "invalid_token" ||
      this.#tokens?.refreshToken === undefined
    ) {
      return response;
    }
    await this.#refresh();
    return fetch(input, this.#withToken(init));
  };

  /** Adds the current access token to a request. */
  #withToken(init: RequestInit | undefined): RequestInit {
    const headers = new Headers(init?.headers);
    if (this.#tokens !== undefined) {
      headers.set("authorization", `Bearer ${this.#tokens.accessToken}`);
    }
    return { ...init, headers };
  }

  /** Refreshes the token when it expires within `refreshEarlyMs`. */
  async #refreshIfDue(): Promise<void> {
    const expiresAt = this.#tokens?.expiresAt;
    const early = this.#opts.refreshEarlyMs ?? REFRESH_EARLY_MS;
    if (expiresAt !== undefined && expiresAt - Date.now() < early) {
      await this.#refresh();
    }
  }

  /** One refresh at a time: the stream and a command can both find the
   * token stale, and a rotated refresh token works only once. */
  #refresh(): Promise<void> {
    this.#refreshing ??= this.#refreshOnce().finally(() => {
      this.#refreshing = undefined;
    });
    return this.#refreshing;
  }

  /** Refreshes the token, sharing one refresh among concurrent callers. */
  async #refreshOnce(): Promise<void> {
    const context = this.#context;
    const tokens = this.#tokens;
    if (context === undefined || tokens === undefined) return;
    const fresh = await refresh(context, tokens);
    fresh.refreshToken ??= tokens.refreshToken;
    this.#tokens = fresh;
    this.refreshCount += 1;
  }
}

/** Whether an event is a pending `authorization` request. */
function isAuthorizationRequest(
  event: AgentEvent,
): event is AgentEvent & { payload: RequestEvent } {
  return (
    event.payload.type === "request" && event.payload.kind === "authorization"
  );
}
