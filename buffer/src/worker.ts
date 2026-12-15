// The code that runs in a script's Worker, before the script: the `buf` and
// `agent` objects a script sees. Every call goes to the agent as a message.
// Calls made in the same tick go in one batch, which the agent applies at
// once, so a mode that redraws a list with fifty appends sends one message.
// A function given as an action or a key becomes a command of the mode.
//
// It is a string because it runs in a Worker made from a Blob, not in the
// agent's own module graph.

export const WORKER_PRELUDE = String.raw`
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
const pending = new Map();
const commands = new Map();
const logs = [];
let queue = [];
let nextId = 0;
let anonymous = 0;

console.log = (...parts) => {
  const line = parts.map((part) => typeof part === "string" ? part : JSON.stringify(part)).join(" ");
  logs.push(line);
  if (logs.length > 200) logs.shift();
  postMessage({ type: "log", line });
};

function flush() {
  if (queue.length === 0) return;
  const ops = queue;
  queue = [];
  postMessage({ type: "ops", ops });
}

function call(op, buffer, args) {
  return new Promise((resolve, reject) => {
    const id = ++nextId;
    pending.set(id, { resolve, reject });
    if (queue.length === 0) queueMicrotask(flush);
    // An argument left undefined is absent, not a value.
    const given = Object.fromEntries(Object.entries(args ?? {}).filter(([, value]) => value !== undefined));
    queue.push({ id, op, buffer, args: given });
  });
}

function report(where, error) {
  postMessage({ type: "error", where, error: String((error && error.stack) || error) });
}

/** A command's name, registering a function as an anonymous command. */
function commandName(command) {
  if (typeof command === "string") return command;
  if (typeof command !== "function") throw new Error("a command is a name or a function");
  const name = "fn:" + ++anonymous;
  commands.set(name, command);
  return name;
}

/** Props as the agent keeps them: functions become command names. */
function prepare(props) {
  if (props === undefined || props === null) return undefined;
  const out = { ...props };
  for (const key of Object.keys(out)) if (out[key] === undefined) delete out[key];
  if (out.action !== undefined) out.action = commandName(out.action);
  if (out.keys !== undefined) {
    out.keys = Object.fromEntries(Object.entries(out.keys).map(([key, command]) => [key, commandName(command)]));
  }
  return out;
}

function duration(value) {
  if (typeof value === "number") return value;
  const match = /^(\d+(?:\.\d+)?)\s*(ms|s|m|h)$/.exec(String(value).trim());
  if (!match) throw new Error("a duration is milliseconds or a string like 30s, 5m, 1h");
  return Number(match[1]) * { ms: 1, s: 1000, m: 60000, h: 3600000 }[match[2]];
}

function safely(where, fn) {
  return async (...args) => {
    try { await fn(...args); } catch (error) { report(where, error); }
  };
}

const buffers = new Map();
function bufferApi(name) {
  if (buffers.has(name)) return buffers.get(name);
  const b = (op, args) => call(op, name, args);
  const api = Object.freeze({
    name,
    text: () => b("text"),
    length: async () => (await b("text")).length,
    lines: async () => (await b("text")).split("\n"),
    line: (pos) => b("line", { pos }),
    find: (text) => b("find", { text }),
    insert: (at, text, props) => b("insert", { at, text, props: prepare(props) }),
    append: (text, props) => b("insert", { at: "end", text, props: prepare(props) }),
    replace: (from, to, text, props) => b("replace", { from, to, text, props: prepare(props) }),
    delete: (from, to) => b("replace", { from, to, text: "" }),
    set: (text, props) => b("set", { text, props: prepare(props) }),
    clear: () => b("set", { text: "" }),
    region: (regionName) => b("region", { name: regionName }),
    setRegion: (regionName, text, props) => b("setRegion", { name: regionName, text, props: prepare(props) }),
    removeRegion: (regionName) => b("removeRegion", { name: regionName }),
    spans: () => b("spans"),
    spanAt: (pos) => b("spanAt", { pos }),
    style: (from, to, props) => b("addSpan", { from, to, props: prepare(props) }),
    command: (commandNameText, fn) => { commands.set(commandNameText, fn); return api; },
    key: (key, command) => b("key", { key, command: commandName(command) }),
    title: (title) => b("meta", { title }),
    readOnly: (readOnly) => b("meta", { readOnly: readOnly !== false }),
    get: (key) => b("get", { key }),
    put: (key, value) => b("put", { key, value: value === undefined ? null : value }),
    show: () => b("show"),
    every: (ms, fn) => setInterval(safely("timer", fn), duration(ms)),
    after: (ms, fn) => setTimeout(safely("timer", fn), duration(ms)),
  });
  buffers.set(name, api);
  return api;
}

globalThis.agrt = Object.freeze({
  tools: () => call("agrt.tools", null, {}),
  tool: (name, args = {}, state) => call("agrt.tool", null, { name, args, state }),
});

const agent = Object.freeze({
  tool: (name, args) => call("agent.tool", null, { name, args: args ?? {} }),
  ask: (text) => call("agent.ask", null, { text }),
  image: (url) => call("agent.image", null, { url }),
  say: (text) => call("agent.say", null, { text }),
  prompt: (label, initial) => call("agent.prompt", null, { label, initial: initial ?? "" }),
  buffer: (name, options) => {
    call("open", name, options ?? {});
    return bufferApi(name);
  },
  buffers: () => call("buffers", null),
});

onmessage = async (event) => {
  const message = event.data;
  if (message.type === "results") {
    for (const result of message.results) {
      const waiting = pending.get(result.id);
      if (!waiting) continue;
      pending.delete(result.id);
      if (result.ok) waiting.resolve(result.value);
      else waiting.reject(new Error(result.error));
    }
    return;
  }
  if (message.type === "start") {
    const buf = bufferApi(message.buffer);
    try {
      const run = new AsyncFunction("buf", "agent", message.code);
      const value = await run(buf, agent);
      flush();
      postMessage({ type: "done", value: value === undefined ? null : JSON.parse(JSON.stringify(value)), logs });
    } catch (error) {
      flush();
      postMessage({ type: "failed", error: String((error && error.stack) || error), logs });
    }
    return;
  }
  if (message.type === "command") {
    const fn = commands.get(message.name);
    if (!fn) {
      postMessage({ type: "commandDone", id: message.id, error: "the mode has no command " + message.name });
      return;
    }
    try {
      await fn(message.context);
      flush();
      postMessage({ type: "commandDone", id: message.id });
    } catch (error) {
      flush();
      postMessage({ type: "commandDone", id: message.id, error: String((error && error.stack) || error) });
    }
  }
};
`;
