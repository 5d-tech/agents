// The browser the dev checks drive: $CHROME_PATH when set, otherwise the
// Chrome installed on this machine (playwright-core finds it on macOS, Linux
// and Windows). playwright-core downloads no browser of its own. The sandbox
// is on: Playwright turns it off by default.
import { type Browser, chromium } from "playwright-core";

export function launchChrome(): Promise<Browser> {
  const executablePath = process.env.CHROME_PATH;
  return chromium.launch({
    chromiumSandbox: true,
    ...(executablePath ? { executablePath } : { channel: "chrome" }),
  });
}
