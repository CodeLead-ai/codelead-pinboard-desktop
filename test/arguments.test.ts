import path from "node:path";
import { describe, expect, it } from "vitest";
import { folderFromArgv } from "../src/arguments.js";

const cwd = path.resolve("/work/here");

describe("the folder the app was started with", () => {
  it("from its sources: the word after the app's own folder", () => {
    expect(folderFromArgv(["/x/electron", ".", "/boards/one"], true, cwd)).toBe(path.resolve("/boards/one"));
    expect(folderFromArgv(["/x/electron", "--inspect=0", "--remote-debugging-port=0", "/app", "/boards/one"], true, cwd)).toBe(path.resolve("/boards/one"));
    expect(folderFromArgv(["/x/electron", "."], true, cwd)).toBeUndefined();
  });

  it("once packed: the first word that is not a switch", () => {
    expect(folderFromArgv(["/Applications/Pinboard.app/Contents/MacOS/Pinboard", "-psn_0_12345", "/boards/two"], false, cwd)).toBe(path.resolve("/boards/two"));
    expect(folderFromArgv(["C:\\Pinboard\\Pinboard.exe"], false, cwd)).toBeUndefined();
  });

  it("reads a relative folder from where the app was started", () => {
    expect(folderFromArgv(["/x/electron", ".", "docs/codelead/board"], true, cwd)).toBe(path.join(cwd, "docs", "codelead", "board"));
  });
});
