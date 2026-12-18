// An interactive host in the terminal. Sign-in happens in the real browser on
// the bank's own pages; the redirect comes back to a loopback listener here.
//
//   bun src/client.ts [agent-url]

import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { Host } from "./host.ts";

const agentUrl = process.argv[2] ?? "http://localhost:4200";
const rl = createInterface({ input: process.stdin, output: process.stdout });

// Lines typed (or piped) wait here until asked for. Undefined means end of input.
const lines: string[] = [];
let waiting: ((line: string | undefined) => void) | undefined;
let ended = false;
rl.on("line", (line) => {
  if (waiting === undefined) lines.push(line);
  else waiting(line);
  waiting = undefined;
});
rl.on("close", () => {
  ended = true;
  waiting?.(undefined);
});

/** Prints a prompt and resolves with the next line, or undefined at end of input. */
function ask(prompt: string): Promise<string | undefined> {
  process.stdout.write(prompt);
  const queued = lines.shift();
  if (queued !== undefined || ended) return Promise.resolve(queued);
  return new Promise((resolve) => {
    waiting = resolve;
  });
}

// The loopback redirect (RFC 8252). One sign-in waits on it at a time.
let pending: ((url: string) => void) | undefined;
const callback = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  fetch(request) {
    const url = new URL(request.url);
    if (url.pathname !== "/callback") {
      return new Response("not found", { status: 404 });
    }
    pending?.(request.url);
    pending = undefined;
    return new Response(
      "<!doctype html><title>Signed in</title><p>You can close this tab and return to the terminal.</p>",
      { headers: { "content-type": "text/html; charset=utf-8" } },
    );
  },
});

/** Opens a URL in the system browser. */
function openBrowser(url: string) {
  const command =
    process.platform === "darwin"
      ? "open"
      : process.platform === "win32"
        ? "explorer"
        : "xdg-open";
  spawn(command, [url], { stdio: "ignore", detached: true }).unref();
}

const host = new Host({
  agentUrl,
  clientName: "Portal example host",
  redirectUri: `http://127.0.0.1:${callback.port}/callback`,
  userAgent: (authorizationUrl) =>
    new Promise((resolve) => {
      pending = resolve;
      console.log(
        `\nOpening the bank's sign-in page:\n  ${authorizationUrl}\n`,
      );
      openBrowser(authorizationUrl);
    }),
  confirm: async (reason, scope) => {
    console.log(`\n[agent asks to sign in] ${reason}`);
    console.log(`  access requested: ${scope}`);
    const answer = (await ask("Sign in? [Y/n] ")) ?? "n";
    return !/^n/i.test(answer.trim());
  },
  confirmPayment: async (question) => {
    const answer = await ask(`\n${question} [y/N] `);
    return ["yes", "y"].includes(answer?.trim().toLowerCase() ?? "");
  },
});

await host.connect();
console.log(`Connected to ${agentUrl}.`);
const welcome = await host.welcome();
if (welcome) console.log(`\n${welcome}\n`);
console.log(
  "Commands: /login, /logout, /quit. Anything else goes to the agent.\n",
);

for (;;) {
  const line = (await ask("> "))?.trim();
  if (line === undefined || line === "/quit") break;
  if (line === "") continue;
  if (line === "/logout") {
    host.signOut();
    console.log(
      "Signed out. (This session stays bound to you; start a new one to chat anonymously.)",
    );
    continue;
  }
  if (line === "/login") {
    await host.signIn("");
    console.log(`Signed in with: ${host.scope}`);
    continue;
  }
  for await (const event of host.chat(line)) {
    const p = event.payload;
    if (p.type === "toolCall" && p.status === "failed") {
      const why =
        p.output?.error === "not_authorized"
          ? `not signed in (needs ${String(p.output.requires)})`
          : JSON.stringify(p.output);
      console.log(`  [tool] ${p.toolName} failed: ${why}`);
    }
    if (p.type === "toolCall" && p.status === "completed") {
      console.log(`  [tool] ${p.toolName} succeeded`);
    }
    if (p.type === "messageEnd") {
      for (const block of p.content) {
        if (block.type === "text") console.log(block.text);
      }
    }
    if (p.type === "turnEnd") {
      if (p.usage) {
        console.log(
          `  [tokens] ${p.usage.inputTokens} in, ${p.usage.outputTokens} out`,
        );
      }
      if (p.error) console.log(`  [error] ${p.error.message}`);
    }
  }
}

rl.close();
callback.stop();
process.exit(0);
