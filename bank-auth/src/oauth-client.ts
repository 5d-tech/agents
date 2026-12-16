// The host's side of OAuth: what a client such as Agency does to get a user's
// token for an agent. Nothing here is specific to better-auth; it works against
// any authorization server that follows the standards Portal.md names.
//
//   1. Read the agent's protected-resource metadata (RFC 9728).
//   2. Read its authorization server's metadata (RFC 8414 or OpenID Connect
//      discovery, at the URLs the specification lists, in its order).
//   3. Pick a client ID, in the specification's order (the same as MCP's): one this
//      host was issued for this server; else its client ID metadata document,
//      an HTTPS URL, if the server accepts those; else dynamic registration
//      (RFC 7591) as a public client.
//   4. Authorization code with PKCE, naming the agent as `resource` (RFC 8707).

import { authorizationServerMetadataUrls } from "@portal-protocol/core/v1";
import { z } from "zod";

const ProtectedResourceMetadata = z.object({
  resource: z.string(),
  authorization_servers: z.array(z.string()).min(1),
  scopes_supported: z.array(z.string()).optional(),
});
export type ProtectedResourceMetadata = z.infer<
  typeof ProtectedResourceMetadata
>;

const AuthorizationServerMetadata = z.object({
  issuer: z.string(),
  authorization_endpoint: z.string(),
  token_endpoint: z.string(),
  registration_endpoint: z.string().optional(),
  revocation_endpoint: z.string().optional(),
  client_id_metadata_document_supported: z.boolean().optional(),
});
type AuthorizationServerMetadata = z.infer<typeof AuthorizationServerMetadata>;

const RegistrationResponse = z.object({ client_id: z.string() });

const TokenResponse = z.object({
  access_token: z.string(),
  token_type: z.string(),
  expires_in: z.number().optional(),
  refresh_token: z.string().optional(),
  scope: z.string().optional(),
});

export interface TokenSet {
  accessToken: string;
  refreshToken?: string;
  /** Epoch milliseconds; absent when the server did not say. */
  expiresAt?: number;
  scope: string;
}

/** How the host got its client ID at an authorization server. */
export type Registration = "pre-registered" | "metadata-document" | "dynamic";

/** Who the host is, to authorization servers. */
export interface ClientIdentity {
  redirectUri: string;
  /** Sent with dynamic registration. */
  clientName: string;
  /** An HTTPS URL serving this host's client ID metadata document. Its
   * `redirect_uris` must include `redirectUri`. */
  clientIdMetadataDocument?: string;
  /** Client IDs this host was issued, by authorization server issuer. */
  preRegistered?: ReadonlyMap<string, string>;
}

/** One agent's authorization context, kept by the host per agent. */
export interface AgentAuthorization {
  resource: ProtectedResourceMetadata;
  server: AuthorizationServerMetadata;
  clientId: string;
  registration: Registration;
  redirectUri: string;
}

/**
 * Drives the user's browser. Given the authorization URL, it resolves with the
 * URL the authorization server redirected back to (the redirect URI, carrying
 * `code` and `state`). The CLI opens a real browser and waits on a loopback
 * listener; the tests drive the pages with fetch.
 */
export type UserAgent = (authorizationUrl: string) => Promise<string>;

/** GETs a JSON document and parses it with `schema`. */
async function getJson<T>(url: string, schema: z.ZodType<T>): Promise<T> {
  const response = await fetch(url, {
    headers: { accept: "application/json" },
  });
  if (!response.ok) throw new Error(`GET ${url}: ${response.status}`);
  return schema.parse(await response.json());
}

/** The issuer's metadata from the first URL that serves it (Portal.md,
 * "Signing in"). Metadata naming another issuer is refused (RFC 8414 §3.3):
 * a server could otherwise pass off another server's endpoints. */
async function readAuthorizationServer(
  issuer: string,
): Promise<AuthorizationServerMetadata> {
  const urls = authorizationServerMetadataUrls(issuer);
  if (urls === undefined) throw new Error(`issuer ${issuer} is not a URL`);
  for (const url of urls) {
    const response = await fetch(url, {
      headers: { accept: "application/json" },
    });
    if (!response.ok) continue;
    const metadata = AuthorizationServerMetadata.parse(await response.json());
    if (metadata.issuer !== issuer) {
      throw new Error(
        `metadata at ${url} names ${metadata.issuer}, not ${issuer}`,
      );
    }
    return metadata;
  }
  throw new Error(`no authorization server metadata for ${issuer}`);
}

/**
 * Steps 1 to 3: everything up to, but not including, the user.
 *
 * `agentResource` is the protocol root of the agent the host is talking to.
 * The metadata must name exactly that resource (RFC 9728 §3.3); otherwise an
 * agent could name another agent's resource, have the user sign in to it, and
 * receive a token it can replay there.
 */
export async function prepareAuthorization(
  agentResource: string,
  resourceMetadataUrl: string,
  client: ClientIdentity,
): Promise<AgentAuthorization> {
  const resource = await getJson(
    resourceMetadataUrl,
    ProtectedResourceMetadata,
  );
  if (resource.resource !== agentResource) {
    throw new Error(
      `protected-resource metadata names ${resource.resource}, not this agent (${agentResource})`,
    );
  }
  const issuer = resource.authorization_servers[0];
  if (issuer === undefined) throw new Error("no authorization server");
  const server = await readAuthorizationServer(issuer);
  const context = (clientId: string, registration: Registration) => ({
    resource,
    server,
    clientId,
    registration,
    redirectUri: client.redirectUri,
  });

  const issued = client.preRegistered?.get(server.issuer);
  if (issued !== undefined) return context(issued, "pre-registered");
  if (
    client.clientIdMetadataDocument !== undefined &&
    server.client_id_metadata_document_supported === true
  ) {
    return context(client.clientIdMetadataDocument, "metadata-document");
  }
  if (server.registration_endpoint === undefined) {
    throw new Error(
      `${server.issuer} offers no way for this host to get a client ID; ask the agent's operator for one`,
    );
  }
  const { redirectUri, clientName } = client;
  const registration = await fetch(server.registration_endpoint, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      client_name: clientName,
      // A CLI host redirects to a loopback listener (RFC 8252). A web host
      // such as Agency registers as "web" with an HTTPS redirect URI.
      application_type: "native",
      redirect_uris: [redirectUri],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
    }),
  });
  if (!registration.ok) {
    throw new Error(
      `client registration failed: ${registration.status} ${await registration.text()}`,
    );
  }
  const { client_id } = RegistrationResponse.parse(await registration.json());
  return context(client_id, "dynamic");
}

/** Base64url without padding. */
function base64url(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("base64url");
}

/** A PKCE verifier and its S256 challenge. */
async function pkcePair(): Promise<{ verifier: string; challenge: string }> {
  const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)));
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(verifier),
  );
  return { verifier, challenge: base64url(new Uint8Array(digest)) };
}

/** Step 4: send the user to sign in and consent, then redeem the code. */
export async function authorize(
  context: AgentAuthorization,
  scope: string,
  userAgent: UserAgent,
): Promise<TokenSet> {
  const { verifier, challenge } = await pkcePair();
  const state = base64url(crypto.getRandomValues(new Uint8Array(16)));
  const url = new URL(context.server.authorization_endpoint);
  url.search = new URLSearchParams({
    response_type: "code",
    client_id: context.clientId,
    redirect_uri: context.redirectUri,
    scope,
    state,
    code_challenge: challenge,
    code_challenge_method: "S256",
    resource: context.resource.resource,
  }).toString();

  const callback = new URL(await userAgent(url.toString()));
  const error = callback.searchParams.get("error");
  if (error !== null) {
    throw new AuthorizationDenied(
      error,
      callback.searchParams.get("error_description") ?? undefined,
    );
  }
  if (callback.searchParams.get("state") !== state) {
    throw new Error("state mismatch on the authorization callback");
  }
  const code = callback.searchParams.get("code");
  if (code === null) throw new Error("authorization callback has no code");

  return tokenRequest(context, {
    grant_type: "authorization_code",
    code,
    redirect_uri: context.redirectUri,
    code_verifier: verifier,
    client_id: context.clientId,
    resource: context.resource.resource,
  });
}

/** Trades a refresh token for a new access token for the same agent. */
export function refresh(
  context: AgentAuthorization,
  tokens: TokenSet,
): Promise<TokenSet> {
  if (tokens.refreshToken === undefined) {
    return Promise.reject(new Error("no refresh token"));
  }
  return tokenRequest(context, {
    grant_type: "refresh_token",
    refresh_token: tokens.refreshToken,
    client_id: context.clientId,
    resource: context.resource.resource,
  });
}

/** POSTs to the token endpoint and returns the tokens. */
async function tokenRequest(
  context: AgentAuthorization,
  form: Record<string, string>,
): Promise<TokenSet> {
  const response = await fetch(context.server.token_endpoint, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(form),
  });
  if (!response.ok) {
    throw new Error(
      `token request failed: ${response.status} ${await response.text()}`,
    );
  }
  const body = TokenResponse.parse(await response.json());
  const tokens: TokenSet = {
    accessToken: body.access_token,
    scope: body.scope ?? "",
  };
  if (body.refresh_token !== undefined)
    tokens.refreshToken = body.refresh_token;
  if (body.expires_in !== undefined) {
    tokens.expiresAt = Date.now() + body.expires_in * 1000;
  }
  return tokens;
}

/** The user cancelled, or the authorization server refused. */
export class AuthorizationDenied extends Error {
  override readonly name = "AuthorizationDenied";
  readonly code: string;

  constructor(code: string, description?: string) {
    super(description ?? code);
    this.code = code;
  }
}
