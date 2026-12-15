// A scripted user: it does what a person does in the browser on the
// authorization server's pages (sign in or sign up, then allow or deny), with
// fetch and a cookie jar, and returns the redirect back to the host. The tests
// and the smoke check use it in place of a browser.

import { z } from "zod";
import type { UserAgent } from "./oauth-client.ts";

const SignInResponse = z.object({ url: z.string().optional() });
/** What the sign-in, sign-up and consent pages post. */
interface OAuthPageBody {
  oauth_query: string;
  name?: string;
  email?: string;
  password?: string;
  accept?: boolean;
}

const ConsentResponse = z.object({ url: z.string() });

export interface HeadlessUserOptions {
  /** Allow on the consent page. Default true. */
  accept?: boolean;
  /** Create the account with this name, instead of signing in. */
  signUpAs?: string;
}

/** A UserAgent that signs in (or signs up) as one user and allows or denies consent. */
export function headlessUser(
  email: string,
  password: string,
  opts: HeadlessUserOptions = {},
): UserAgent {
  // Kept across sign-ins, as a browser keeps each bank's session cookie.
  const jars = new Map<string, Map<string, string>>();
  let signedUp = false;
  return async (authorizationUrl) => {
    const origin = new URL(authorizationUrl).origin;
    const cookies = jars.get(origin) ?? new Map<string, string>();
    jars.set(origin, cookies);
    const send = async (url: string, init: RequestInit = {}) => {
      const headers = new Headers(init.headers);
      if (cookies.size > 0) {
        headers.set(
          "cookie",
          [...cookies].map(([k, v]) => `${k}=${v}`).join("; "),
        );
      }
      const response = await fetch(url, {
        ...init,
        headers,
        redirect: "manual",
      });
      for (const line of response.headers.getSetCookie()) {
        const [pair = ""] = line.split(";");
        const eq = pair.indexOf("=");
        cookies.set(pair.slice(0, eq), pair.slice(eq + 1));
      }
      return response;
    };
    const post = (url: string, body: OAuthPageBody) =>
      send(url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: new URL(url).origin,
        },
        body: JSON.stringify(body),
      });

    // The authorize endpoint sends a signed-out user to the login page, and a
    // signed-in one straight to consent.
    const start = await send(authorizationUrl);
    let next = new URL(location(start), authorizationUrl);
    if (next.pathname === "/sign-in") {
      const login = next;
      const body: OAuthPageBody = {
        email,
        password,
        oauth_query: login.search.slice(1),
      };
      let endpoint = "/api/auth/sign-in/email";
      if (opts.signUpAs !== undefined && !signedUp) {
        endpoint = "/api/auth/sign-up/email";
        body.name = opts.signUpAs;
        signedUp = true;
      }
      const signIn = await post(new URL(endpoint, login).href, body);
      if (!signIn.ok) {
        throw new Error(`${endpoint} failed: ${signIn.status}`);
      }
      const url = SignInResponse.parse(await signIn.json()).url;
      if (url === undefined)
        throw new Error("sign-in did not continue the flow");
      next = new URL(url, login);
    }
    if (next.pathname !== "/consent") return next.href;

    const decided = await post(new URL("/api/auth/oauth2/consent", next).href, {
      accept: opts.accept ?? true,
      oauth_query: next.search.slice(1),
    });
    if (!decided.ok) {
      throw new Error(
        `consent failed: ${decided.status} ${await decided.text()}`,
      );
    }
    return ConsentResponse.parse(await decided.json()).url;
  };
}

/** The Location header of a redirect, or an error. */
function location(response: Response): string {
  const value = response.headers.get("location");
  if (value === null) {
    throw new Error(`expected a redirect, got ${response.status}`);
  }
  return value;
}
