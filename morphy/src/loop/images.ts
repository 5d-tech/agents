// Image search as a scene-loop module: two tools for the model, with no
// state. The work is Morphy's ../images.ts. Fetching and publishing the
// images a screen shows is not here: the canvas does it as part of a
// drawing, with the same library.

import { defineModule } from "@5d-tech/scene-loop";
import { Type } from "typebox";
import { findImages, type ImageFetcher, pageImages } from "../images.ts";

/** Photos per query when the model does not say. */
const PER_QUERY = 6;

export function images(options: { fetcher?: ImageFetcher } = {}) {
  return defineModule({
    name: "images",
    state: { app: { load: () => undefined } },
    events: (on) => ({
      find: on({
        description:
          "Search openly licensed photos, several subjects at once: one query per subject. Returns each photo's url and credit; pass them to the designer exactly.",
        args: Type.Object({
          queries: Type.Array(Type.String({ minLength: 1 }), {
            minItems: 1,
            maxItems: 8,
          }),
          count: Type.Optional(Type.Integer({ minimum: 1, maximum: 20 })),
        }),
        run: async ({ args }) => {
          const found = await Promise.all(
            args.queries.map(async (query) => {
              try {
                return {
                  query,
                  images: await findImages(
                    query,
                    args.count ?? PER_QUERY,
                    options.fetcher,
                  ),
                };
              } catch (error) {
                return {
                  query,
                  error: error instanceof Error ? error.message : String(error),
                };
              }
            }),
          );
          return JSON.parse(JSON.stringify(found));
        },
      }),
      page: on({
        description:
          "The images on one web page (its main image and large photos): for a specific product, place or person, use its own page. Returns each image's url and credit.",
        args: Type.Object({ url: Type.String({ pattern: "^https://" }) }),
        run: async ({ args }) =>
          JSON.parse(
            JSON.stringify(await pageImages(args.url, options.fetcher)),
          ),
      }),
    }),
    model: { tools: ["find", "page"] },
  });
}
