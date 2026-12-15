// The bank, hosted: authorization server and agent in one process on one
// public origin, for clients to integrate against. Put it behind a tunnel such
// as ngrok and set PUBLIC_URL to the tunnel's HTTPS URL.
//
//   PUBLIC_URL=https://example.ngrok.app bun src/server.ts
//
// The two halves still only meet over the standards: the agent finds the
// authorization server through its metadata and verifies tokens against its
// JWKS, exactly as when they run on separate origins.
//
//   /                                         this page: what is where
//   /portal.v1/                               the agent's card (with `endpoint.auth`)
//   /.well-known/oauth-protected-resource/portal.v1   RFC 9728 metadata
//   /.well-known/oauth-authorization-server/api/auth    RFC 8414 metadata
//   /api/auth/*                               better-auth (authorize, token, register, jwks)
//   /sign-in, /sign-up, /consent              the bank's pages
//   /clients/smoke.json                       a client ID metadata document
//                                             for the smoke check (see below)

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createBankAgent } from "./agent.ts";
import { createAuthServer, DEMO_USERS } from "./auth-server.ts";
import { createBankModel } from "./model.ts";

const PROTOCOL = "/portal.v1";
const METADATA_PREFIX = "/.well-known/oauth-protected-resource";
const SMOKE_CLIENT = "/clients/smoke.json";
/** The redirect the smoke check registers; it is never contacted. */
export const SMOKE_REDIRECT = "http://127.0.0.1:9/callback";

export interface HostedBankOptions {
  /** The public origin clients reach, for example `https://bank.ngrok.app`. */
  origin: string;
  /** Where this process can reach itself, for the agent's JWKS fetch. */
  localOrigin: string;
  /** SQLite file. Default: memory. */
  database?: string;
  secret?: string;
  accessTokenTtl?: number;
  required?: boolean;
  model?: ReturnType<typeof createBankModel>;
}

/** Builds the hosted bank: authorization server and agent on one origin. Serve `fetch`. */
export async function createHostedBank(opts: HostedBankOptions) {
  const resource = opts.origin + PROTOCOL;
  const authOptions: Parameters<typeof createAuthServer>[0] = {
    origin: opts.origin,
    agentResources: [resource],
  };
  if (opts.database !== undefined) authOptions.database = opts.database;
  if (opts.secret !== undefined) authOptions.secret = opts.secret;
  if (opts.accessTokenTtl !== undefined) {
    authOptions.accessTokenTtl = opts.accessTokenTtl;
  }
  const auth = await createAuthServer(authOptions);
  const agent = createBankAgent({
    origin: opts.origin,
    issuer: auth.issuer,
    // The issuer is public; the keys are fetched without leaving the process.
    jwksUrl: `${opts.localOrigin}/api/auth/jwks`,
    required: opts.required ?? false,
    model: opts.model,
  });

  /** Routes a request to the agent, the smoke client document, the landing page, or auth. */
  function fetch(request: Request): Promise<Response> | Response {
    const { pathname } = new URL(request.url);
    if (
      pathname === PROTOCOL ||
      pathname.startsWith(`${PROTOCOL}/`) ||
      pathname === METADATA_PREFIX + PROTOCOL
    ) {
      return agent.fetch(request);
    }
    // A real host serves its client ID metadata document from its own HTTPS
    // origin. The smoke check has none, so the bank serves one for it. It
    // proves nothing about trust; it lets the check exercise the path.
    if (pathname === SMOKE_CLIENT) {
      const clientId = opts.origin + SMOKE_CLIENT;
      return Response.json({
        client_id: clientId,
        client_name: "Portal bank-auth smoke check",
        redirect_uris: [SMOKE_REDIRECT],
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
        token_endpoint_auth_method: "none",
      });
    }
    if (pathname === "/" && request.method === "GET") {
      return new Response(landingPage(opts.origin, auth.issuer), {
        headers: { "content-type": "text/html; charset=utf-8" },
      });
    }
    return auth.fetch(request);
  }

  return { resource, issuer: auth.issuer, fetch };
}

/** The page at `/`: where everything is, for client developers. */
function landingPage(origin: string, issuer: string): string {
  const agency = new URL("https://app.agency/");
  agency.searchParams.set("remoteUrl", origin);
  const row = (label: string, url: string) =>
    `<tr><td>${label}</td><td><a href="${url}"><code>${url}</code></a></td></tr>`;
  const users = DEMO_USERS.map(
    (u) => `<li><code>${u.email}</code> / <code>${u.password}</code></li>`,
  ).join("");
  return `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>Example Bank agent</title>
<style>
  body { font: 15px/1.5 system-ui, sans-serif; color: #182f32; max-width: 760px; margin: 48px auto; padding: 0 20px; }
  a { color: #00665c; }
  .launch { display: inline-flex; align-items: center; gap: 12px; margin: 4px 0 12px;
    background: #00665c; color: white; padding: 12px 20px; border-radius: 9px;
    text-decoration: none; font-weight: 650; }
  .launch:hover { background: #004d45; }
  .launch:focus-visible { outline: 3px solid #00665c; outline-offset: 4px; }
  @media (max-width: 600px) {
    table, tbody, tr, td { display: block; }
    tr + tr { margin-top: 12px; }
  }
  table { border-collapse: collapse; } td { padding: 4px 12px 4px 0; vertical-align: top; }
  code { font-size: 13px; overflow-wrap: anywhere; }
</style>
<h1>Example Bank agent</h1>
<p>Try signing in to an external service from an Agency chat. Example Bank handles
your login and gives the agent permission to show your demo name.</p>
<a class="launch" href="${agency.href}">Try it on Agency <span aria-hidden="true">↗</span></a>
<ol>
<li>Type <strong>Sign in</strong> in chat and select <strong>Sign in</strong> when prompted.</li>
<li>Use the prefilled login on the bank’s page and approve access.</li>
<li>Return to the chat and ask <strong>Who am I?</strong> to see your demo name.</li>
</ol>
<p>Use fictional details only. Never enter a password in chat.</p>
<details><summary>Shared demo logins</summary><ul>${users}</ul></details>
<h2>Portal and OAuth endpoints</h2>
<table>
${row("Agent base URL", origin)}
${row("Agent card", origin + PROTOCOL)}
${row("Protected-resource metadata", origin + METADATA_PREFIX + PROTOCOL)}
${row("Authorization server metadata", `${origin}/.well-known/oauth-authorization-server/api/auth`)}
${row("Issuer", issuer)}
</table>`;
}

if (import.meta.main) {
  const port = Number(process.env.PORT ?? 4300);
  const localOrigin = `http://localhost:${port}`;
  const origin = (process.env.PUBLIC_URL ?? localOrigin).replace(/\/$/, "");
  const dataDir = process.env.DATA_DIR ?? join(import.meta.dir, "..", ".data");
  mkdirSync(dataDir, { recursive: true });
  const key = process.env.OPENROUTER_API_KEY?.trim();
  const options: HostedBankOptions = {
    origin,
    localOrigin,
    database: join(dataDir, "bank.sqlite"),
    secret: await readSecret(join(dataDir, "secret")),
    required: process.env.AUTH_REQUIRED === "1",
    model: key
      ? createBankModel(key, join(dataDir, "model.sqlite"))
      : undefined,
  };
  if (process.env.ACCESS_TOKEN_TTL !== undefined) {
    options.accessTokenTtl = Number(process.env.ACCESS_TOKEN_TTL);
  }
  const bank = await createHostedBank(options);
  const serveOptions: Parameters<typeof Bun.serve>[0] = {
    port,
    fetch: bank.fetch,
    idleTimeout: 0,
  };
  if (process.env.HOST !== undefined) {
    serveOptions.hostname = process.env.HOST;
  }
  Bun.serve(serveOptions);
  console.log(`listening on ${localOrigin}, public at ${origin}`);
  console.log(`agent: ${bank.resource}`);
  console.log(`issuer: ${bank.issuer}`);
}

/** BANK_AUTH_SECRET, or a random one kept in the data folder. */
async function readSecret(path: string): Promise<string> {
  const fromEnv = process.env.BANK_AUTH_SECRET;
  if (fromEnv !== undefined) return fromEnv;
  const file = Bun.file(path);
  if (await file.exists()) return (await file.text()).trim();
  const secret = Buffer.from(
    crypto.getRandomValues(new Uint8Array(32)),
  ).toString("base64url");
  writeFileSync(path, secret, { mode: 0o600 });
  return secret;
}
