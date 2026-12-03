import { contextBridge, ipcRenderer, webUtils } from "electron";

/**
 * The preload of the board's view: the package's page gets one object, `window.pinboardHost` (the
 * package's PinboardHost), with four functions and nothing else. No Node, no ipcRenderer reaches the
 * page; the view stays sandboxed and context-isolated.
 *
 * - `pickFiles()`: the system's file dialog (files only, several allowed), shown by the main process;
 * - `pathOfFile(file)`: a dropped or pasted file's path, read here (Electron's webUtils);
 * - `openFile(ref)`, `showInFolder(ref)`: an attachment named by its card and its label, never by a
 *   path; the main process reads the card itself, finds the file, and refuses anything that is not an
 *   attachment of a card of the open board (attachments.ts).
 *
 * Bundled as CommonJS (build/board-preload.cjs): a sandboxed preload cannot be a module.
 */
const PICK = "pinboard-host:pick";
const OPEN = "pinboard-host:open";
const REVEAL = "pinboard-host:reveal";

/** Only the three fields of a reference cross: the card, the attachment's label, its place in the list. */
function refOf(value: unknown): { card: string | number; attachment: string; index?: number } {
  const entry = (typeof value === "object" && value !== null ? value : {}) as Record<string, unknown>;
  const card = typeof entry.card === "string" || typeof entry.card === "number" ? entry.card : "";
  const attachment = typeof entry.attachment === "string" ? entry.attachment : "";
  return { card, attachment, ...(typeof entry.index === "number" ? { index: entry.index } : {}) };
}

contextBridge.exposeInMainWorld("pinboardHost", {
  pickFiles: (): Promise<string[]> => ipcRenderer.invoke(PICK),
  pathOfFile: (file: File): string | undefined => {
    try {
      const found = webUtils.getPathForFile(file);
      return found === "" ? undefined : found;
    } catch {
      return undefined;
    }
  },
  openFile: (ref: unknown): Promise<unknown> => ipcRenderer.invoke(OPEN, refOf(ref)),
  showInFolder: (ref: unknown): Promise<unknown> => ipcRenderer.invoke(REVEAL, refOf(ref))
});
