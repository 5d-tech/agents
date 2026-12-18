// A tiny stand-in for Openverse's image API: a search that returns `results`
// and a thumbnail endpoint that serves a real 600×400 JPEG.

import jpeg from "jpeg-js";

export type FakeResult = {
  id: string;
  title: string;
  tags?: string[];
  source?: string;
  license?: string;
  width?: number;
  height?: number;
};

/** A busy 600×400 JPEG (noise and stripes), like a real photo to shrink. */
export function sampleJpeg(): Uint8Array<ArrayBuffer> {
  const w = 600;
  const h = 400;
  const data = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    const x = i % w;
    data[i * 4] = (128 + 100 * Math.sin(x / 23) + Math.random() * 16) & 255;
    data[i * 4 + 1] =
      (128 + 90 * Math.cos(i / w / 17) + Math.random() * 16) & 255;
    data[i * 4 + 2] =
      (90 + ((x * Math.floor(i / w)) % 50) + Math.random() * 16) & 255;
    data[i * 4 + 3] = 255;
  }
  return new Uint8Array(jpeg.encode({ data, width: w, height: h }, 90).data);
}

export function startFakeOpenverse(
  results: FakeResult[] | ((q: string) => FakeResult[]),
  opts: { status?: number } = {},
) {
  const thumb = sampleJpeg();
  const searches: string[] = [];
  const server = Bun.serve({
    port: 0,
    fetch(request) {
      const url = new URL(request.url);
      if (url.pathname === "/v1/images/") {
        const q = url.searchParams.get("q") ?? "";
        searches.push(q);
        if (opts.status) return new Response(null, { status: opts.status });
        const list = Array.isArray(results) ? results : results(q);
        return Response.json({
          results: list.map((r) => ({
            id: r.id,
            title: r.title,
            creator: "A. Cook",
            license: r.license ?? "by",
            license_version: "2.0",
            foreign_landing_url: `https://example.com/photo/${r.id}`,
            source: r.source ?? "flickr",
            width: r.width ?? 1024,
            height: r.height ?? 683,
            mature: false,
            tags: (r.tags ?? []).map((name) => ({ name })),
          })),
        });
      }
      if (/^\/v1\/images\/[^/]+\/thumb\/$/.test(url.pathname))
        return new Response(thumb, {
          headers: { "content-type": "image/jpeg" },
        });
      return new Response(null, { status: 404 });
    },
  });
  return {
    url: `http://127.0.0.1:${server.port}/v1`,
    searches,
    stop: () => server.stop(true),
  };
}
