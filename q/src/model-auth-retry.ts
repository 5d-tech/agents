// One resend when the model service refuses Q's credentials before it has accepted anything. The refusal (HTTP 401/403) comes back before any output and spends no tokens; an
// identical resend was accepted in two real chats (70-98 ms failures, no tokens). Exactly one retry, never once the service has answered a request with success (a stream that
// later breaks may already have been billed), and never after the caller's signal aborted. The retry is the same request, so a retried call is still one request in Q's usage.
import {
  type ModelFetcher,
  modelFaultMessage,
} from "../vendor/axe-kit/model.ts";

export const CREDENTIALS_REFUSED = modelFaultMessage(401);
export const MODEL_AUTH_RETRY_MS = 300;

export interface AuthRetryOptions {
  signal?: AbortSignal;
  delayMs?: number;
  fetcher?: ModelFetcher;
  /** Called once when the resend happens. */
  onRetry?: () => void;
}

/** Runs `send` with a fetcher that notes whether any response was accepted; resends once on a refused-credentials fault when none was. */
export async function retryOnRefusedCredentials<T>(
  send: (fetcher: ModelFetcher) => Promise<T>,
  options: AuthRetryOptions = {},
): Promise<T> {
  const base: ModelFetcher =
    options.fetcher ?? ((url, init) => fetch(url, init));
  let accepted = false;
  const watching: ModelFetcher = async (url, init) => {
    const response = await base(url, init);
    if (response.ok) accepted = true;
    return response;
  };
  try {
    return await send(watching);
  } catch (error) {
    if (
      !(error instanceof Error) ||
      error.message !== CREDENTIALS_REFUSED ||
      accepted ||
      options.signal?.aborted
    )
      throw error;
    options.onRetry?.();
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, options.delayMs ?? MODEL_AUTH_RETRY_MS);
      options.signal?.addEventListener(
        "abort",
        () => {
          clearTimeout(timer);
          resolve();
        },
        { once: true },
      );
    });
    options.signal?.throwIfAborted();
    return await send(watching);
  }
}
