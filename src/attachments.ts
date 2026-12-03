import fs from "node:fs";
import path from "node:path";
import { attachmentKind, resolveAttachment, type AttachmentPlaces } from "@codelead/pinboard/core";
import { vscodeHref } from "@codelead/pinboard/server";

/**
 * What the app does when the board's page asks it to open an attachment, or to show it in its
 * folder (the page's bridge, boardPreload.ts). The page names an attachment by its card and its
 * label, never by a path: the app reads the card itself (through the package's core), finds the
 * attachment there, and finds its file with the package's own rules (`resolveAttachment`: the
 * repository, the workspace's projects, the home folder, the board's copies). Anything else is
 * refused, and nothing is opened.
 *
 * Opening never runs anything:
 * - a program or a script (by its extension, or a file with its executable bit) is shown in its
 *   folder instead, with one line that says why;
 * - code and text open as the page's own link does (the editor, `vscode://file/…`);
 * - a document or an image opens with the system's program for it;
 * - a folder opens in the system's file manager; anything else is shown in its folder.
 */

/** A reference from the page: the card, the attachment's label as the card says it, its place in the list. */
export interface AttachmentRef {
  card: string | number;
  attachment: string;
  index?: number;
}

/** Programs and scripts by their extension: never opened, only shown in their folder. */
const PROGRAMS = new Set([
  "app", "exe", "msi", "msix", "appx", "bat", "cmd", "com", "scr", "pif", "cpl", "ps1", "psm1", "vbs", "vbe", "js", "jse", "wsf", "wsh", "hta", "lnk", "reg",
  "sh", "bash", "zsh", "fish", "csh", "ksh", "command", "tool", "pkg", "mpkg", "dmg", "jar", "run", "bin", "appimage", "deb", "rpm", "action", "workflow", "url", "webloc", "desktop", "scpt", "applescript"
]);

/** Text a person reads in the editor (the page's own link opens these), beside what the core calls code. */
const TEXT = new Set(["md", "markdown", "txt", "csv", "tsv", "rst", "adoc", "tex", "log", "svg"]);

function extensionOf(name: string): string {
  const base = path.basename(name).toLowerCase();
  const dot = base.lastIndexOf(".");
  return dot > 0 ? base.slice(dot + 1) : "";
}

/** Whether a file is a program or a script: by its extension, or (not on Windows) by its executable bit. */
export function isProgram(file: string, mode: number | undefined, platform: NodeJS.Platform = process.platform): boolean {
  if (PROGRAMS.has(extensionOf(file))) return true;
  return platform !== "win32" && mode !== undefined && (mode & 0o111) !== 0;
}

/** The attachment of a card the reference names: its label, and its place in the list when the page gave it; undefined when the card has none such. */
export function attachmentOfCard(attachments: ReadonlyArray<{ path: string; lines?: string }>, ref: AttachmentRef): { path: string; lines?: string } | undefined {
  const label = (entry: { path: string; lines?: string }): string => `${entry.path}${entry.lines ? `:${entry.lines}` : ""}`;
  if (ref.index !== undefined) {
    const at = attachments[ref.index];
    return at !== undefined && label(at) === ref.attachment ? at : undefined;
  }
  return attachments.find((entry) => label(entry) === ref.attachment);
}

/** What the app does with an attachment's file. */
export type HostAction = { kind: "open"; file: string } | { kind: "editor"; href: string } | { kind: "reveal"; file: string; words?: string } | { kind: "refused"; words: string };

/** The file of an attachment on this computer, by the package's rules; or why there is none. */
export function fileOfAttachment(places: AttachmentPlaces, attachment: { path: string }): { file: string; folder: boolean } | { words: string } {
  const resolved = resolveAttachment(places, attachment.path);
  if (!resolved) return { words: "That attachment names no file this app can find." };
  if (resolved.found === undefined) return { words: `${path.basename(resolved.absolute)} is not on this computer.` };
  return { file: resolved.absolute, folder: resolved.found === "folder" };
}

/** How the app opens a file it found: see the module's words. */
export function openAction(file: string, folder: boolean, lines: string | undefined, platform: NodeJS.Platform = process.platform): HostAction {
  const name = path.basename(file);
  let mode: number | undefined;
  try {
    mode = fs.statSync(file).mode;
  } catch {
    return { kind: "refused", words: `${name} is not on this computer.` };
  }
  if (folder) {
    return PROGRAMS.has(extensionOf(file)) ? { kind: "reveal", file, words: `${name} is a program: Pinboard does not open programs, so it shows it in its folder.` } : { kind: "open", file };
  }
  if (isProgram(file, mode, platform)) return { kind: "reveal", file, words: `${name} is a program or a script: Pinboard does not open those, so it shows it in its folder.` };
  const kind = attachmentKind(name);
  if (kind === "code" || TEXT.has(extensionOf(name))) {
    const first = lines ? /\d+/.exec(lines) : null;
    return { kind: "editor", href: vscodeHref(file, first ? Number(first[0]) : undefined) };
  }
  if (kind === "document" || kind === "image") return { kind: "open", file };
  return { kind: "reveal", file, words: `Pinboard opens documents, images and text; it shows ${name} in its folder.` };
}
