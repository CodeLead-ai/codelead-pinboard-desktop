import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { BLOCK_END, BLOCK_START } from "../src/agentWords.js";
import { BlockRefusal, blockChangeOf, blockRemovalOf, hasBlock, removeBlock, withBlock, withoutBlock, writeBlock } from "../src/markedBlock.js";

const BLOCK = `${BLOCK_START}\n## Pinboard\n\nTake part as \`claude\`.\n${BLOCK_END}`;
const OTHER = `${BLOCK_START}\n## Pinboard\n\nTake part as \`claude\`, in project api.\n${BLOCK_END}`;

describe("the app's block in a text", () => {
  it("makes a new file of the block alone", () => {
    expect(withBlock(undefined, BLOCK)).toEqual({ text: `${BLOCK}\n`, change: "create" });
  });

  it("appends the block after the file's own text and a blank line, never over it", () => {
    expect(withBlock("# My notes\n\nKeep the tests green.\n", BLOCK)).toEqual({ text: `# My notes\n\nKeep the tests green.\n\n${BLOCK}\n`, change: "append" });
    expect(withBlock("# No final line break", BLOCK).text).toBe(`# No final line break\n\n${BLOCK}\n`);
    expect(withBlock("", BLOCK)).toEqual({ text: `${BLOCK}\n`, change: "append" });
  });

  it("replaces the block in place, keeping the text before and after it", () => {
    const text = `# Notes\n\n${BLOCK}\n\n## After\nMore.\n`;
    const replaced = withBlock(text, OTHER);
    expect(replaced.change).toBe("replace");
    expect(replaced.text).toBe(`# Notes\n\n${OTHER}\n\n## After\nMore.\n`);
    expect(withBlock(text, BLOCK)).toEqual({ text, change: "same" });
  });

  it("removes the block and the blank line put before it: the file is as it was before the block came", () => {
    const original = "# My notes\n\nKeep the tests green.\n";
    const appended = withBlock(original, BLOCK).text;
    expect(withoutBlock(appended)).toEqual({ text: original, removed: true });
    expect(withoutBlock(`# Notes\n\n${BLOCK}\n\n## After\nMore.\n`).text).toBe("# Notes\n\n## After\nMore.\n");
    expect(withoutBlock(`${BLOCK}\n`).text).toBe("");
    expect(withoutBlock(original)).toEqual({ text: original, removed: false });
  });

  it("keeps the file's own line endings and byte order mark", () => {
    const crlf = "﻿# Notes\r\n\r\nText.\r\n";
    const appended = withBlock(crlf, BLOCK).text;
    expect(appended).toBe(`﻿# Notes\r\n\r\nText.\r\n\r\n${BLOCK.replace(/\n/g, "\r\n")}\r\n`);
    expect(hasBlock(appended)).toBe(true);
    expect(withoutBlock(appended).text).toBe(crlf);
  });

  it("refuses, in words, a file whose markers do not pair, and leaves it alone", () => {
    expect(() => withBlock(`${BLOCK_START}\nhalf a block\n`, BLOCK, "CLAUDE.md")).toThrow(BlockRefusal);
    expect(() => withBlock(`${BLOCK_START}\nhalf a block\n`, BLOCK, "CLAUDE.md")).toThrow(/CLAUDE\.md was left as it is: its .* lines do not pair/);
    expect(() => withoutBlock(`${BLOCK}\n${BLOCK}\n`, "AGENTS.md")).toThrow(/more than one/);
    expect(hasBlock(`${BLOCK_END}\n${BLOCK_START}\n`)).toBe(false);
  });
});

describe("the app's block in a file", () => {
  let dir = "";
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "pinboard-desktop-block-"));
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it("says what writing would do without writing, then writes it", () => {
    const file = path.join(dir, "CLAUDE.md");
    expect(blockChangeOf(file, BLOCK)).toBe("create");
    expect(fs.existsSync(file)).toBe(false);
    expect(writeBlock(file, BLOCK)).toBe("create");
    expect(fs.readFileSync(file, "utf8")).toBe(`${BLOCK}\n`);
    expect(writeBlock(file, BLOCK)).toBe("same");
  });

  it("deletes a file the app created when nothing else is in it after the block goes", () => {
    const file = path.join(dir, "CLAUDE.md");
    writeBlock(file, BLOCK);
    expect(blockRemovalOf(file, true)).toEqual({ removes: true, deletes: true });
    expect(removeBlock(file, true)).toEqual({ removed: true, deleted: true });
    expect(fs.existsSync(file)).toBe(false);
  });

  it("keeps a file the app created once someone wrote in it, and a file the app did not create, even if only the block was in it", () => {
    const made = path.join(dir, "CLAUDE.md");
    writeBlock(made, BLOCK);
    fs.writeFileSync(made, `# Added by hand\n\n${fs.readFileSync(made, "utf8")}`);
    expect(removeBlock(made, true)).toEqual({ removed: true, deleted: false });
    expect(fs.readFileSync(made, "utf8")).toBe("# Added by hand\n");
    const theirs = path.join(dir, "AGENTS.md");
    fs.writeFileSync(theirs, `${BLOCK}\n`);
    expect(removeBlock(theirs, false)).toEqual({ removed: true, deleted: false });
    expect(fs.readFileSync(theirs, "utf8")).toBe("");
  });

  it("writes through a link to the file it names, and the link stays a link", () => {
    const target = path.join(dir, "AGENTS.md");
    const link = path.join(dir, "CLAUDE.md");
    fs.writeFileSync(target, "# Shared\n");
    fs.symlinkSync("AGENTS.md", link);
    writeBlock(link, BLOCK);
    expect(fs.lstatSync(link).isSymbolicLink()).toBe(true);
    expect(fs.readFileSync(target, "utf8")).toBe(`# Shared\n\n${BLOCK}\n`);
  });

  it("does nothing to a file without the block, nor to no file", () => {
    const file = path.join(dir, "CLAUDE.md");
    expect(removeBlock(file, true)).toEqual({ removed: false, deleted: false });
    fs.writeFileSync(file, "# Mine\n");
    expect(removeBlock(file, true)).toEqual({ removed: false, deleted: false });
    expect(fs.readFileSync(file, "utf8")).toBe("# Mine\n");
  });
});
