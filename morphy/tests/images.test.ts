// Preparing a change's images: new images are fetched together, the record
// of published images is left to the caller, an <img> reads its session
// file, and URLs stay in data-src. The published images come from the log.

import { describe, expect, test } from "bun:test";
import type { AgentEvent } from "@portal-protocol/core/v1";
import {
  type ImageFetcher,
  pageImages,
  prepareImages,
  publishedImages,
  widestOf,
} from "../src/images.ts";

const JPEG = { "content-type": "image/jpeg" };

describe("images in a change", () => {
  test("new images are fetched at the same time", async () => {
    let started = 0;
    let release: () => void = () => {};
    const allStarted = new Promise<void>((resolve) => {
      release = resolve;
    });
    // Each fetch waits until all three have started: one at a time would
    // never finish, and the timeout below would fail them.
    const fetcher: ImageFetcher = async () => {
      started += 1;
      if (started === 3) release();
      const waited = await Promise.race([
        allStarted.then(() => true),
        Bun.sleep(2_000).then(() => false),
      ]);
      return waited
        ? new Response(new Uint8Array([1, 2, 3]), { headers: JPEG })
        : new Response("timed out", { status: 504 });
    };
    const html = ["a", "b", "c"]
      .map((name) => `<img src="https://img.test/${name}.jpg" alt="">`)
      .join("");
    const prepared = await prepareImages(
      [
        {
          op: "screen",
          title: "T",
          pattern: "gallery",
          mood: "default",
          layout: "column",
          html,
        },
      ],
      new Map(),
      fetcher,
    );
    expect(prepared.failed).toEqual([]);
    expect(prepared.files).toHaveLength(3);
  });

  test("leaves the published images alone, reads the file, and keeps the URL in data-src", async () => {
    const published = new Map<string, string>();
    const fetcher: ImageFetcher = async () =>
      new Response(new Uint8Array([1]), { headers: JPEG });
    const prepared = await prepareImages(
      [{ op: "fill", target: "x", html: '<img src="https://img.test/a.jpg">' }],
      published,
      fetcher,
    );
    // The caller records them once they are published.
    expect(published.size).toBe(0);
    const file = prepared.files[0];
    expect(file?.path).toMatch(/^images\/[0-9a-f]{16}\.jpg$/);
    expect(file?.mimeType).toBe("image/jpeg");
    const op = prepared.ops[0];
    const html = op && "html" in op ? op.html : "";
    expect(html).toContain('data-src="https://img.test/a.jpg"');
    expect(html).toContain(`src="files/${file?.path}"`);
  });

  test("an image already published is not fetched again", async () => {
    let fetched = 0;
    const fetcher: ImageFetcher = async () => {
      fetched += 1;
      return new Response(new Uint8Array([1]), { headers: JPEG });
    };
    const ops = [
      {
        op: "fill" as const,
        target: "x",
        html: '<img src="https://img.test/a.jpg">',
      },
    ];
    const first = await prepareImages(ops, new Map(), fetcher);
    const file = first.files[0];
    if (!file) throw new Error("no file");
    const again = await prepareImages(
      ops,
      new Map([[file.id, file.path]]),
      fetcher,
    );
    expect(fetched).toBe(1);
    expect(again.files).toEqual([]);
    const op = again.ops[0];
    expect(op && "html" in op ? op.html : "").toContain(
      `src="files/${file.path}"`,
    );
  });

  test("an image type a scene host does not serve is refused", async () => {
    const fetcher: ImageFetcher = async () =>
      new Response(new Uint8Array([1]), {
        headers: { "content-type": "image/tiff" },
      });
    const prepared = await prepareImages(
      [{ op: "fill", target: "x", html: '<img src="https://img.test/a.tif">' }],
      new Map(),
      fetcher,
    );
    expect(prepared.files).toEqual([]);
    expect(prepared.failed).toEqual([
      "https://img.test/a.tif (image/tiff is not shown)",
    ]);
  });

  test("an image body that never ends is cut off at the size limit", async () => {
    let pulled = 0;
    let cancelled = false;
    const chunk = new Uint8Array(64 * 1024);
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled += chunk.byteLength;
        controller.enqueue(chunk);
      },
      cancel() {
        cancelled = true;
      },
    });
    const fetcher: ImageFetcher = async () =>
      new Response(body, { headers: JPEG });
    const prepared = await prepareImages(
      [{ op: "fill", target: "x", html: '<img src="https://img.test/a.jpg">' }],
      new Map(),
      fetcher,
    );
    expect(prepared.files).toEqual([]);
    expect(prepared.failed).toEqual([
      "https://img.test/a.jpg (over 1500000 bytes, too large)",
    ]);
    // The read stops near the 1.5 MB limit and the stream is cancelled.
    expect(pulled).toBeLessThan(2_000_000);
    expect(cancelled).toBe(true);
  });

  test("the published images are the agent's current files under images/", () => {
    let sequence = 0;
    const event = (
      payload: AgentEvent["payload"],
      kind: "agent" | "user" = "agent",
    ): AgentEvent => ({
      sessionId: "s",
      sequence: ++sequence,
      payload,
      sender: { kind },
    });
    const added = (path: string, kind?: "agent" | "user") =>
      event(
        {
          type: "fileAdded",
          path,
          sha256: "a".repeat(64),
          size: 1,
          mimeType: "image/png",
        },
        kind,
      );
    const log = [
      added("images/aaaa.png"),
      added("images/bbbb.png"),
      event({ type: "fileRemoved", path: "images/bbbb.png" }),
      added("renders/cccc.png"),
      added("images/dddd.png", "user"),
    ];
    expect([...publishedImages(log)]).toEqual([["aaaa", "images/aaaa.png"]]);
  });

  test("page_images takes a page's own images: shared, product data, then large ones", async () => {
    const page = `<html><head>
      <title>Level.2 Commuter E-Bike</title>
      <meta property="og:image" content="https://cdn.shop.test/level2-hero.jpg">
      <script type="application/ld+json">{"@type":"Product","name":"Level.2","image":["/images/level2-side.jpg",{"url":"https://cdn.shop.test/level2-hero.jpg"}]}</script>
    </head><body>
      <img src="/assets/logo.svg" alt="Shop">
      <img src="/pixel.gif" width="1" alt="">
      <img src="/thumbs/small.jpg" width="120" alt="thumb">
      <img srcset="/images/level2-front-400.jpg 400w, /images/level2-front-1200.jpg 1200w" alt="Level.2 from the front">
    </body></html>`;
    const fetcher: ImageFetcher = async (url) => {
      const response = new Response(page, {
        headers: { "content-type": "text/html" },
      });
      Object.defineProperty(response, "url", { value: url });
      return response;
    };
    const found = await pageImages(
      "https://www.shop.test/products/level-2",
      fetcher,
    );
    expect(found.map((image) => image.url)).toEqual([
      "https://cdn.shop.test/level2-hero.jpg",
      "https://www.shop.test/images/level2-side.jpg",
      "https://www.shop.test/images/level2-front-1200.jpg",
    ]);
    expect(found[0]?.credit).toBe("Image: shop.test");
    expect(found[2]?.alt).toBe("Level.2 from the front");
  });

  test("srcset: the widest image, also with commas in its address", () => {
    expect(widestOf("/a-400.jpg 400w, /a-1200.jpg 1200w")).toBe("/a-1200.jpg");
    expect(widestOf("/big.jpg 1600w, /small.jpg 320w")).toBe("/big.jpg");
    expect(widestOf("/a.jpg 1x, /a@2x.jpg 2x")).toBe("/a@2x.jpg");
    expect(widestOf("/one.jpg")).toBe("/one.jpg");
    expect(
      widestOf(
        "https://cdn.test/x/w_400,h_300/a.jpg 400w, https://cdn.test/x/w_800,h_600/a.jpg 800w",
      ),
    ).toBe("https://cdn.test/x/w_800,h_600/a.jpg");
    expect(widestOf("  /a.jpg   300w ,\n  /b.jpg 900w  ")).toBe("/b.jpg");
    expect(widestOf("/a.jpg 1.5x, /b.jpg 1x")).toBe("/a.jpg");
    expect(widestOf("/a.jpg, /b.jpg 2x")).toBe("/b.jpg");
    expect(widestOf("/a.jpg 500w, /b.jpg 500w")).toBe("/a.jpg");
    expect(widestOf("/a.jpg 500w,")).toBe("/a.jpg");
    expect(widestOf("")).toBeUndefined();
  });

  test("srcset: a long, malformed srcset takes linear time", () => {
    // Each comma here is not followed by a space, so it does not end a
    // candidate. A regex that tries each position again was quadratic on
    // this: 18 s at this length.
    const malformed = `${"a,".repeat(16_000)}a x`;
    const start = performance.now();
    expect(widestOf(malformed)).toBe(`${"a,".repeat(16_000)}a`);
    expect(widestOf(`${"a".repeat(32_000)} b`)).toBe("a".repeat(32_000));
    expect(performance.now() - start).toBeLessThan(200);
    // Longer than a real srcset: left out.
    expect(widestOf(`/a.jpg 1x,${" ".repeat(40_000)}`)).toBeUndefined();
  });

  test("page_images reads at most 4 MiB of a page", async () => {
    let pulled = 0;
    const chunk = new TextEncoder().encode(`<p>${"x".repeat(65_000)}</p>`);
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(
          new TextEncoder().encode(
            '<html><head><meta property="og:image" content="https://shop.test/hero.jpg"></head><body>',
          ),
        );
      },
      pull(controller) {
        pulled += chunk.byteLength;
        controller.enqueue(chunk);
      },
    });
    const fetcher: ImageFetcher = async () =>
      new Response(body, { headers: { "content-type": "text/html" } });
    const found = await pageImages("https://shop.test/p", fetcher);
    expect(found.map((image) => image.url)).toEqual([
      "https://shop.test/hero.jpg",
    ]);
    // The page never ends; the read stops near the limit.
    expect(pulled).toBeLessThan(5 * 1024 * 1024);
  });
});
