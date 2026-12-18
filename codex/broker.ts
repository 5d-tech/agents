// Gives Codex a private Responses endpoint backed by the axe model broker.
import { randomUUID } from "node:crypto";
import { parseJsonObjectText } from "@portal-protocol/core/v1";
import { chatRequest, responseEvents } from "./responses";

const KEY_ENV = "CODEX_AXE_PROXY_KEY";

/** Creates an OpenAI-style error without relaying credentials or request content. */
function errorResponse(status: number, message: string): Response {
  return Response.json(
    { error: { message, type: "invalid_request_error" } },
    { status },
  );
}

/** Runs a loopback proxy and constructs the Codex provider override. */
export function startBroker(
  baseUrl: string,
  bearer: string | undefined,
  model: string,
) {
  const url = new URL(baseUrl);
  if (
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  )
    throw new Error("TOKENS_URL must be an HTTP(S) broker base URL");
  const upstream = `${url.href.replace(/\/$/, "")}/chat/completions`;
  const key = randomUUID();
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    idleTimeout: 0,
    async fetch(request) {
      if (request.headers.get("authorization") !== `Bearer ${key}`)
        return errorResponse(401, "Invalid local Codex provider credential");
      if (
        request.method !== "POST" ||
        new URL(request.url).pathname !== "/responses"
      )
        return errorResponse(404, "Unknown model route");

      let translated: ReturnType<typeof chatRequest>;
      try {
        const input = parseJsonObjectText(await request.text());
        if (!input) return errorResponse(400, "Invalid Responses request");
        translated = chatRequest(input, model);
      } catch {
        return errorResponse(
          400,
          "The axe model adapter supports text and tool calls",
        );
      }
      const abort = new AbortController();
      const headers = new Headers({ "content-type": "application/json" });
      if (bearer) headers.set("authorization", `Bearer ${bearer}`);
      let response: Response;
      try {
        response = await fetch(upstream, {
          method: "POST",
          headers,
          body: JSON.stringify(translated.body),
          redirect: "error",
          signal: AbortSignal.any([abort.signal, request.signal]),
        });
      } catch {
        return errorResponse(502, "Could not reach the axe model broker");
      }
      if (!response.ok || !response.body) {
        await response.body?.cancel();
        return errorResponse(
          response.ok ? 502 : response.status,
          "The axe model broker refused the request",
        );
      }
      const events = responseEvents(response.body, translated.tools);
      const encoder = new TextEncoder();
      const stream = new ReadableStream<Uint8Array>({
        async pull(controller) {
          try {
            const frame = await events.next();
            if (frame.done) controller.close();
            else
              controller.enqueue(
                encoder.encode(`data: ${JSON.stringify(frame.value)}\n\n`),
              );
          } catch {
            if (abort.signal.aborted || request.signal.aborted) return;
            controller.enqueue(
              encoder.encode(
                'data: {"type":"error","code":"server_error","message":"The axe model stream failed"}\n\n',
              ),
            );
            controller.close();
          }
        },
        async cancel() {
          abort.abort();
          await events.return(undefined);
        },
      });
      return new Response(stream, {
        headers: { "content-type": "text/event-stream" },
      });
    },
  });
  return {
    args: [
      "-c",
      'model="default"',
      "-c",
      'model_provider="axe"',
      "-c",
      'model_providers.axe.name="axe"',
      "-c",
      `model_providers.axe.base_url=${JSON.stringify(server.url.origin)}`,
      "-c",
      `model_providers.axe.env_key="${KEY_ENV}"`,
      "-c",
      'model_providers.axe.wire_api="responses"',
      "-c",
      'web_search="disabled"',
      "-c",
      `shell_environment_policy.exclude=["${KEY_ENV}"]`,
    ],
    env: { [KEY_ENV]: key },
    stop: () => server.stop(true),
  };
}
