import fs from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { attachmentOfCard, fileOfAttachment, isProgram, openAction } from "../src/attachments.js";

/** What the app opens for the board's page, and what it only shows in its folder: made-up files in a temporary folder. */
describe("opening an attachment", () => {
  let base = "";
  const file = (name: string, mode = 0o644): string => {
    const target = path.join(base, name);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, "made up\n");
    fs.chmodSync(target, mode);
    return target;
  };

  beforeAll(async () => {
    base = await mkdtemp(path.join(os.tmpdir(), "pinboard-desktop-attach-"));
  });
  afterAll(async () => {
    await rm(base, { recursive: true, force: true });
  });

  it("finds the attachment a reference names on the card, by its label and its place, and nothing else", () => {
    const attachments = [{ path: "docs/plan.md", lines: "3" }, { path: "<home>/Documents/brief.pdf" }];
    expect(attachmentOfCard(attachments, { card: 1, attachment: "docs/plan.md:3" })).toEqual({ path: "docs/plan.md", lines: "3" });
    expect(attachmentOfCard(attachments, { card: 1, attachment: "<home>/Documents/brief.pdf", index: 1 })).toEqual({ path: "<home>/Documents/brief.pdf" });
    // A label at another place in the list, a path the card does not have, a path of the machine: none.
    expect(attachmentOfCard(attachments, { card: 1, attachment: "<home>/Documents/brief.pdf", index: 0 })).toBeUndefined();
    expect(attachmentOfCard(attachments, { card: 1, attachment: "docs/plan.md" })).toBeUndefined();
    expect(attachmentOfCard(attachments, { card: 1, attachment: "/etc/hosts" })).toBeUndefined();
  });

  it("finds an attachment's file by the package's rules, and says when it is not here", () => {
    const home = path.join(base, "home");
    const root = path.join(home, "projects", "my-app");
    file(path.join("home", "Documents", "brief.pdf"));
    const places = { root, workspace: path.dirname(root), home };
    expect(fileOfAttachment(places, { path: "<home>/Documents/brief.pdf" })).toEqual({ file: path.join(home, "Documents", "brief.pdf"), folder: false });
    expect(fileOfAttachment(places, { path: "<home>/Documents/gone.pdf" })).toEqual({ words: "gone.pdf is not on this computer." });
    expect(fileOfAttachment(places, { path: "<home>/../../etc/hosts" })).toEqual({ words: "That attachment names no file this app can find." });
  });

  it("opens documents and images with the system's program, code and text in the editor, and never runs a program or a script", () => {
    expect(openAction(file("brief.pdf"), false, undefined)).toEqual({ kind: "open", file: path.join(base, "brief.pdf") });
    expect(openAction(file("photo.png"), false, undefined)).toEqual({ kind: "open", file: path.join(base, "photo.png") });
    expect(openAction(file("notes.md"), false, "3-9")).toMatchObject({ kind: "editor", href: expect.stringMatching(/^vscode:\/\/file\/.+\/notes\.md:3$/) });
    expect(openAction(file("cache.ts"), false, undefined)).toMatchObject({ kind: "editor" });
    expect(openAction(file("run.sh"), false, undefined)).toMatchObject({ kind: "reveal", words: "run.sh is a program or a script: Pinboard does not open those, so it shows it in its folder." });
    expect(openAction(file("setup.exe"), false, undefined)).toMatchObject({ kind: "reveal" });
    expect(openAction(file("helper.js"), false, undefined)).toMatchObject({ kind: "reveal" });
    if (process.platform !== "win32") expect(openAction(file("build-it", 0o755), false, undefined)).toMatchObject({ kind: "reveal" });
    expect(openAction(file("archive.zip"), false, undefined)).toMatchObject({ kind: "reveal", words: "Pinboard opens documents, images and text; it shows archive.zip in its folder." });
    const folder = path.join(base, "design");
    fs.mkdirSync(folder, { recursive: true });
    expect(openAction(folder, true, undefined)).toEqual({ kind: "open", file: folder });
    const bundle = path.join(base, "Tool.app");
    fs.mkdirSync(bundle, { recursive: true });
    expect(openAction(bundle, true, undefined)).toMatchObject({ kind: "reveal" });
    expect(isProgram("x.command", undefined, "darwin")).toBe(true);
    expect(isProgram("x.txt", 0o755, "win32")).toBe(false);
  });
});
