import { describe, expect, it } from "vitest";
import { navigationOf, originOf, requestAllowed } from "../src/navigation.js";

const APP = "http://127.0.0.1:7414";

describe("where the window may go", () => {
  it("stays on the app's own origin: the page, its links to itself, its API", () => {
    expect(navigationOf("http://127.0.0.1:7414/", APP)).toBe("stay");
    expect(navigationOf("http://127.0.0.1:7414/?card=42&project=api", APP)).toBe("stay");
    expect(navigationOf("http://127.0.0.1:7414/api/board", APP)).toBe("stay");
  });

  it("hands a web or mail address to the system, another port and localhost included", () => {
    expect(navigationOf("https://example.com/docs", APP)).toBe("external");
    expect(navigationOf("http://example.com/", APP)).toBe("external");
    expect(navigationOf("mailto:robin@example.com", APP)).toBe("external");
    expect(navigationOf("http://127.0.0.1:8080/", APP)).toBe("external");
    expect(navigationOf("http://localhost:7414/", APP)).toBe("external");
    expect(navigationOf("https://127.0.0.1:7414/", APP)).toBe("external");
  });

  it("hands the page's editor links to the system, and no other vscode: address", () => {
    expect(navigationOf("vscode://file/home/robin/my-app/docs/plan.md:3", APP)).toBe("external");
    expect(navigationOf("vscode://file/C:/work/my-app/src/app.ts:10", APP)).toBe("external");
    expect(navigationOf("vscode://some.extension/run?command=x", APP)).toBe("drop");
    expect(navigationOf("vscode://file", APP)).toBe("drop");
  });

  it("drops everything else", () => {
    for (const target of ["file:///etc/hosts", "javascript:alert(1)", "data:text/html,<p>hi</p>", "about:blank", "ms-settings:privacy", "ftp://example.com/", "not a url", ""]) {
      expect(navigationOf(target, APP), target).toBe("drop");
    }
  });

  it("with no board open, nothing stays: a web address still goes to the system", () => {
    expect(navigationOf("http://127.0.0.1:7414/", undefined)).toBe("external");
    expect(navigationOf("file:///etc/hosts", undefined)).toBe("drop");
  });

  it("reads the origin of the server's address", () => {
    expect(originOf("http://127.0.0.1:51234/")).toBe("http://127.0.0.1:51234");
    expect(originOf("file:///x")).toBeUndefined();
  });
});

describe("what the window's session lets out", () => {
  it("lets the page reach its own origin only, over http and its stream", () => {
    expect(requestAllowed("http://127.0.0.1:7414/assets/index.js", APP)).toBe(true);
    expect(requestAllowed("http://127.0.0.1:7414/api/stream?since=3", APP)).toBe(true);
    expect(requestAllowed("ws://127.0.0.1:7414/", APP)).toBe(true);
    expect(requestAllowed("http://127.0.0.1:7415/", APP)).toBe(false);
    expect(requestAllowed("http://localhost:7414/", APP)).toBe(false);
    expect(requestAllowed("https://127.0.0.1:7414/", APP)).toBe(false);
    expect(requestAllowed("https://example.com/pixel.png", APP)).toBe(false);
    expect(requestAllowed("wss://example.com/", APP)).toBe(false);
    expect(requestAllowed("ftp://example.com/", APP)).toBe(false);
  });

  it("refuses every network request when no board is open, and files always", () => {
    expect(requestAllowed("http://127.0.0.1:7414/", undefined)).toBe(false);
    expect(requestAllowed("file:///etc/hosts", APP)).toBe(false);
  });

  it("leaves what is not the network to the browser's own rules", () => {
    expect(requestAllowed("data:font/woff2;base64,AAAA", APP)).toBe(true);
    expect(requestAllowed("blob:http://127.0.0.1:7414/0f1e", APP)).toBe(true);
    expect(requestAllowed("devtools://devtools/bundled/inspector.html", APP)).toBe(true);
    expect(requestAllowed("::", APP)).toBe(false);
  });
});
