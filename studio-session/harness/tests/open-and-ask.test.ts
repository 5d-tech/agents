// Covers two turn-shape rules of the studio's tools:
// - questionToSay (tools.ts): ask_choice posts its `question` to the chat
//   only when the reply that called it hasn't already asked. Accepts: no
//   reply yet, a reply that only introduces the buttons. Rejects (posts
//   nothing): a reply that ends with the same question, or with any question
//   (the reworded case). The answer bar shows the question either way.
// - Research.finished (research.ts): open_studio waits on it, so the studio
//   opens only once the artist research is done. Real: the Research class and
//   its job map. Faked: the research run itself (a subclass whose run resolves
//   when the test says), so no model or web call happens.
import { describe, expect, test } from "bun:test";
import { Models } from "../src/models.ts";
import { Research, type Researched } from "../src/research.ts";
import { questionToSay } from "../src/tools.ts";

describe("ask_choice posts its question only once", () => {
  test("with no reply written yet, the question is posted", () => {
    expect(questionToSay("Which one do you want?", "")).toBe(
      "Which one do you want?",
    );
  });

  test("a reply that only introduces the buttons still gets the question", () => {
    expect(questionToSay("Which vibe?", "Here are three directions:")).toBe(
      "Which vibe?",
    );
  });

  test("a reply ending with the same question gets nothing more", () => {
    expect(
      questionToSay("Which one?", "Bluegrass, love it.\n\nWhich one?"),
    ).toBe("");
  });

  // Regression (probe screenshot, 2026-11-16): the model wrote its whole
  // message, then passed a reworded copy as `question`; both were shown.
  test("a reply ending in a reworded question gets nothing more", () => {
    const written =
      "Bluegrass, love it. Here are three directions, each from a different era:\n- Bill Monroe\n\nWhich one do you want to make a beat with?";
    const question =
      "Bluegrass, love it. Here are three directions from different eras:\n- Bill Monroe\n\nWhich one do you want to make a beat with? You can also name someone else.";
    expect(questionToSay(question, written)).toBe("");
  });

  test("an empty question posts nothing", () => {
    expect(questionToSay("   ", "")).toBe("");
  });
});

/** A Research whose run waits for the test to finish it, with no model. */
class HeldResearch extends Research {
  release: (r: Researched) => void = () => {};
  constructor() {
    super(new Models({}, {}), undefined, "/nonexistent", async () => "");
  }
  protected override run(artist: string, slug: string): Promise<Researched> {
    return new Promise((r) => (this.release = r)).then(() => ({
      artist,
      slug,
      markdown: "# profile",
    }));
  }
}

describe("the studio waits for the artist research", () => {
  test("with no research started, the wait ends at once", async () => {
    expect(await new HeldResearch().finished("chat-a", 10_000)).toBe(true);
  });

  test("the wait ends when the research finishes, not before", async () => {
    const r = new HeldResearch();
    r.start("chat-b", "Bill Monroe");
    let ended = false;
    const wait = r.finished("chat-b", 10_000).then((v) => {
      ended = true;
      return v;
    });
    await Bun.sleep(20);
    expect(ended).toBe(false);
    r.release({ artist: "Bill Monroe", slug: "bill-monroe", markdown: "" });
    expect(await wait).toBe(true);
    expect(r.note("chat-b")).toContain("# profile");
  });

  test("a research that never finishes gives up after the wait", async () => {
    const r = new HeldResearch();
    r.start("chat-c", "Earl Scruggs");
    expect(await r.finished("chat-c", 20)).toBe(false);
  });
});
