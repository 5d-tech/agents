// The guest's agrt CLI as seen by buffer scripts. Keep runtime credentials
// in the agent process and pass JSON arguments directly to the executable.
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import {
  isJsonObject,
  isJsonString,
  type JsonObject,
  parseJsonObjectText,
} from "@portal-protocol/core/v1";

const exec = promisify(execFile);

/** Runtime discovery and invocation share the host's tool visibility rules. */
export class Agrt {
  readonly #path: string;
  readonly #onCall: (name: string, args: JsonObject) => void;
  #harnessTools?: Set<string>;

  constructor(path: string, onCall: (name: string, args: JsonObject) => void) {
    this.#path = path;
    this.#onCall = onCall;
  }

  /** One CLI command, cancelled when its script stops. */
  async #run(argv: string[], signal: AbortSignal) {
    const { stdout } = await exec(this.#path, argv, {
      signal,
      maxBuffer: 16 * 1024 * 1024,
    });
    const result = parseJsonObjectText(stdout);
    if (!result) throw new Error("agrt returned an invalid JSON object");
    return result;
  }

  /** Refresh the catalog, keeping host maintenance tools out of scripts. */
  async tools(signal: AbortSignal) {
    this.#onCall("tools/list", {});
    const catalog = await this.#run(["tools"], signal);
    if (!Array.isArray(catalog.tools))
      throw new Error("agrt returned no tool list");
    const hidden = new Set<string>();
    const tools = catalog.tools.filter((tool) => {
      if (!isJsonObject(tool) || !isJsonString(tool.name)) return false;
      // A harness-only tool stays hidden under all metadata aliases.
      const meta = isJsonObject(tool._meta) ? tool._meta : {};
      const invocation =
        meta["pic/invocation"] ??
        meta["agrt/invocation"] ??
        meta["agency.rt/invocation"];
      if (invocation === "harness") {
        hidden.add(tool.name);
        return false;
      }
      return true;
    });
    this.#harnessTools = hidden;
    return { tools };
  }

  /** A single call or the continuation of a call parked for approval. */
  async tool(
    name: string,
    args: JsonObject,
    state: string | undefined,
    signal: AbortSignal,
  ) {
    if (!this.#harnessTools) await this.tools(signal);
    if (this.#harnessTools?.has(name))
      throw new Error(`${name} is reserved for the harness`);
    const argv = ["tool", name, JSON.stringify(args)];
    if (state !== undefined) argv.push("--state", state);
    this.#onCall(name, args);
    return this.#run(argv, signal);
  }
}
