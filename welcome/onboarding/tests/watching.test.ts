// When the opening waits for a page (watching.ts).

import { expect, test } from "bun:test";
import { Watching } from "../watching.ts";

const stream = (id: string, headers: Record<string, string> = {}) =>
  new Request(`http://localhost:8082/sessions/${id}/events?after=0`, {
    headers,
  });
const BROWSER = { origin: "https://app.agency" };

/** Whether a wait is over, a moment later. */
async function over(wait: Promise<void>): Promise<boolean> {
  return Promise.race([wait.then(() => true), Bun.sleep(20).then(() => false)]);
}

test("under aex, it waits for a browser to open the session's stream", async () => {
  const w = Watching.at("/var/tmp/aex/bundle");
  const wait = w.page("s1");
  w.saw(stream("s1")); // aex's own copy of the log
  w.saw(stream("s2", BROWSER)); // another session's page
  expect(await over(wait)).toBe(false);
  w.saw(stream("s1", BROWSER));
  expect(await over(wait)).toBe(true);
  expect(await over(w.page("s1"))).toBe(true);
});

test("a chat in the terminal, the second reader, counts too", async () => {
  const w = Watching.at("/var/tmp/aex/bundle");
  const wait = w.page("s1");
  w.saw(stream("s1"));
  expect(await over(wait)).toBe(false);
  w.saw(stream("s1"));
  expect(await over(wait)).toBe(true);
});

test("with no page, it goes on after the longest wait", async () => {
  const w = new Watching(true, 5);
  expect(await over(w.page("s1"))).toBe(true);
});

test("on a host that relays, it never waits", async () => {
  expect(await over(Watching.at("/root/silver/bundle").page("s1"))).toBe(true);
});
