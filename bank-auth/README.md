# bank-auth: a remote Portal server with user sign-in

**A remote Portal server.** Portal is plain HTTP and Server-Sent Events, so
an agent doesn't have to be an axe agent file that a host runs: any web
server that speaks Portal, on its own domain, is an agent that a client can
talk to. This example is one. A bank runs its own agent on its own servers,
and a user reaches it through a host such as Agency.

It is also a worked example of
[user sign-in](https://github.com/5d-tech/protocols/blob/main/portal/specs/Portal.md#authentication) in Portal: the
user signs in to the bank mid-conversation, so the agent can act on that
user's accounts.

It is not an axe agent file and does not run under `aex`. Its three roles
(authorization server, agent, host) run as three processes locally, or the
first two as one process at a public URL for clients to integrate against
([below](#host-it-at-a-public-url)). A smoke check tests a running bank:

| Piece | File | What it does |
|---|---|---|
| Authorization server | `src/auth-server.ts` | The bank's sign-in: [better-auth](https://www.better-auth.com) with the OAuth provider, JWT and client ID metadata document plugins, plus sign-in, sign-up and consent pages. It knows nothing about Portal. |
| Agent | `src/agent.ts`, `src/resource-guard.ts` | An SDK `AgentServer` behind a guard that publishes protected-resource metadata, verifies tokens with better-auth's resource-server verifier, and binds sessions to users. |
| Host | `src/host.ts`, `src/oauth-client.ts`, `src/client.ts` | Reads the card, signs the user in at the bank, attaches and refreshes the token, and answers the agent's `authorization` requests. `client.ts` is the terminal version. |
| Hosted bank | `src/server.ts` | The authorization server and the agent on one origin, kept in SQLite. |
| Smoke check | `src/smoke.ts`, `src/headless-user.ts` | Runs the whole flow against a running bank with a scripted user, and says which step failed. |

## Run it

If you are running from the aex kit (`~/.aex/examples/bank-auth`), run
`bun install` in this folder first. Then, in three terminals:

```sh
bun src/auth-server.ts   # http://localhost:4100
bun src/agent.ts         # http://localhost:4200
bun src/client.ts        # the host
```

The bank greets you with a sign-in walkthrough. Type `Sign in`, use the
prefilled login on the bank's page and approve access. Ask `Who am I?` in
the same chat to see the demo name again. Type `help` to repeat the steps.
This walkthrough uses no model turns and needs no account or payment scopes.

### Test additional permissions locally

With no model key set, try these prompts in a fresh chat.

```
> how long do wires take?
I'm Example Bank's assistant. Wires usually arrive the same business day; ...

> what's my balance?
  [tool] list_accounts failed: not signed in (needs accounts:read)

[agent asks to sign in] To look up your balances.
  access requested: accounts:read
Sign in? [Y/n] y

Opening the bank's sign-in page: ...        (alice@example.com / alice-password)

  [tool] list_accounts succeeded
Here are your accounts, Alice:
- Checking: $2340.12
- Savings: $10000.00

> send $40 to bob
  [tool] send_payment failed: not signed in (needs accounts:read payments:write)

[agent asks to sign in] To send $40.00 to bob from your account.
  access requested: accounts:read payments:write
Sign in? [Y/n] y
  [tool] send_payment succeeded
Done, Alice: sent $40.00 to bob. Checking now has $2300.12.
```

For a bank action, the agent tries the action first. The bank's backend refuses without
the user's grant, so the tool call fails where the user can see it; the agent
asks to sign in, and runs the same action again with the new token. Bob's demo
login is bob@example.com / bob-password.

Without a model key, the tutorial accepts `send $40 to bob` with a dollar
amount and a single-word name. The bank deducts play money from the
sender's demo checking balance and shows the fictional recipient on the
receipt. It doesn't look up or credit another login.

Set `AUTH_REQUIRED=1` on the agent to make it refuse anonymous sessions; the
host then signs in before the first message.

## Ask a model and see token usage

Set `OPENROUTER_API_KEY` in the environment of `src/server.ts` or
`src/agent.ts`. Use a dedicated key with a spending limit. Keep it off the
client. Ask `how long do wires take?` and sign in when prompted. The terminal
prints the input and output token counts from Portal's `turnEnd.usage`.
Without a key the agent gives a built-in answer and reports no model usage.

With the key set, try `Send 10 bucks to Erik` or `Send Maya Chen $5.25`.
The model can propose one `send_payment` tool call. The bank validates
the amount and name, then shows them in a Portal question. Choose
`yes` to continue. The bank checks the grant and requests payment access
if needed. Even with an existing grant, each proposal needs confirmation.
Only the bank changes the balance and writes the receipt. A request uses
one model turn even if you decline. Confirmation and sign-in use no extra
turns.

Try `What car could I afford?` followed by `What if I keep $2,000 in reserve?`.
The agent runs `list_accounts` with `accounts:read` for a budget question
and refreshes the balances for the follow-up while read access lasts.
It sends the fictional account labels, amounts and a cash total with the
question to `upstage/solar-mini-4-5`. If you give no reserve, the agent
supplies an example that keeps about 20% of the play money aside.

Use fictional details only. The second AI request can include the previous
AI question and answer from the same session. The agent never sends the
OAuth token, customer profile or full event log. It handles `help`, sign-in,
direct balance checks and the dashboard locally.

The default smoke check tests identity and read access without a model call.
To test a confirmed payment, a model answer and refusal of a third turn, run
`bun src/smoke.ts https://<your-domain> --model`. This creates a fresh
account and uses both of its paid turns.

- Each bank account gets two model requests across all sessions. The agent
  uses the verified token's `sub`. A shared login shares its allowance.
- One SQLite statement reserves a turn before the network call. Failed and
  cancelled requests can still cost money, so the reservation stands.
  The hosted bank keeps these records in `DATA_DIR/model.sqlite` across
  restarts. The three-process example keeps them in memory.
- Each question is limited to 1,000 characters and each answer to 160 tokens.
  Since sign-up is open, the whole demo also stops at 1,000 model requests
  per UTC day.

## Host it at a public URL

To give client developers something to integrate against, run the hosted bank
behind a tunnel. It serves the authorization server and the agent on one
origin, so one tunnel is enough. It keeps users, registered clients, consents
and signing keys in SQLite under `.data/`, so a restart breaks neither hosts
that already registered nor tokens already issued.

```sh
ngrok http 4300                                              # terminal 1: note the https URL
PUBLIC_URL=https://<name>.ngrok-free.dev bun src/server.ts   # terminal 2
bun src/smoke.ts https://<name>.ngrok-free.dev               # check it end to end
```

The agent's base URL is `PUBLIC_URL` itself. The **Try it on Agency** button
opens it, and the terminal client takes it too:
`bun src/client.ts https://<name>.ngrok-free.dev`. The token audience is
`<PUBLIC_URL>/portal.v1`. If the tunnel URL changes, restart the server with
the new one.

| Setting | Default | |
|---|---|---|
| `PUBLIC_URL` | `http://localhost:4300` | The origin clients reach |
| `HOST` | all interfaces | Bind address (for example `127.0.0.1`) |
| `PORT` | `4300` | |
| `DATA_DIR` | `.data/` | The SQLite file and the generated secret |
| `BANK_AUTH_SECRET` | random, kept in `DATA_DIR` | Signs cookies and the OAuth query |
| `ACCESS_TOKEN_TTL` | one hour | Seconds. Set it low (60) to test refresh and stream expiry |
| `AUTH_REQUIRED` | off | `1` refuses anonymous sessions |
| `OPENROUTER_API_KEY` | unset | Enables [model questions](#ask-a-model-and-see-token-usage) |

What a client developer finds at the URL:

| Path | |
|---|---|
| `/` | A page listing everything below |
| `/portal.v1/` | The agent's card, with `endpoint.auth` |
| `/.well-known/oauth-protected-resource/portal.v1` | Protected-resource metadata (RFC 9728) |
| `/.well-known/oauth-authorization-server/api/auth` | Authorization server metadata (RFC 8414); the issuer is `<url>/api/auth` |
| `/sign-in`, `/sign-up`, `/consent` | The bank's pages. Anyone can open an account; it starts with play money |

Notes:

- **ngrok's warning page.** On a free ngrok domain, a browser sees ngrok's
  "You are about to visit" page once before the bank's sign-in page. Click
  through it. API requests do not get it.
- **Registration.** The bank accepts a client ID metadata document (an HTTPS
  `client_id`) and dynamic registration. The smoke check names itself with a
  document that the bank serves for it at `/clients/smoke.json`, since the
  check has no HTTPS origin of its own; a real host serves its own. The
  terminal host registers dynamically, with a loopback redirect.
- **Balances** live in memory and reset when the server restarts. Alice's and
  Bob's are shared by everyone who uses the URL.
- **Abuse.** For an HTTPS origin the bank enables better-auth's rate limits
  on sign-in and sign-up even when `NODE_ENV` is unset. A person can
  still create multiple accounts, so use a capped key for a public demo.

### Deploy on Railway

Create a Railway service named `bank-auth`, generate an HTTPS domain targeting
port `4300` and attach a volume at `/data`. Use one replica since Portal sessions
and balances live in memory. Set `PORT=4300`, `DATA_DIR=/data` and
`PUBLIC_URL=https://<your-domain>` in the service variables. Add
`OPENROUTER_API_KEY` there to enable the model.

From this folder with the dependencies installed and the Railway CLI linked to
your project, bundle the workspace SDK with the server. Upload only those
runtime files so your local database and secrets stay on your machine.

```sh
stage=$(mktemp -d)
bun build --target=bun src/server.ts --outfile "$stage/server.js"
cp Dockerfile.railway "$stage/Dockerfile"
railway up "$stage" --path-as-root --service bank-auth --environment production
bun src/smoke.ts https://<your-domain>
```

### What a client has to do

A client that works against this bank does what the
[specification](https://github.com/5d-tech/protocols/blob/main/portal/specs/Portal.md#authentication) asks of a client:

1. Read the card. Find the OAuth method in `endpoint.auth.methods`. If
   `endpoint.auth.required` is true, sign in before creating a session.
2. Read the protected-resource metadata, and check that its `resource` is
   exactly `<url>/portal.v1`. Refuse to sign in otherwise.
3. Read the authorization server's metadata and get a client ID: one it was
   issued, else its client ID metadata document, else dynamic registration.
4. Run the authorization code flow with PKCE (`S256`), and send
   `resource=<url>/portal.v1` on the authorization, token and refresh
   requests.
5. Send the token as `Authorization: Bearer` on every Portal request.
6. Answer a `request` of kind `authorization`: show the agent's `reason`, sign
   in for the `scope` it names, and send `respond` with
   `decision: "authorized"` (carrying the new token) or `"decline"`.
7. On `401` with `error="invalid_token"`, refresh and retry once. When the agent
   ends an event stream at expiry, refresh and resubscribe from the cursor.

`bun src/smoke.ts <url>` runs this sequence with the example host, so a pass
means the bank side works; it does not test your client.

## What it shows

- **Discovery.** The OAuth method in `endpoint.auth.methods` supplies
  `resourceMetadata`. The metadata (RFC 9728) names the authorization server. The host reads that
  server's metadata (RFC 8414).
- **Registration.** The host picks a client ID in the specification's order: one the
  bank issued it, else its client ID metadata document if the bank accepts
  them, else dynamic registration (RFC 7591) as a public native client with a
  loopback redirect. Locally there is no HTTPS, so it registers dynamically;
  at a public URL the smoke check uses a metadata document.
- **Audience.** The host names the agent as `resource` (RFC 8707). The token is a
  JWT whose `aud` is the agent's protocol root, and the agent refuses any other.
- **Sign-in mid-conversation.** An action the backend refuses fails as a tool
  call. The agent then sends a `request` of kind `authorization` with `scope`
  and `reason`. The host signs the user in and
  answers with `respond`; that command carries the new token, and the turn
  continues with it.
- **Sign-in from a scene.** "Open my dashboard" installs a scene
  (`src/dashboard.ts`, card capability `scene.v1`). Its "Show balances" button
  sends a `custom` command; that turn needs `accounts:read` like the chat's
  balance question, so a signed-out user gets the same `authorization`
  request. The host signs the user in in its own window, never in the scene,
  and the agent answers the scene with a `balances` event, or `signedOut`
  when the user said no.
- **Sessions belong to one user.** The first token on a session binds it.
  Another user gets `404`, no token gets `401`.
- **Expiry.** The agent ends an event stream when the token that opened it
  expires. The host refreshes on `error="invalid_token"` and resubscribes from
  its cursor.

## What it leaves out

- Run locally, users, clients and sessions live in memory (better-auth's memory
  adapter) and are lost on restart. The hosted bank keeps them in SQLite.
  Balances and Portal sessions are in memory either way.
- The host forgets tokens on sign-out but does not revoke them.
- The agent recognizes a limited set of account commands and budget phrases.
  It keeps the last AI exchange in memory for the current session.
- The guard is a layer in this example, not part of the SDK. Its token
  checks and subject binding belong in `portal-protocol`.

## Tests

```sh
bun test
```

The tests run all three roles over real HTTP: on separate origins
(`tests/flow.test.ts`), and as the hosted bank on one origin with SQLite
(`tests/hosted.test.ts`). A scripted user in `src/headless-user.ts` stands in
for the browser: it posts to the same better-auth endpoints the pages use.
