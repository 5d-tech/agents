// Whether anyone is there to see the opening. A session can start before its
// page has loaded: `aex run` starts it as soon as the agent is up, and the
// browser opens after, where Agency first asks the person to connect. What's
// said by then is all on screen at once when they do, and the scene right
// after it. So there the opening waits for someone to open the session's
// event stream: a browser, or a second reader (a chat in the terminal; the
// first is aex itself, which keeps the log).
//
// On a host that relays sessions (Agency), the agent only ever sees the
// host's own stream, never the page's, so there's nothing to wait for: the
// host starts the session from a page that's already open.

/** Where `aex run` unpacks an agent in its guest (cli/src/cli/run.ts). */
const AEX_GUEST = "/var/tmp/aex/";

/** The longest the opening waits: time to find the Connect button, or a run
 * that nobody opens. */
const LONGEST_MS = 120_000;

export class Watching {
  private readonly watched = new Set<string>();
  /** Sessions with one reader that isn't a browser. */
  private readonly read = new Set<string>();
  private readonly waiting = new Map<string, Set<() => void>>();

  /** `local`: the agent runs under `aex run`. */
  constructor(
    private readonly local: boolean,
    private readonly longestMs = LONGEST_MS,
  ) {}

  /** For an agent whose bundle is at `root`. */
  static at(root: string): Watching {
    return new Watching(root.startsWith(AEX_GUEST));
  }

  /** Notes a request: whether it's someone opening a session's event stream
   * (only a browser sends `Origin`). */
  saw(request: Request): void {
    if (!this.local || request.method !== "GET") return;
    const id = /\/sessions\/([^/]+)\/events$/.exec(
      new URL(request.url).pathname,
    )?.[1];
    if (!id) return;
    const session = decodeURIComponent(id);
    if (!request.headers.has("origin") && !this.read.has(session)) {
      this.read.add(session);
      return;
    }
    this.watched.add(session);
    for (const go of this.waiting.get(session) ?? []) go();
    this.waiting.delete(session);
  }

  /** Resolves once the session has a page watching it, or after the longest
   * wait; at once when the agent can't tell. */
  async page(sessionId: string): Promise<void> {
    if (!this.local || this.watched.has(sessionId)) return;
    await new Promise<void>((done) => {
      const waiting = this.waiting.get(sessionId) ?? new Set();
      waiting.add(done);
      this.waiting.set(sessionId, waiting);
      setTimeout(done, this.longestMs).unref();
    });
  }
}
