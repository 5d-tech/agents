// The agent's side of user sign-in (Portal.md, "Authentication"), as a
// layer in front of an SDK AgentServer. It is what the SDK would absorb:
//
//   - publishes RFC 9728 protected-resource metadata for `endpoint.auth`,
//     which the SDK server puts on the card from its `auth` option;
//   - verifies access tokens (better-auth's resource-server verifier): issuer,
//     signature, expiry, and audience = this agent's protocol root;
//   - answers missing and bad tokens with 401 challenges that point at the
//     metadata;
//   - binds each session to the first user who uses it, upgrades an anonymous
//     session once, and hides a session from every other user (404);
//   - closes an event stream when the token that opened it expires.
//
// The guard keeps the current principal per session, so the agent's turn code
// can ask "who is this, and what did they grant?" with `principal(sessionId)`.

import {
  type AgentServer,
  bearerChallenge,
  isValidSessionId,
  protocolRoot,
} from "@portal-protocol/core/v1";
import {
  requestToResourceInput,
  verifyAccessTokenRequest,
} from "better-auth/oauth2";
import { z } from "zod";

export interface Principal {
  /** The authorization server's subject for this user. */
  sub: string;
  email?: string;
  name?: string;
  scopes: ReadonlySet<string>;
  /** Epoch milliseconds. */
  expiresAt?: number;
}

export interface GuardOptions {
  /** The agent's origin, for example `http://localhost:4200`. */
  origin: string;
  /** The authorization server's issuer. */
  issuer: string;
  jwksUrl: string;
  scopesSupported: readonly string[];
}

const PROTOCOL = "/portal.v1";

// Permissive CORS for metadata and guard errors, matching @portal-protocol/core/v1
// and exposing WWW-Authenticate so browser clients can read 401 challenges.
const CORS_HEADERS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, POST, PUT, DELETE, OPTIONS",
  "access-control-allow-headers":
    "content-type, authorization, last-event-id, range",
  "access-control-expose-headers":
    "www-authenticate, content-range, content-length, accept-ranges, etag",
} as const;

const TokenClaims = z.object({
  sub: z.string(),
  email: z.string().optional(),
  name: z.string().optional(),
  scope: z.string().optional(),
  exp: z.number().optional(),
});

const CreatedSession = z.object({ sessionId: z.string() });

interface Binding {
  /** Absent while the session is anonymous. */
  owner?: string;
  principal?: Principal;
}

export class ResourceGuard {
  readonly resource: string;
  readonly resourceMetadataUrl: string;
  /** When true, every route but the card needs a token. */
  readonly required: boolean;
  readonly #metadataPath: string;
  readonly #opts: GuardOptions;
  readonly #server: AgentServer;
  readonly #sessions = new Map<string, Binding>();

  /** Guards `server`, whose card's `endpoint.auth` (from the SDK's `auth`
   * option) says whether a token is required, and whose `oauth` method says
   * where the metadata is. */
  constructor(server: AgentServer, opts: GuardOptions) {
    const auth = server.card().endpoint.auth;
    const oauth = auth?.methods.find((method) => method.type === "oauth");
    if (auth === undefined || oauth === undefined) {
      throw new Error(
        "the guarded server's card has no `oauth` sign-in method",
      );
    }
    this.#server = server;
    this.#opts = opts;
    this.resource = protocolRoot(opts.origin);
    this.resourceMetadataUrl = oauth.resourceMetadata;
    this.required = auth.required;
    this.#metadataPath = new URL(oauth.resourceMetadata).pathname;
  }

  /** The signed-in user of a session, or undefined while it is anonymous. */
  principal(sessionId: string): Principal | undefined {
    return this.#sessions.get(sessionId)?.principal;
  }

  /** Serves the metadata and card, checks the token, and passes the request to the agent. */
  fetch = async (request: Request): Promise<Response> => {
    const url = new URL(request.url);
    if (url.pathname === this.#metadataPath) {
      if (request.method === "OPTIONS") {
        return new Response(null, { status: 204, headers: CORS_HEADERS });
      }
      return Response.json(this.#metadata(), { headers: CORS_HEADERS });
    }
    // The card is public, and so is a preflight.
    if (
      request.method === "OPTIONS" ||
      (request.method === "GET" &&
        (url.pathname === PROTOCOL || url.pathname === `${PROTOCOL}/`))
    ) {
      return this.#server.fetch(request);
    }

    const auth = await this.#authenticate(request);
    if (auth instanceof Response) return auth;
    if (auth === undefined && this.required) {
      return this.#challenge("authentication required");
    }

    const match = url.pathname.match(/^\/portal\.v1\/sessions\/([^/]+)/);
    // Never decoded (Portal.md, "Sessions"), so the binding checked here
    // is the session the SDK router reaches.
    const sessionId = match?.[1];
    if (sessionId !== undefined && !isValidSessionId(sessionId)) {
      return protocolError(404, "session-not-found", "session not found");
    }
    if (sessionId === undefined) {
      const response = await this.#server.fetch(request);
      if (url.pathname === `${PROTOCOL}/sessions` && response.status === 201) {
        await this.#bindCreated(response, auth);
      }
      return response;
    }

    const refused = this.#checkBinding(sessionId, auth);
    if (refused !== undefined) return refused;
    const response = await this.#server.fetch(request);
    if (url.pathname.endsWith("/events") && auth?.expiresAt !== undefined) {
      return closeAt(response, auth.expiresAt);
    }
    return response;
  };

  /** The RFC 9728 protected-resource metadata document. */
  #metadata() {
    return {
      resource: this.resource,
      authorization_servers: [this.#opts.issuer],
      scopes_supported: [...this.#opts.scopesSupported],
      bearer_methods_supported: ["header"],
      resource_name: this.#server.card().agent.name,
    };
  }

  /** Undefined for an anonymous request, a Response for a refused one. */
  async #authenticate(
    request: Request,
  ): Promise<Principal | Response | undefined> {
    if (!request.headers.has("authorization")) return undefined;
    let claims: z.infer<typeof TokenClaims>;
    try {
      const payload = await verifyAccessTokenRequest(
        requestToResourceInput(request),
        {
          verifyOptions: {
            issuer: this.#opts.issuer,
            audience: this.resource,
          },
          jwksUrl: this.#opts.jwksUrl,
        },
      );
      claims = TokenClaims.parse(payload);
    } catch {
      return this.#challenge("invalid token", "invalid_token");
    }
    const principal: Principal = {
      sub: claims.sub,
      scopes: new Set((claims.scope ?? "").split(" ").filter(Boolean)),
    };
    if (claims.email !== undefined) principal.email = claims.email;
    if (claims.name !== undefined) principal.name = claims.name;
    if (claims.exp !== undefined) principal.expiresAt = claims.exp * 1000;
    return principal;
  }

  /** Binds a newly created session to the token that created it, if any. */
  async #bindCreated(response: Response, auth: Principal | undefined) {
    const { sessionId } = CreatedSession.parse(await response.clone().json());
    const binding: Binding = {};
    if (auth !== undefined) {
      binding.owner = auth.sub;
      binding.principal = auth;
    }
    this.#sessions.set(sessionId, binding);
  }

  /** Checks the request's user against the session's owner; a Response refuses it. */
  #checkBinding(
    sessionId: string,
    auth: Principal | undefined,
  ): Response | undefined {
    let binding = this.#sessions.get(sessionId);
    if (binding === undefined) {
      // A session this process has not seen: a PUT that reconstitutes one
      // from a host's log. The token alone decides; the log grants nothing.
      binding = {};
      this.#sessions.set(sessionId, binding);
    }
    if (binding.owner === undefined) {
      // Anonymous so far. The first token upgrades it, once, for good.
      if (auth !== undefined) {
        binding.owner = auth.sub;
        binding.principal = auth;
      }
      return undefined;
    }
    if (auth === undefined) return this.#challenge("authentication required");
    if (auth.sub !== binding.owner) {
      return protocolError(404, "session-not-found", "session not found");
    }
    // Same user, maybe with a wider or fresher grant.
    binding.principal = auth;
    return undefined;
  }

  /** A 401 whose WWW-Authenticate points at the metadata. */
  #challenge(message: string, error?: string): Response {
    const params: Record<string, string> = error === undefined ? {} : { error };
    params.resource_metadata = this.resourceMetadataUrl;
    const response = protocolError(401, "unauthenticated", message);
    // The SDK server checked the metadata URL, so the challenge forms.
    response.headers.set(
      "www-authenticate",
      bearerChallenge(params) ?? "Bearer",
    );
    return response;
  }
}

/** A Portal error response. */
function protocolError(status: number, code: string, message: string) {
  return Response.json(
    { error: { code, message } },
    { status, headers: CORS_HEADERS },
  );
}

/** Ends an event stream when its token expires. The client refreshes and
 * resubscribes from its cursor, so nothing is lost. */
function closeAt(response: Response, expiresAt: number): Response {
  const source = response.body?.getReader();
  if (source === undefined) return response;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      timer = setTimeout(
        () => {
          source.cancel().catch(() => undefined);
          controller.close();
        },
        Math.max(0, expiresAt - Date.now()),
      );
    },
    async pull(controller) {
      try {
        const { done, value } = await source.read();
        if (done) {
          clearTimeout(timer);
          controller.close();
        } else {
          controller.enqueue(value);
        }
      } catch {
        // Cancelled at expiry; the stream is already closed.
      }
    },
    cancel(reason) {
      clearTimeout(timer);
      return source.cancel(reason);
    },
  });
  return new Response(body, response);
}
