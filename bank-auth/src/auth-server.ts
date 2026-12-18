// The bank's authorization server: better-auth with the OAuth provider plugin.
//
// It knows nothing about Portal. It signs users in, asks their consent, and
// issues access tokens whose audience is the agent's protocol root (RFC 8707),
// as JWTs that the agent verifies against this server's JWKS. A host registers
// itself here with dynamic client registration (RFC 7591), or names itself by
// an HTTPS client ID metadata document when this server has a public origin.

import { Database } from "bun:sqlite";
import { cimd } from "@better-auth/cimd";
import { fetchClientMetadataResource } from "@better-auth/cimd/node";
import {
  type OAuthResourceInput,
  oauthProvider,
} from "@better-auth/oauth-provider";
import { type BetterAuthOptions, betterAuth } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { getAuthTables } from "better-auth/db";
import { getMigrations } from "better-auth/db/migration";
import { jwt } from "better-auth/plugins";
import { z } from "zod";
import { BANK_SCOPES, SCOPE_DESCRIPTIONS } from "./scopes.ts";

export interface DemoUser {
  email: string;
  password: string;
  name: string;
}

export const DEMO_USERS: readonly DemoUser[] = [
  { email: "alice@example.com", password: "alice-password", name: "Alice" },
  { email: "bob@example.com", password: "bob-password", name: "Bob" },
];

export interface AuthServerOptions {
  /** This server's origin, for example `http://localhost:4100`. */
  origin: string;
  /** Agents' protocol roots: the audiences this server issues tokens for. */
  agentResources: readonly string[];
  /** Access token lifetime in seconds. */
  accessTokenTtl?: number;
  /** Accounts that exist from the start. Default: Alice and Bob. */
  users?: readonly DemoUser[];
  /**
   * A SQLite file for users, clients, consents and signing keys, so that
   * registered hosts and issued tokens survive a restart. Default: memory.
   */
  database?: string;
  /** Signs cookies and the OAuth query. Set a private one at a public URL. */
  secret?: string;
}

const BASE_PATH = "/api/auth";

/** The part of an oauth-provider client record the consent page shows. */
const ClientRecord = z.object({ name: z.string().nullish() });

/** Builds the bank's authorization server and seeds its demo users. Serve `fetch`. */
export async function createAuthServer(opts: AuthServerOptions) {
  const options = {
    baseURL: opts.origin,
    basePath: BASE_PATH,
    secret: opts.secret ?? "bank-auth-example-secret-not-for-production",
    emailAndPassword: { enabled: true },
    // HTTPS tunnels and hosted demos can run without NODE_ENV=production.
    rateLimit: opts.origin.startsWith("https://") ? { enabled: true } : {},
    // On SQLite, better-auth warns at every start that array columns are
    // stored as TEXT. They are, and it reads them back fine.
    logger: { level: opts.database === undefined ? "warn" : "error" },
    // The oauth-provider plugin owns the token endpoint.
    disabledPaths: ["/token"],
    plugins: [
      jwt(),
      oauthProvider({
        loginPage: "/sign-in",
        consentPage: "/consent",
        scopes: [
          "openid",
          "profile",
          "email",
          "offline_access",
          ...BANK_SCOPES,
        ],
        resources: opts.agentResources.map((identifier) =>
          agentResource(identifier, opts.accessTokenTtl),
        ),
        // The agent finds the customer's accounts by the token alone.
        customAccessTokenClaims: ({ user }) =>
          user ? { email: user.email, name: user.name } : {},
        allowDynamicClientRegistration: true,
        allowUnauthenticatedClientRegistration: true,
        // A token for the agent must name the agent (RFC 8707). Without a
        // `resource`, a client gets an opaque token no agent will accept.
        clientRegistrationDefaultResources: [...opts.agentResources],
      }),
      // A host whose client_id is an HTTPS URL is looked up there. The fetch
      // refuses private addresses, so only public hosts can use it.
      cimd({ fetchClientMetadataResource }),
    ],
  } satisfies BetterAuthOptions;
  const auth = betterAuth({ ...options, database: await openDatabase() });

  async function openDatabase() {
    if (opts.database === undefined) {
      // The memory adapter needs every table to exist before first use.
      const tables: Record<string, Record<string, string>[]> = {};
      for (const table of Object.values(getAuthTables(options))) {
        tables[table.modelName] = [];
      }
      return memoryAdapter(tables);
    }
    const database = new Database(opts.database, { create: true });
    const { runMigrations } = await getMigrations({ ...options, database });
    await runMigrations();
    return database;
  }

  const context = await auth.$context;
  for (const user of opts.users ?? DEMO_USERS) {
    if (await context.internalAdapter.findUserByEmail(user.email)) continue;
    await auth.api.signUpEmail({ body: user });
  }

  const issuer = opts.origin + BASE_PATH;

  async function fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    // RFC 8414 path insertion: metadata for issuer `<origin>/api/auth`.
    if (
      url.pathname === `/.well-known/oauth-authorization-server${BASE_PATH}`
    ) {
      if (request.method === "OPTIONS") {
        return new Response(null, {
          status: 204,
          headers: {
            "access-control-allow-origin": "*",
            "access-control-allow-methods": "GET, OPTIONS",
            "access-control-allow-headers": "accept, content-type",
          },
        });
      }
      const rewritten = new URL(
        `${BASE_PATH}/.well-known/oauth-authorization-server`,
        url,
      );
      const response = await auth.handler(new Request(rewritten.href, request));
      const headers = new Headers(response.headers);
      headers.set("access-control-allow-origin", "*");
      return new Response(response.body, {
        status: response.status,
        statusText: response.statusText,
        headers,
      });
    }
    if (url.pathname.startsWith(`${BASE_PATH}/`)) return auth.handler(request);
    if (url.pathname === "/sign-in") return html(signInPage());
    if (url.pathname === "/sign-up") return html(signUpPage());
    if (url.pathname === "/consent") {
      const clientId = url.searchParams.get("client_id") ?? "";
      return html(consentPage(url, await clientName(clientId)));
    }
    return new Response("not found", { status: 404 });
  }

  /**
   * The name a client registered (`client_name`), or its client ID when it
   * has none or the bank does not know it. A client ID metadata document
   * client has its record, with the document's name, by the time the user
   * reaches consent: the authorization request fetched the document.
   */
  async function clientName(clientId: string): Promise<string> {
    if (clientId === "") return "";
    const record = ClientRecord.safeParse(
      await context.adapter.findOne({
        model: "oauthClient",
        where: [{ field: "clientId", value: clientId }],
      }),
    );
    return (record.success && record.data.name) || clientId;
  }

  return { auth, issuer, fetch };
}

/** One agent the server issues tokens for, with the scopes it may carry. */
function agentResource(identifier: string, accessTokenTtl?: number) {
  const resource: OAuthResourceInput = {
    identifier,
    allowedScopes: [
      "openid",
      "profile",
      "email",
      "offline_access",
      ...BANK_SCOPES,
    ],
  };
  if (accessTokenTtl !== undefined) resource.accessTokenTtl = accessTokenTtl;
  return resource;
}

/** An HTML response. */
function html(body: string): Response {
  return new Response(body, {
    headers: { "content-type": "text/html; charset=utf-8" },
  });
}

const STYLE = `
  body { font: 15px/1.5 system-ui, sans-serif; max-width: 360px; margin: 64px auto; padding: 0 16px; }
  h1 { font-size: 20px; } label { display: block; margin: 12px 0 4px; }
  input { width: 100%; padding: 8px; box-sizing: border-box; }
  button { margin-top: 16px; padding: 8px 16px; } .err { color: #b00020; }
  li { margin: 4px 0; }`;

/** The sign-in page. It posts the signed OAuth query it was given
 * (`oauth_query`), which tells better-auth to resume the authorization once
 * the session exists. */
function signInPage(): string {
  return `<!doctype html><meta charset="utf-8"><title>Bank sign-in</title><style>${STYLE}</style>
<h1>Sign in to Example Bank</h1>
<form id="f">
  <label>Email <input name="email" value="alice@example.com"></label>
  <label>Password <input name="password" type="password" value="alice-password"></label>
  <button>Sign in</button><p class="err" id="err"></p>
</form>
<p>Use the shared demo login or <a id="up" href="/sign-up">create a demo account</a>
with fictional details.</p>
<script>
document.getElementById("f").onsubmit = async (e) => {
  e.preventDefault();
  const form = new FormData(e.target);
  const res = await fetch("${BASE_PATH}/sign-in/email", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: form.get("email"), password: form.get("password"),
      oauth_query: location.search.slice(1) }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) { document.getElementById("err").textContent = body.message || "Sign-in failed"; return; }
  if (body.url) location.href = body.url;
};
document.getElementById("up").search = location.search;
</script>`;
}

/** The sign-up page. Signing up with the same `oauth_query` resumes the
 * authorization, as signing in does. */
function signUpPage(): string {
  return `<!doctype html><meta charset="utf-8"><title>Open an account</title><style>${STYLE}</style>
<h1>Open an Example Bank account</h1>
<form id="f">
  <label>Name <input name="name" required></label>
  <label>Email <input name="email" type="email" required></label>
  <label>Password <input name="password" type="password" minlength="8" required></label>
  <button>Create account</button><p class="err" id="err"></p>
</form>
<script>
document.getElementById("f").onsubmit = async (e) => {
  e.preventDefault();
  const form = new FormData(e.target);
  const res = await fetch("${BASE_PATH}/sign-up/email", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: form.get("name"), email: form.get("email"),
      password: form.get("password"), oauth_query: location.search.slice(1) }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) { document.getElementById("err").textContent = body.message || "Sign-up failed"; return; }
  if (body.url) location.href = body.url;
};
</script>`;
}

/** The consent page: which client asks (by its registered name), for what,
 * and for which agent. */
function consentPage(url: URL, clientName: string): string {
  const scopes = (url.searchParams.get("scope") ?? "").split(" ");
  const items = scopes
    .map((s) => `<li>${escapeHtml(SCOPE_DESCRIPTIONS.get(s) ?? s)}</li>`)
    .join("");
  const client = escapeHtml(clientName);
  const resource = url.searchParams.get("resource");
  const agent =
    resource === null
      ? ""
      : `<p>for the agent at <code>${escapeHtml(resource)}</code></p>`;
  return `<!doctype html><meta charset="utf-8"><title>Allow access</title><style>${STYLE}</style>
<h1>Allow access to your account?</h1>
<p><strong>${client}</strong> is asking to:</p><ul>${items}</ul>${agent}
<button id="allow">Allow</button> <button id="deny">Deny</button>
<script>
async function decide(accept) {
  const res = await fetch("${BASE_PATH}/oauth2/consent", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ accept, oauth_query: location.search.slice(1) }),
  });
  const body = await res.json();
  location.href = body.url;
}
document.getElementById("allow").onclick = () => decide(true);
document.getElementById("deny").onclick = () => decide(false);
</script>`;
}

/** Escapes text for HTML content and attribute values. */
function escapeHtml(text: string): string {
  return text.replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ] ?? c,
  );
}

if (import.meta.main) {
  const port = Number(process.env.AUTH_PORT ?? 4100);
  const agentResource =
    process.env.AGENT_RESOURCE ?? "http://localhost:4200/portal.v1";
  const server = await createAuthServer({
    origin: `http://localhost:${port}`,
    agentResources: [agentResource],
  });
  Bun.serve({ port, fetch: server.fetch });
  console.log(`authorization server: ${server.issuer}`);
  console.log(
    `demo users: ${DEMO_USERS.map((u) => `${u.email} / ${u.password}`).join(", ")}`,
  );
}
