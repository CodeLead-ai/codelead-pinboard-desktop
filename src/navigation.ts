/**
 * Where the window may go. It shows the app's own board server and nothing else:
 *
 * - `stay`: the app's own origin (`http://127.0.0.1:<port>`), the page and its links to itself
 *   (`?card=42`);
 * - `external`: handed to the system, never loaded in the window: a web or mail address
 *   (`http:`, `https:`, `mailto:`), and the page's own links to a card's file in the editor
 *   (`vscode://file/<path>:<line>`, made by the server's `vscodeHref`; a browser hands them to the
 *   system too);
 * - `drop`: anything else (`file:`, `javascript:`, `data:`, another `vscode:` address, an address
 *   that does not parse): nothing happens.
 */
export type Navigation = "stay" | "external" | "drop";

const EXTERNAL = new Set(["http:", "https:", "mailto:"]);

function parse(target: string): URL | undefined {
  try {
    return new URL(target);
  } catch {
    return undefined;
  }
}

/** The origin of the board server the window shows (`http://127.0.0.1:7414`); undefined when no board is open. */
export function originOf(url: string): string | undefined {
  const parsed = parse(url);
  return parsed && (parsed.protocol === "http:" || parsed.protocol === "https:") ? parsed.origin : undefined;
}

export function navigationOf(target: string, appOrigin: string | undefined): Navigation {
  const url = parse(target);
  if (!url) return "drop";
  if (appOrigin !== undefined && (url.protocol === "http:" || url.protocol === "https:") && url.origin === appOrigin) return "stay";
  if (EXTERNAL.has(url.protocol)) return "external";
  // The page's editor links only: `vscode://file/…`. Another vscode: address can run an extension's command.
  if (url.protocol === "vscode:" && url.host === "file" && url.pathname.length > 1) return "external";
  return "drop";
}

/** The network's schemes: a request on one of them leaves the window only for the app's own origin. */
const NETWORK = new Set(["http:", "https:", "ws:", "wss:", "ftp:"]);

/**
 * Whether the window's session lets a request go out: on the network only to the app's own origin
 * (the page's files, its API, its event stream). The page's content security policy already allows
 * nothing else; this holds even for what the policy does not cover. Non-network schemes (`data:`,
 * `blob:`, the developer tools' own) stay with the browser's own rules.
 */
export function requestAllowed(target: string, appOrigin: string | undefined): boolean {
  const url = parse(target);
  if (!url) return false;
  if (url.protocol === "file:") return false;
  if (!NETWORK.has(url.protocol)) return true;
  if (appOrigin === undefined) return false;
  const app = new URL(appOrigin);
  const same = url.hostname === app.hostname && url.port === app.port;
  return same && (url.protocol === app.protocol || url.protocol === (app.protocol === "https:" ? "wss:" : "ws:"));
}
