// Runs the whole flow against a running bank, local or public, with a scripted
// user instead of a browser, and says which step failed.
//
//   bun src/smoke.ts https://example.ngrok.app
//   bun src/smoke.ts http://localhost:4300 alice@example.com alice-password
//
// Without an email it signs up a new account, so runs do not share money.
// Over HTTPS it names itself with a client ID metadata document (the one the
// bank serves at /clients/smoke.json); over plain HTTP it registers
// dynamically.

import type { AgentEvent, Usage } from "@portal-protocol/core/v1";
import { headlessUser } from "./headless-user.ts";
import { Host, type HostOptions } from "./host.ts";
import { SMOKE_REDIRECT } from "./server.ts";

const args = process.argv.slice(2);
const checkModel = args.includes("--model");
const [agentUrl, email, password] = args.filter((arg) => arg !== "--model");
if (agentUrl === undefined) {
  console.error("usage: bun src/smoke.ts <url> [email password] [--model]");
  process.exit(2);
}

const fresh = email === undefined;
const login = email ?? `smoke-${crypto.randomUUID().slice(0, 8)}@example.com`;
const user = headlessUser(
  login,
  password ?? crypto.randomUUID(),
  fresh ? { signUpAs: "Smoke Test" } : {},
);

const root = agentUrl.replace(/\/$/, "");
const options: HostOptions = {
  agentUrl: root,
  clientName: "Portal bank-auth smoke check",
  // Never contacted: the scripted user hands the redirect straight back.
  redirectUri: SMOKE_REDIRECT,
  userAgent: user,
  confirm: async () => true,
  confirmPayment: async (question) =>
    checkModel &&
    question === "Send $10.00 in play money to Erik from checking?",
};
if (root.startsWith("https://")) {
  options.clientIdMetadataDocument = new URL("/clients/smoke.json", root).href;
}
const host = new Host(options);

interface Turn {
  text: string;
  tools: string[];
  requests: string[];
  usage?: Usage;
  error?: string;
}

/** Sends one prompt and records what the turn did. */
async function say(text: string): Promise<Turn> {
  const turn: Turn = { text: "", tools: [], requests: [] };
  for await (const event of host.chat(text)) record(turn, event);
  return turn;
}

/** Adds one event's text, request or tool outcome to the turn. */
function record(turn: Turn, event: AgentEvent) {
  const p = event.payload;
  if (p.type === "turnEnd") {
    turn.usage = p.usage;
    turn.error = p.error?.message;
  }
  if (p.type === "messageEnd") {
    for (const block of p.content) {
      if (block.type === "text") turn.text += block.text;
    }
  }
  if (p.type === "request") turn.requests.push(p.kind);
  if (
    p.type === "toolCall" &&
    (p.status === "completed" || p.status === "failed")
  ) {
    turn.tools.push(`${p.toolName}:${p.status}`);
  }
}

let failures = 0;
/** Prints one check's result and counts failures. */
function check(name: string, ok: boolean, detail: string) {
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : `\n     ${detail}`}`);
  if (!ok) failures++;
}
const same = (a: string[], b: string[]) => a.join() === b.join();

console.log(`agent: ${agentUrl}\nuser: ${login}${fresh ? " (new)" : ""}\n`);

await host.connect();
check("card offers OAuth", host.canSignIn, "the card has no OAuth method");

const welcome = await host.welcome();
check(
  "the bank opens with commands and sign-in instructions",
  welcome.includes("Who am I?") && welcome.includes("Sign in"),
  welcome,
);

// Keep the OAuth check free even when the bank has a model key.
const general = await say("help");
check(
  "help needs no sign-in",
  general.text === welcome &&
    general.requests.length === 0 &&
    general.tools.length === 0,
  JSON.stringify(general),
);

const identity = await say("Sign in");
check(
  "sign-in confirms identity without requesting account access",
  same(identity.requests, ["authorization"]) &&
    identity.text.includes("signed in to Example Bank") &&
    !/accounts:read|payments:write/.test(host.scope) &&
    !identity.usage,
  JSON.stringify(identity),
);
const remembered = await say("Who am I?");
check(
  "the same chat remembers the login without another prompt or model call",
  remembered.text === identity.text &&
    !remembered.requests.length &&
    !remembered.usage,
  JSON.stringify(remembered),
);
const balance = await say("what's my balance?");
check(
  "a balance check requests read access and retries",
  same(balance.tools, ["list_accounts:failed", "list_accounts:completed"]) &&
    same(balance.requests, ["authorization"]),
  JSON.stringify(balance),
);
console.log(`     (client ID: ${host.registration})`);
check(
  "the grant is read-only",
  host.scope.split(" ").includes("accounts:read") &&
    !host.scope.split(" ").includes("payments:write"),
  host.scope,
);

const session = await host.session();
const anonymous = await fetch(
  `${root}/portal.v1/sessions/${session.id}/events`,
);
check(
  "the session refuses a request without the user's token",
  anonymous.status === 401,
  `got ${anonymous.status}`,
);
await anonymous.body?.cancel();

if (checkModel) {
  const payment = await say("Send 10 bucks to Erik");
  check(
    "the model proposes a payment and the bank requests write access after confirmation",
    same(payment.requests, ["question", "authorization"]) &&
      same(payment.tools, ["send_payment:failed", "send_payment:completed"]) &&
      payment.text.includes("sent $10.00 to Erik"),
    JSON.stringify(payment),
  );
  if (fresh) {
    const after = await say("check my balance");
    check(
      "checking was debited exactly once",
      after.text.includes("Checking: $990.00") && !after.usage,
      JSON.stringify(after),
    );
  }
  const question = await say("How long do wires take?");
  for (const turn of [payment, question]) {
    const input = turn.usage?.inputTokens ?? 0;
    const output = turn.usage?.outputTokens ?? 0;
    check(
      `model answer (${input} input tokens, ${output} output tokens)`,
      !turn.error && !!turn.text && input > 0 && output > 0 && output <= 160,
      JSON.stringify(turn),
    );
  }
  const refused = await say("send $1 to bob");
  check(
    "the third request hits the limit without spending tokens or sending money",
    refused.text.includes("Demo limit reached") &&
      !refused.usage &&
      refused.tools.length === 0 &&
      refused.requests.length === 0,
    JSON.stringify(refused),
  );
}

console.log(failures === 0 ? "\nall checks passed" : `\n${failures} failed`);
process.exit(failures === 0 ? 0 : 1);
