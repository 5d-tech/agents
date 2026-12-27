// Loopback forwarding for a third-party child whose manifest says `network: "none"`.
// The child runs in its own network namespace, so 127.0.0.1 inside it is not Q's loopback: it cannot reach the metering proxy or
// the empty runtime, and Q cannot reach its portal. Three byte pipes cross the boundary through unix sockets in one shared directory:
//   child 127.0.0.1:PROXY_PORT   -> proxy.sock   -> Q's proxy        (supervisor listens, host connects)
//   child 127.0.0.1:RUNTIME_PORT -> runtime.sock -> Q's runtime       (same)
//   Q 127.0.0.1:<host port>      -> portal.sock  -> child's portal    (host listens, supervisor connects)
// No other route out exists: the supervisor opens no other sockets, and the child has only the loopback and these ports.
import { chmodSync } from "node:fs";
import net from "node:net";
import { isString } from "./runtime-value.ts";

/** Loopback ports for one launch. Inside a real network namespace any port is free; where there is no namespace (a stand-in on a machine without one) two launches at once must not share them, so each launch picks its own. */
export interface SandboxPorts {
  portal: number;
  proxy: number;
  runtime: number;
}

function pipe(a: net.Socket, b: net.Socket): void {
  const end = () => {
    a.destroy();
    b.destroy();
  };
  a.on("error", end).on("close", end);
  b.on("error", end).on("close", end);
  a.pipe(b);
  b.pipe(a);
}

export interface Bridge {
  close(): void;
}

function track(server: net.Server): Bridge {
  const sockets = new Set<net.Socket>();
  server.on("connection", (s) => {
    sockets.add(s);
    s.on("close", () => sockets.delete(s));
  });
  return {
    close() {
      server.close();
      for (const s of sockets) s.destroy();
    },
  };
}

/** Host side: accept on a unix socket, forward each connection to Q's own loopback `port`. */
export function bridgeUnixToLoopback(
  sockPath: string,
  port: number,
): Promise<Bridge> {
  return new Promise((resolve, reject) => {
    const server = net.createServer((client) =>
      pipe(client, net.connect(port, "127.0.0.1")),
    );
    const bridge = track(server);
    server.once("error", reject);
    server.listen(sockPath, () => {
      // Connecting to a unix socket needs write permission: the child may run as another (unprivileged) user.
      chmodSync(sockPath, 0o666);
      resolve(bridge);
    });
  });
}

/** Host side: listen on a free Q loopback port, forward each connection to the child's portal socket. */
export function bridgeLoopbackToUnix(
  sockPath: string,
): Promise<Bridge & { port: number }> {
  return new Promise((resolve, reject) => {
    const server = net.createServer((client) =>
      pipe(client, net.connect(sockPath)),
    );
    const bridge = track(server);
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || isString(address)) {
        server.close();
        reject(Error("Fork bridge did not bind a loopback port"));
        return;
      }
      resolve({ ...bridge, port: address.port });
    });
  });
}

export interface SupervisorConfig {
  /** The child's command, already split. */
  argv: string[];
  /** The child's whole environment. */
  env: Record<string, string>;
  sockDir: string;
  ports: SandboxPorts;
}

/**
 * The program that runs inside the sandbox as its first process: opens the two listening ports and the portal socket, then starts
 * the target and ends with it. Plain JavaScript text, written to the control directory (read-only inside) and run with Bun.
 * It reads its configuration from the file named by argv[2].
 */
export const SUPERVISOR_SOURCE = `import net from "node:net";
import { readFileSync } from "node:fs";
const cfg = JSON.parse(readFileSync(process.argv[2], "utf8"));
const ports = cfg.ports;
const pipe = (a, b) => { const end = () => { a.destroy(); b.destroy(); }; a.on("error", end).on("close", end); b.on("error", end).on("close", end); a.pipe(b); b.pipe(a); };
const listen = (server, ...where) => new Promise((resolve, reject) => { server.once("error", reject); server.listen(...where, resolve); });
await listen(net.createServer((c) => pipe(c, net.connect(cfg.sockDir + "/proxy.sock"))), ports.proxy, "127.0.0.1");
await listen(net.createServer((c) => pipe(c, net.connect(cfg.sockDir + "/runtime.sock"))), ports.runtime, "127.0.0.1");
await listen(net.createServer((c) => pipe(c, net.connect(ports.portal, "127.0.0.1"))), cfg.sockDir + "/portal.sock");
const child = Bun.spawn(cfg.argv, { cwd: process.cwd(), env: cfg.env, stdin: "ignore", stdout: "ignore", stderr: "inherit" });
for (const sig of ["SIGTERM", "SIGINT", "SIGHUP"]) process.on(sig, () => { child.kill("SIGKILL"); });
const code = await child.exited;
process.exit(typeof code === "number" ? code : 1);
`;
