import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  ipcMain,
  Menu,
  nativeImage,
  nativeTheme,
  protocol,
  screen,
  session,
  shell,
  Tray,
  WebContentsView,
  type IpcMainInvokeEvent,
  type MenuItemConstructorOptions,
  type NativeImage,
  type OpenDialogOptions,
  type Session,
  type WebContents,
  type WebPreferences
} from "electron";
import { boardContext, defaultParticipants, getCard, NEW_BOARD_FOLDER, parseCardId, projectNameRefusal, readBoardConfig, workspaceOf, type Participant } from "@codelead/pinboard/core";
import { agentOf, blockFileOf, offeredAgents, offers, type Offer } from "./agents.js";
import { attachmentOfCard, fileOfAttachment, openAction, type AttachmentRef } from "./attachments.js";
import { blockText } from "./agentWords.js";
import { folderFromArgv } from "./arguments.js";
import { checkBoardFolder } from "./boardFolder.js";
import { realOf } from "./boardLookup.js";
import { startBoardSession, type BoardSession } from "./boardSession.js";
import { BoardWatch, type WatchResult } from "./boardWatch.js";
import { countsOfClosedBoard } from "./closedCounts.js";
import { markPng, type IconStyle } from "./icon.js";
import { readJsonFile, writeJsonFile } from "./jsonFile.js";
import { commandInfo, CommandRecord, commandSetting, findOnPath, removeCommand, removeLines, repairLaunchers, type AppSelf, type CommandSetting } from "./commandPlace.js";
import { launcherText, loginShellPath } from "./launcher.js";
import { hasBlock, readText, realFile, writeBlock } from "./markedBlock.js";
import { navigationOf, requestAllowed } from "./navigation.js";
import { renameBoard } from "./participants.js";
import { sameFolder } from "./recentBoards.js";
import {
  CALL,
  REQUEST,
  SIDEBAR_WIDTH,
  STATE,
  STRIP_HEIGHT,
  type Content,
  type FolderInfo,
  type LauncherInfo,
  type MethodName,
  type NewWorkspaceInput,
  type ProjectDetails,
  type Result,
  type ShellRequest,
  type ShellState,
  type Waiting,
  type WorkspaceDetails,
  type WorkspaceRow
} from "./shellContract.js";
import { trayWords, type TrayState, type TrayWords } from "./trayWords.js";
import { MIN_SIZE, parseWindowState, windowPlacement, type WindowState } from "./windowState.js";
import { applyChange, describeChange, firstMessages, guideNamesCodelead, type Change, type Preview, type SetupContext } from "./workspaceSetup.js";
import { boardFolderIn, defaultProjectName, rootOfBoard, shownPath, StoreRefusal, WorkspaceStore, type Workspace } from "./workspaces.js";

/**
 * Pinboard's desktop app: one window, like the desktop apps of the chat assistants. On the left, the
 * list of workspaces (the app's own page, src/shell, with New workspace on top); beside it, the open
 * workspace's board: the package's page, unchanged, served by the package's board server in this
 * process (127.0.0.1, a free port) in a view of its own. What waits on the person shows in each row of
 * the list and, for the open workspace, in the menu bar (macOS) or the tray (Windows).
 *
 * A workspace is a board; its projects are the folders the person works in (workspaces.ts). New
 * workspace, Manage and the `pinboard` command are steps inside the window (the app's page), which
 * covers the board while one is open: nothing is written before the step that says what will be.
 *
 * The board's view is a plain browser of that one origin: no Node, sandboxed; whatever would take it
 * elsewhere is refused there and handed to the system (navigation.ts). Its one preload
 * (boardPreload.ts) gives the page the package's attachment bridge, `window.pinboardHost`, and nothing
 * else: the file dialog, a dropped file's path, and opening or showing an attachment, which this
 * process finds itself from the card and refuses for anything that is not an attachment of a card of
 * the open board (attachments.ts). The app's page is another plain browser, of the app's own scheme
 * (pinboard-app://shell), in a session of its own, with one preload bridge to the main process
 * (preload.ts; every call checked here).
 *
 * PINBOARD_DESKTOP_TEST=1 (the end-to-end test only) keeps the app's files in
 * PINBOARD_DESKTOP_USER_DATA, shows paths under PINBOARD_DESKTOP_HOME (required) and puts the
 * `pinboard` command and the shell's settings files there, takes the person's name from
 * PINBOARD_DESKTOP_USER_NAME, the PATH a new terminal gets from PINBOARD_DESKTOP_PATH, the login shell
 * from PINBOARD_DESKTOP_SHELL (default /bin/zsh: a name only, never run) and the package managers'
 * folders the command may go in from PINBOARD_DESKTOP_COMMAND_FOLDERS (none by default), records what
 * it would hand to the system (a dialog's words, a folder to choose, an address, the clipboard, a
 * folder to show) instead of doing it, and exposes what the tray shows as
 * `globalThis.__pinboardDesktop`. Without it, none of that exists.
 */

const TEST = process.env.PINBOARD_DESKTOP_TEST === "1";
const MAC = process.platform === "darwin";
const SHELL_SCHEME = "pinboard-app";
const SHELL_ORIGIN = `${SHELL_SCHEME}://shell`;
const log = (line: string): void => console.error(line);

if (TEST) {
  const userData = process.env.PINBOARD_DESKTOP_USER_DATA;
  const home = process.env.PINBOARD_DESKTOP_HOME;
  if (!userData || !path.isAbsolute(userData)) {
    console.error("PINBOARD_DESKTOP_TEST needs PINBOARD_DESKTOP_USER_DATA, an absolute folder for the app's own files.");
    app.exit(2);
  } else if (!home || !path.isAbsolute(home)) {
    // The test never reads or writes the person's home folder: the command's folders and the shell's settings files are under this one.
    console.error("PINBOARD_DESKTOP_TEST needs PINBOARD_DESKTOP_HOME, an absolute folder that stands for the home folder.");
    app.exit(2);
  } else app.setPath("userData", userData);
}

/** The home folder: where paths are shown from (`~/…`), where the `pinboard` command and the shell's settings files are. */
const HOME = TEST && process.env.PINBOARD_DESKTOP_HOME ? process.env.PINBOARD_DESKTOP_HOME : os.homedir();

// The app's own scheme, for its page: a standard, secure origin of its own (before the app is ready).
protocol.registerSchemesAsPrivileged([{ scheme: SHELL_SCHEME, privileges: { standard: true, secure: true } }]);

/** What the app hands to the system. The test records it instead. */
interface Outside {
  tell(message: string, detail: string): Promise<void>;
  chooseFolder(parent: BrowserWindow | undefined, start: string | undefined): Promise<string | undefined>;
  /** The system's file dialog for attachments: files only, several allowed. */
  chooseFiles(parent: BrowserWindow | undefined): Promise<string[]>;
  openExternal(url: string): void;
  /** Opens a document, an image or a folder with the system's program for it (attachments.ts decides what may be opened). */
  openPath(file: string): Promise<string>;
  copy(text: string): void;
  reveal(folder: string): void;
}

const recorded = { told: [] as Array<{ message: string; detail: string }>, asked: 0, opened: [] as string[], copied: [] as string[], revealed: [] as string[], openedPaths: [] as string[], filesAsked: 0 };
/** The folders the test's folder dialog answers with, in turn (Cancel when there is none). */
const testFolders: Array<string | null> = [];
/** The files the test's file dialog answers with, in turn (Cancel when there is none). */
const testFiles: Array<string[] | null> = [];

const outside: Outside = TEST
  ? {
      tell: async (message, detail) => void recorded.told.push({ message, detail }),
      chooseFolder: async () => {
        recorded.asked += 1;
        return testFolders.shift() ?? undefined;
      },
      chooseFiles: async () => {
        recorded.filesAsked += 1;
        return testFiles.shift() ?? [];
      },
      openExternal: (url) => void recorded.opened.push(url),
      openPath: async (file) => {
        recorded.openedPaths.push(file);
        return "";
      },
      copy: (text) => void recorded.copied.push(text),
      reveal: (folder) => void recorded.revealed.push(folder)
    }
  : {
      tell: async (message, detail) => {
        const options = { type: "warning" as const, message, detail, buttons: ["OK"] };
        const parent = window;
        await (parent && parent.isVisible() ? dialog.showMessageBox(parent, options) : dialog.showMessageBox(options));
      },
      chooseFolder: async (parent, start) => {
        const options: OpenDialogOptions = {
          title: "Choose the project's folder",
          buttonLabel: "Choose",
          message: "Choose the folder of a project, or make a new one here.",
          // createDirectory: macOS's dialog offers New Folder (Windows' always does).
          properties: ["openDirectory", "createDirectory"],
          ...(start ? { defaultPath: start } : {})
        };
        const result = parent?.isVisible() ? await dialog.showOpenDialog(parent, options) : await dialog.showOpenDialog(options);
        return result.canceled ? undefined : result.filePaths[0];
      },
      chooseFiles: async (parent) => {
        const options: OpenDialogOptions = { title: "Attach files", buttonLabel: "Attach", properties: ["openFile", "multiSelections"] };
        const result = parent?.isVisible() ? await dialog.showOpenDialog(parent, options) : await dialog.showOpenDialog(options);
        return result.canceled ? [] : result.filePaths;
      },
      openExternal: (url) => {
        shell.openExternal(url).catch((error: unknown) => log(`Pinboard: could not open ${url}: ${error instanceof Error ? error.message : String(error)}`));
      },
      openPath: (file) => shell.openPath(file),
      copy: (text) => clipboard.writeText(text),
      reveal: (folder) => shell.showItemInFolder(folder)
    };

/** A browser of one origin, nothing more: the board's view, and (with its preload) the app's page. */
const PREFERENCES: WebPreferences = {
  contextIsolation: true,
  nodeIntegration: false,
  nodeIntegrationInWorker: false,
  nodeIntegrationInSubFrames: false,
  sandbox: true,
  webSecurity: true,
  allowRunningInsecureContent: false,
  webviewTag: false,
  navigateOnDragDrop: false,
  safeDialogs: true,
  // macOS checks spelling with the system's own checker; elsewhere Chromium may download dictionaries.
  spellcheck: MAC
};

/** The board's view: the same plain browser, with the attachment bridge as its one preload (boardPreload.ts). */
const boardPreferences = (): WebPreferences => ({ ...PREFERENCES, preload: path.join(appRoot(), "build", "board-preload.cjs") });

interface OpenBoard {
  dir: string;
  session: BoardSession;
  watch: BoardWatch;
  name: string;
}

let window: BrowserWindow | undefined;
let boardView: WebContentsView | undefined;
let shellSession: Session | undefined;
let tray: Tray | undefined;
let board: OpenBoard | undefined;
/** The workspace the window is about (its row is marked in the list): the open board's, or one that could not be opened. */
let selected: string | undefined;
let trayState: TrayState = { kind: "none" };
let shownWords: TrayWords = trayWords(trayState);
let quitting = false;
let stopped = false;
let store: WorkspaceStore;
let content: Content = { kind: "choose" };
let collapsed = false;
/** Whether a step of the app's page covers the board (New workspace, Manage). */
let covered = false;
let shellReady = false;
const pendingRequests: ShellRequest[] = [];
/** What waits in the workspaces that are not open, by board folder. */
const waiting = new Map<string, Waiting>();
/** The folders the person gave the app (the folder dialog, the command line): the only ones a new workspace or project may be made in. */
const knownFolders = new Set<string>();

const appRoot = (): string => app.getAppPath();
const pageDir = (): string => (app.isPackaged ? path.join(process.resourcesPath, "page") : path.join(appRoot(), "build", "page"));
const shellDir = (): string => path.join(appRoot(), "build", "shell");
const currentOrigin = (): string | undefined => board?.session.origin;
const keyOf = (dir: string): string => (MAC || process.platform === "win32" ? path.resolve(dir).toLowerCase() : path.resolve(dir));
const shown = (folder: string): string => shownPath(folder, HOME);
/** Words for the app's page: a path under the home folder in them reads `~/…`, as the page shows every path. */
const homeWords = (words: string): string => [...new Set([realOf(HOME), path.resolve(HOME)])].reduce((text, home) => text.split(`${home}${path.sep}`).join(`~${path.sep}`), words);
const message = (error: unknown): string => (error instanceof Error ? error.message : String(error));

// ---------------------------------------------------------------------------------------------
// The app's own state: the window's place, the port, whether the list is hidden.

interface AppState {
  window?: WindowState;
  port?: number;
  collapsed?: boolean;
}

const stateFile = (): string => path.join(app.getPath("userData"), "app-state.json");

function readAppState(): AppState {
  const value = readJsonFile(stateFile());
  if (typeof value !== "object" || value === null) return {};
  const entry = value as Record<string, unknown>;
  const windowState = parseWindowState(entry.window);
  const port = typeof entry.port === "number" && Number.isInteger(entry.port) && entry.port > 1023 && entry.port < 65536 ? entry.port : undefined;
  return { ...(windowState ? { window: windowState } : {}), ...(port ? { port } : {}), ...(entry.collapsed === true ? { collapsed: true } : {}) };
}

function writeAppState(change: Partial<AppState>): void {
  try {
    writeJsonFile(stateFile(), { schema: "pinboard.desktop.state/1", ...readAppState(), ...change });
  } catch (error) {
    log(`Pinboard: could not keep the app's state: ${message(error)}`);
  }
}

// ---------------------------------------------------------------------------------------------
// Icons

/** The menu bar's (template) or the tray's (colour) icon, drawn in code (icon.ts). */
function iconOf(style: IconStyle, points: number): NativeImage {
  const image = nativeImage.createEmpty();
  for (const scaleFactor of [1, 2]) image.addRepresentation({ scaleFactor, buffer: markPng(points * scaleFactor, style) });
  if (style === "template") image.setTemplateImage(true);
  return image;
}

/** The application's icon (build/icon.png, from assets/icon.png): the window's on Windows and Linux, and the Dock's from the sources. */
function appIcon(): NativeImage | undefined {
  const image = nativeImage.createFromPath(path.join(appRoot(), "build", "icon.png"));
  return image.isEmpty() ? undefined : image;
}

// ---------------------------------------------------------------------------------------------
// The guards

/** The board's view (and anything it would open) stays on the board's origin. */
function guardBoard(contents: WebContents): void {
  contents.on("will-navigate", (event) => {
    const decision = navigationOf(event.url, currentOrigin());
    if (decision === "stay") return;
    event.preventDefault();
    if (decision === "external") outside.openExternal(event.url);
  });
  // A frame inside the page, or a redirect, never leaves the origin; neither is handed to the system (the person did not click them).
  contents.on("will-frame-navigate", (event) => {
    if (!event.isMainFrame && navigationOf(event.url, currentOrigin()) !== "stay") event.preventDefault();
  });
  contents.on("will-redirect", (event) => {
    if (navigationOf(event.url, currentOrigin()) !== "stay") event.preventDefault();
  });
  contents.setWindowOpenHandler(({ url }) => {
    const decision = navigationOf(url, currentOrigin());
    if (decision === "external") outside.openExternal(url);
    else if (decision === "stay" && boardView) void boardView.webContents.loadURL(url);
    return { action: "deny" };
  });
  contents.on("will-attach-webview", (event) => event.preventDefault());
}

/** The app's page never leaves its own origin, and opens nothing. */
function guardShell(contents: WebContents): void {
  const ownPage = (url: string): boolean => url.startsWith(`${SHELL_ORIGIN}/`);
  contents.on("will-navigate", (event) => {
    if (!ownPage(event.url)) event.preventDefault();
  });
  contents.on("will-frame-navigate", (event) => {
    if (!ownPage(event.url)) event.preventDefault();
  });
  contents.on("will-redirect", (event) => event.preventDefault());
  contents.setWindowOpenHandler(() => ({ action: "deny" }));
  contents.on("will-attach-webview", (event) => event.preventDefault());
}

function harden(target: Session, allowed: (url: string) => boolean): void {
  target.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  target.setPermissionCheckHandler(() => false);
  target.webRequest.onBeforeRequest((details, callback) => callback({ cancel: !allowed(details.url) }));
  target.on("will-download", (event) => event.preventDefault());
  if (!MAC) target.setSpellCheckerEnabled(false);
}

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".woff2": "font/woff2",
  ".svg": "image/svg+xml",
  ".png": "image/png"
};
const SHELL_POLICY = "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data:; connect-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

/** The app's page: its own files (build/shell), and the board page's stylesheet and fonts (build/page), so that both read as one app. */
function setUpShellSession(): Session {
  const target = session.fromPartition("pinboard-shell");
  harden(target, (url) => url.startsWith(`${SHELL_ORIGIN}/`) || url.startsWith("devtools:") || url.startsWith("data:"));
  target.protocol.handle(SHELL_SCHEME, (request) => {
    const url = new URL(request.url);
    const relative = decodeURIComponent(url.pathname).replace(/^\/+/, "") || "index.html";
    const [base, rest] = relative.startsWith("page/") ? [pageDir(), relative.slice("page/".length)] : relative.startsWith("fonts/") ? [pageDir(), relative] : [shellDir(), relative];
    const file = path.resolve(base, rest);
    if (url.host !== "shell" || !file.startsWith(`${path.resolve(base)}${path.sep}`)) return new Response("Not found", { status: 404 });
    try {
      const body = fs.readFileSync(file);
      return new Response(body, { headers: { "Content-Type": TYPES[path.extname(file)] ?? "application/octet-stream", "Content-Security-Policy": SHELL_POLICY, "Cache-Control": "no-store" } });
    } catch {
      return new Response("Not found", { status: 404 });
    }
  });
  return target;
}

// ---------------------------------------------------------------------------------------------
// The window: the app's page, and the board's view beside its list

let saveTimer: NodeJS.Timeout | undefined;

function keepWindowPlace(target: BrowserWindow): void {
  if (target.isDestroyed() || target.isMinimized() || target.isFullScreen()) return;
  writeAppState({ window: { bounds: target.getNormalBounds(), maximized: target.isMaximized() } });
}

const darkGround = (): string => (nativeTheme.shouldUseDarkColors ? "#060b18" : "#f3f6fb");

/** Where the board goes: beside the list, or under the strip when the list is hidden; shown only when it is the content and nothing covers it. */
function layout(): void {
  if (!window || !boardView || window.isDestroyed()) return;
  const [width = 0, height = 0] = window.getContentSize();
  boardView.setBounds(collapsed ? { x: 0, y: STRIP_HEIGHT, width, height: Math.max(0, height - STRIP_HEIGHT) } : { x: SIDEBAR_WIDTH, y: 0, width: Math.max(0, width - SIDEBAR_WIDTH), height });
  boardView.setVisible(board !== undefined && content.kind === "board" && !covered);
  if (MAC) window.setWindowButtonPosition(collapsed ? { x: 16, y: 13 } : { x: 18, y: 20 });
}

function createWindow(): BrowserWindow {
  const displays = screen.getAllDisplays();
  const primary = screen.getPrimaryDisplay();
  const areas = [primary.workArea, ...displays.filter((display) => display.id !== primary.id).map((display) => display.workArea)];
  const placement = windowPlacement(readAppState().window, areas);
  const icon = MAC ? undefined : appIcon();
  const created = new BrowserWindow({
    ...placement.bounds,
    minWidth: MIN_SIZE.width,
    minHeight: MIN_SIZE.height,
    show: false,
    title: "Pinboard",
    backgroundColor: darkGround(),
    ...(MAC ? { titleBarStyle: "hiddenInset" as const, trafficLightPosition: { x: 18, y: 20 } } : {}),
    ...(icon ? { icon } : {}),
    webPreferences: { ...PREFERENCES, session: shellSession, preload: path.join(appRoot(), "build", "preload.cjs") }
  });
  // The window's title is the board page's own (its name, and what is new); the app's page has none of its own to give.
  created.on("page-title-updated", (event) => event.preventDefault());
  created.once("ready-to-show", () => {
    if (placement.maximized) created.maximize();
    created.show();
  });
  const later = (): void => {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => keepWindowPlace(created), 500);
  };
  created.on("resize", () => {
    layout();
    later();
  });
  created.on("move", later);
  // Closing the window hides it: the board stays open in the menu bar or the tray. Quit ends the app.
  created.on("close", (event) => {
    keepWindowPlace(created);
    if (quitting) return;
    event.preventDefault();
    created.hide();
  });
  created.on("closed", () => {
    if (window === created) window = undefined;
    boardView = undefined;
    shellReady = false;
  });
  created.on("focus", () => refreshClosed());

  const view = new WebContentsView({ webPreferences: boardPreferences() });
  view.setBackgroundColor(darkGround());
  view.setVisible(false);
  view.webContents.on("page-title-updated", (_event, title) => {
    if (!created.isDestroyed()) created.setTitle(title);
  });
  created.contentView.addChildView(view);
  // An empty page until a board opens: a view that never loaded anything is a page no tool can attach to.
  void view.webContents.loadURL("about:blank");
  boardView = view;
  window = created;
  layout();
  shellReady = false;
  created.webContents.on("did-start-loading", () => {
    shellReady = false;
  });
  void created.loadURL(`${SHELL_ORIGIN}/index.html`);
  return created;
}

function showWindow(): void {
  const target = window ?? createWindow();
  if (target.isMinimized()) target.restore();
  target.show();
  target.focus();
}

// ---------------------------------------------------------------------------------------------
// The app's page: its state, and what it is asked to show

function waitingOf(workspace: Workspace): Waiting {
  if (board && sameFolder(board.dir, workspace.dir)) {
    if (trayState.kind === "counted") return { kind: "counted", addressed: trayState.counts.addressed, decisions: trayState.counts.decisions };
    if (trayState.kind === "problem") return { kind: "problem", reason: trayState.problem };
    return { kind: "reading" };
  }
  return waiting.get(keyOf(workspace.dir)) ?? { kind: "reading" };
}

function shellState(): ShellState {
  const list = store.list();
  const rows: WorkspaceRow[] = list.map((workspace) => ({
    id: workspace.dir,
    name: workspace.name,
    projects: workspace.projects.length,
    open: selected !== undefined && sameFolder(selected, workspace.dir),
    waiting: waitingOf(workspace)
  }));
  const shownContent: Content = content.kind === "choose" && list.length === 0 ? { kind: "empty" } : content;
  return {
    platform: process.platform,
    collapsed,
    rows,
    ...(selected ? { openId: selected } : {}),
    content: shownContent,
    // New workspace offers CodeLead only where its command is installed (codeleadCommand): a new board has no CodeLead yet.
    agents: offeredAgents({ codeleadInstalled: codeleadCommand !== undefined }).map((agent) => ({ id: agent.id, name: agent.name, does: agent.does }))
  };
}

let pushing = false;

/** Sends the page the state (once per turn, however many changes there were). */
function pushState(): void {
  if (pushing) return;
  pushing = true;
  setImmediate(() => {
    pushing = false;
    if (window && !window.isDestroyed() && shellReady) window.webContents.send(STATE, shellState());
  });
}

function sendRequest(request: ShellRequest): void {
  showWindow();
  if (window && shellReady) window.webContents.send(REQUEST, request);
  else pendingRequests.push(request);
}

function setContent(next: Content): void {
  content = next;
  layout();
  pushState();
}

// ---------------------------------------------------------------------------------------------
// What waits in the workspaces that are not open (closedCounts.ts)

let counting = false;
let countAgain = false;

/** Reads the counts of every workspace that is not open, one at a time, and tells the page after each. */
function refreshClosed(): void {
  if (counting) {
    countAgain = true;
    return;
  }
  counting = true;
  const queue = store.list().filter((workspace) => !(board && sameFolder(board.dir, workspace.dir)));
  const next = (): void => {
    const workspace = queue.shift();
    if (!workspace) {
      counting = false;
      if (countAgain) {
        countAgain = false;
        refreshClosed();
      }
      return;
    }
    const result: WatchResult = countsOfClosedBoard(workspace.dir);
    waiting.set(keyOf(workspace.dir), "counts" in result ? { kind: "counted", addressed: result.counts.addressed, decisions: result.counts.decisions } : { kind: "problem", reason: homeWords(result.problem) });
    pushState();
    setImmediate(next);
  };
  setImmediate(next);
}

// ---------------------------------------------------------------------------------------------
// The menu bar's item (macOS) or the tray's icon (Windows), and the application's menu

function workspaceItems(list: Workspace[]): MenuItemConstructorOptions[] {
  return list.map((workspace) => ({
    label: workspace.name,
    type: "checkbox" as const,
    checked: board !== undefined && sameFolder(board.dir, workspace.dir),
    click: () => {
      showWindow();
      void openWorkspace(workspace.dir);
    }
  }));
}

function trayMenu(words: TrayWords): Menu {
  const open = board !== undefined;
  const list = store.list();
  const items: MenuItemConstructorOptions[] = [
    { label: board ? board.name : "Pinboard", enabled: false },
    { label: words.lines[0], enabled: open, click: showWindow },
    ...(words.lines[1] !== "" ? [{ label: words.lines[1], enabled: open, click: showWindow }] : []),
    { type: "separator" },
    { label: "Show the board", enabled: open, click: showWindow },
    { label: "New workspace…", click: () => sendRequest({ kind: "new-workspace" }) },
    { label: "Workspaces", enabled: list.length > 0, submenu: workspaceItems(list) },
    { type: "separator" },
    { label: "Quit", click: () => app.quit() }
  ];
  return Menu.buildFromTemplate(items);
}

function renderTray(): void {
  shownWords = trayWords(trayState);
  if (!tray) return;
  if (MAC) tray.setTitle(shownWords.title, { fontType: "monospacedDigit" });
  tray.setToolTip(shownWords.tooltip);
  tray.setContextMenu(trayMenu(shownWords));
}

function applicationMenu(): Menu {
  const recent = store.recent();
  const template: MenuItemConstructorOptions[] = [
    ...(MAC ? [{ role: "appMenu" as const }] : []),
    {
      label: "File",
      submenu: [
        { label: "New Workspace…", accelerator: "CmdOrCtrl+N", click: () => sendRequest({ kind: "new-workspace" }) },
        { label: "Add an Existing Folder…", accelerator: "CmdOrCtrl+O", click: () => sendRequest({ kind: "add-existing" }) },
        { label: "Open Recent", enabled: recent.length > 0, submenu: workspaceItems(recent) },
        { type: "separator" },
        { label: "Manage This Workspace…", enabled: board !== undefined, click: () => board && sendRequest({ kind: "manage", id: board.dir }) },
        { label: "The pinboard Command…", click: () => sendRequest({ kind: "command" }) },
        { type: "separator" },
        MAC ? { role: "close" as const } : { role: "quit" as const }
      ]
    },
    { role: "editMenu" },
    {
      label: "View",
      submenu: [
        { label: "Show or Hide the List", accelerator: MAC ? "Ctrl+Cmd+S" : "Ctrl+Shift+S", click: () => setCollapsed(!collapsed) },
        { type: "separator" },
        { label: "Reload the Board", accelerator: "CmdOrCtrl+R", enabled: board !== undefined, click: () => boardView?.webContents.reload() },
        ...(app.isPackaged ? [] : [{ label: "Toggle Developer Tools", accelerator: MAC ? "Alt+Cmd+I" : "Ctrl+Shift+I", click: () => (boardView?.webContents.isFocused() ? boardView.webContents : window?.webContents)?.toggleDevTools() }]),
        { type: "separator" },
        { label: "Actual Size", accelerator: "CmdOrCtrl+0", click: () => boardView?.webContents.setZoomLevel(0) },
        { label: "Zoom In", accelerator: "CmdOrCtrl+Plus", click: () => boardView && boardView.webContents.setZoomLevel(boardView.webContents.getZoomLevel() + 0.5) },
        { label: "Zoom Out", accelerator: "CmdOrCtrl+-", click: () => boardView && boardView.webContents.setZoomLevel(boardView.webContents.getZoomLevel() - 0.5) },
        { type: "separator" },
        { role: "togglefullscreen" }
      ]
    },
    { role: "windowMenu" }
  ];
  return Menu.buildFromTemplate(template);
}

function refreshMenus(): void {
  renderTray();
  Menu.setApplicationMenu(applicationMenu());
  pushState();
}

function setCollapsed(next: boolean): void {
  collapsed = next;
  writeAppState({ collapsed });
  layout();
  pushState();
  if (!collapsed) refreshClosed();
}

// ---------------------------------------------------------------------------------------------
// Opening a workspace's board

function counted(watch: BoardWatch, name: string, result: WatchResult): void {
  if (!board || board.watch !== watch) return;
  trayState = "counts" in result ? { kind: "counted", name, counts: result.counts } : { kind: "problem", name, problem: result.problem };
  renderTray();
  pushState();
}

/** One board opens at a time: a folder sent by a second start waits for the one being opened. */
let opening: Promise<unknown> = Promise.resolve();

function oneAtATime<T>(task: () => Promise<T>): Promise<T> {
  const run = opening.then(task, task);
  opening = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}

async function closeBoard(): Promise<void> {
  const current = board;
  board = undefined;
  if (!current) return;
  current.watch.close();
  await current.session.close();
  trayState = { kind: "none" };
}

/** Opens a workspace of the list in the window. A board that cannot be opened is said beside the list, in words. True when its board is open. */
function openWorkspace(dir: string, project?: string): Promise<boolean> {
  return oneAtATime(() => openNow(dir, project));
}

async function openNow(dir: string, project?: string): Promise<boolean> {
  const workspace = store.find(dir);
  selected = workspace?.dir ?? dir;
  const checked = checkBoardFolder(dir);
  if (!checked.ok) {
    if (board && sameFolder(board.dir, dir)) await closeBoard();
    waiting.set(keyOf(dir), { kind: "problem", reason: homeWords(checked.reason) });
    setContent({ kind: "problem", title: `${workspace?.name ?? path.basename(dir)} cannot be opened`, reason: homeWords(checked.reason), ...(workspace ? { id: workspace.dir } : {}) });
    refreshMenus();
    return false;
  }
  const address = (base: string): string => (project ? `${base}?project=${encodeURIComponent(project)}` : base);
  if (board && sameFolder(board.dir, checked.dir)) {
    if (project && boardView) await boardView.webContents.loadURL(address(board.session.url)).catch(() => undefined);
    setContent({ kind: "board" });
    return true;
  }
  const previous = board?.dir;
  await closeBoard();
  if (previous) waiting.delete(keyOf(previous));
  setContent({ kind: "loading", name: checked.name });
  let opened: BoardSession;
  try {
    const port = readAppState().port;
    const known = workspace?.dir ?? checked.dir;
    opened = await startBoardSession({
      dir: checked.dir,
      pageDir: pageDir(),
      ...(port ? { port } : {}),
      log,
      // The workspace's projects, wherever their folders are: a file in any of them is attached in the workspace's form.
      projects: () => store.find(known)?.projects ?? [],
      ...(TEST ? { home: HOME } : {})
    });
  } catch (error) {
    trayState = { kind: "none" };
    setContent({ kind: "problem", title: `${checked.name} cannot be opened`, reason: homeWords(message(error)), ...(workspace ? { id: workspace.dir } : {}) });
    refreshMenus();
    return false;
  }
  writeAppState({ port: opened.port });
  store.opened(workspace?.dir ?? checked.dir, checked.name);
  const name = checked.name;
  const watch: BoardWatch = new BoardWatch(opened.url, (result) => counted(watch, name, result), { log });
  board = { dir: workspace?.dir ?? checked.dir, session: opened, watch, name };
  trayState = { kind: "reading", name };
  watch.start();
  refreshMenus();
  if (!window) createWindow();
  try {
    await boardView?.webContents.loadURL(address(opened.url));
  } catch (error) {
    log(`Pinboard: the window did not load the board: ${message(error)}`);
  }
  setContent({ kind: "board" });
  if (previous) refreshClosed();
  return true;
}

/**
 * A folder given on the command line (or by a second start): a board is added to the list as a
 * workspace and opened; a project of a workspace opens that workspace on it; a folder with no board
 * opens New workspace with the folder filled in; anything else is refused in words.
 */
async function openFolder(folder: string): Promise<void> {
  const resolved = path.resolve(folder);
  const checked = checkBoardFolder(resolved);
  if (checked.ok) {
    let workspace = store.find(checked.dir);
    if (!workspace) {
      const root = rootOfBoard(checked.dir);
      try {
        workspace = store.add({ dir: checked.dir, name: checked.name, project: { name: defaultProjectName(root), folder: root } });
      } catch (error) {
        await outside.tell("That folder cannot be added", message(error));
        return;
      }
    }
    showWindow();
    await openWorkspace(workspace.dir);
    return;
  }
  const project = store.projectAt(resolved);
  if (project) {
    showWindow();
    await openWorkspace(project.workspace.dir, project.project.name);
    return;
  }
  if (checked.kind === "no-board") {
    knownFolders.add(resolved);
    sendRequest({ kind: "new-workspace", folder: folderInfo(resolved) });
    return;
  }
  await outside.tell(checked.kind === "two-boards" ? "That folder holds two boards" : "That folder is not a board", homeWords(checked.reason));
}

// ---------------------------------------------------------------------------------------------
// The `pinboard` command (launcher.ts writes it, commandPlace.ts says where)

/** The running app as its launcher names it: its runtime, its bundled command, packed or the sources. */
function appSelf(): AppSelf {
  const cli = app.isPackaged ? path.join(process.resourcesPath, "pinboard-cli", "cli.js") : path.join(appRoot(), "build", "cli.js");
  return { runtime: process.execPath, cli, packed: app.isPackaged };
}

/** The launcher's text as this copy of the app writes it. */
function launcherWanted(): string {
  const self = appSelf();
  return launcherText({ runtime: self.runtime, cli: self.cli, workspaces: store.file }, process.platform);
}

/** The person's login shell: the environment's, else the system's record of the user. */
function loginShell(): string | undefined {
  if (TEST) return process.env.PINBOARD_DESKTOP_SHELL ?? "/bin/zsh";
  if (process.env.SHELL) return process.env.SHELL;
  try {
    return os.userInfo().shell ?? undefined;
  } catch {
    return undefined;
  }
}

/** The PATH of a terminal of the person's shell, read once, and again after the app changed a settings file (the app's own PATH may be the Finder's short one). */
let loginPath: Promise<string | undefined> | undefined;

/**
 * Where the command may go and the PATH a new terminal gets. The test gives them all
 * (PINBOARD_DESKTOP_PATH, PINBOARD_DESKTOP_SHELL, and PINBOARD_DESKTOP_COMMAND_FOLDERS for the
 * package managers' folders): it never reads the person's home, a real PATH folder, or runs a shell.
 */
async function commandSettingNow(withPath = true): Promise<CommandSetting> {
  const localAppData = TEST ? undefined : process.env.LOCALAPPDATA;
  if (TEST) {
    const extra = (process.env.PINBOARD_DESKTOP_COMMAND_FOLDERS ?? "").split(path.delimiter).filter((entry) => entry !== "");
    return commandSetting({
      platform: process.platform,
      home: HOME,
      pathValue: process.env.PINBOARD_DESKTOP_PATH,
      shell: loginShell(),
      candidates: process.platform === "win32" ? [] : [path.join(HOME, ".local", "bin"), path.join(HOME, "bin"), ...extra]
    });
  }
  let login: string | undefined;
  if (withPath && process.platform !== "win32") {
    loginPath ??= loginShellPath(loginShell());
    login = await loginPath;
  }
  return commandSetting({ platform: process.platform, home: HOME, pathValue: login ?? process.env.PATH, pathKnown: process.platform === "win32" || login !== undefined, shell: loginShell(), ...(localAppData ? { localAppData } : {}) });
}

let commandRecord: CommandRecord;

async function launcherInfo(): Promise<LauncherInfo> {
  return commandInfo(await commandSettingNow(), launcherWanted(), appSelf(), commandRecord);
}

/** At start: the app's own launcher, wherever it is, written again when it runs a copy of the app that is gone (or, packed, another copy). */
/**
 * The `codelead` command on the PATH of the person's terminal (the login shell's PATH, as for the
 * `pinboard` command: an app started from the Finder has a short one), or undefined. The app offers
 * CodeLead only where it is installed, or on a board that has it (agents.ts, `offers`). Read at start
 * and again when New workspace or Manage opens; the list is pushed again when it changes.
 */
let codeleadCommand: string | undefined;

async function readCodeleadCommand(): Promise<void> {
  try {
    const found = findOnPath("codelead", await commandSettingNow());
    if (found !== codeleadCommand) {
      codeleadCommand = found;
      pushState();
    }
  } catch (error) {
    log(`Pinboard: looking for the codelead command: ${message(error)}`);
  }
}

/** What decides whether CodeLead is offered here: its command on this computer, and the board's agents. */
function offerHere(onBoard: readonly string[] = []): Offer {
  return { codeleadInstalled: codeleadCommand !== undefined, onBoard };
}

async function repairCommandAtStart(): Promise<void> {
  try {
    const repaired = repairLaunchers(await commandSettingNow(false), launcherWanted(), appSelf());
    for (const entry of repaired) {
      if (entry.why) commandRecord.noteRepaired({ at: new Date().toISOString(), why: entry.why, file: entry.file });
      log(`Pinboard: the pinboard command in ${shown(entry.file)} was written again${entry.why === "moved" ? ": the app had moved" : entry.why === "another-copy" ? ": another copy of the app ran it" : ""}.`);
    }
  } catch (error) {
    log(`Pinboard: checking the pinboard command: ${message(error)}`);
  }
}

/** A change to a settings file changes what a new terminal's PATH is: it is read again. */
function forgetLoginPath(): void {
  loginPath = undefined;
}

async function changeCommand(work: (setting: CommandSetting) => { said: string[]; failed: string[] }): Promise<Result> {
  let result: Result;
  try {
    const done = work(await commandSettingNow());
    result = { ok: done.failed.length === 0, done: done.said.map(homeWords), failed: done.failed.map(homeWords), messages: [] };
  } catch (error) {
    result = { ok: false, done: [], failed: [homeWords(message(error))], messages: [] };
  }
  forgetLoginPath();
  result.launcher = await launcherInfo();
  return result;
}

// ---------------------------------------------------------------------------------------------
// What the app's page asks (shellContract.ts)

async function setup(): Promise<SetupContext> {
  return { store, home: HOME, platform: process.platform, command: { setting: await commandSettingNow(), text: launcherWanted(), record: commandRecord } };
}

/** What firstMessages needs: no command, no PATH. */
function plainSetup(): SetupContext {
  return { store, home: HOME, platform: process.platform };
}

function person(): Participant {
  return defaultParticipants(TEST ? process.env.PINBOARD_DESKTOP_USER_NAME : undefined)[0]!;
}

class Refusal extends Error {}

const text = (value: unknown, what: string): string => {
  if (typeof value !== "string") throw new Refusal(`${what} is missing.`);
  return value;
};

function workspaceNamed(id: unknown): Workspace {
  const workspace = store.find(text(id, "The workspace"));
  if (!workspace) throw new Refusal("That workspace is not in the list any more.");
  return workspace;
}

function cleanName(value: unknown): string {
  const name = text(value, "The name").replace(/\s+/g, " ").trim();
  if (name === "") throw new Refusal("Give the workspace a name.");
  if (name.length > 80) throw new Refusal("The name is longer than 80 characters.");
  return name;
}

function givenFolder(value: unknown): string {
  const folder = path.resolve(text(value, "The folder"));
  if (!knownFolders.has(folder)) throw new Refusal("Choose the folder again.");
  return folder;
}

function projectFolder(workspace: Workspace, value: unknown): string {
  const folder = text(value, "The folder");
  const project = workspace.projects.find((entry) => sameFolder(entry.folder, folder));
  if (!project) throw new Refusal("That folder is not a project of this workspace.");
  return project.folder;
}

function knownAgent(value: unknown): string {
  const id = text(value, "The agent");
  if (!agentOf(id)) throw new Refusal(`Pinboard does not know the agent ${id}.`);
  return id;
}

/** An agent the app offers here (`offers`): CodeLead only where its command is installed or the board has it already. */
function offeredAgent(value: unknown, onBoard: readonly string[] = []): string {
  const id = knownAgent(value);
  if (!offers({ id }, offerHere(onBoard))) {
    throw new Refusal("CodeLead is not installed on this computer: the app found no codelead command on your terminal's PATH. Install CodeLead, then open this screen again.");
  }
  return id;
}

function folderInfo(folder: string): FolderInfo {
  const checked = checkBoardFolder(folder);
  const base: FolderInfo = { folder, folderShown: shown(folder), name: path.basename(folder) || "workspace", projectName: defaultProjectName(folder) };
  if (checked.ok) {
    const root = rootOfBoard(checked.dir);
    const listed = store.find(checked.dir);
    return {
      ...base,
      folder: root,
      folderShown: shown(root),
      name: checked.name,
      projectName: listed?.projects[0]?.name ?? defaultProjectName(root),
      board: { name: checked.name, dirShown: shown(checked.dir) },
      ...(listed ? { problem: `This folder is the workspace ${listed.name} already.` } : {})
    };
  }
  const project = store.projectAt(folder);
  if (project) return { ...base, problem: `This folder is the project ${project.project.name} of the workspace ${project.workspace.name} already.` };
  if (checked.kind === "no-board") return base;
  return { ...base, problem: homeWords(checked.reason) };
}

/** The change New workspace makes for what the person gave. */
function workspaceChange(input: NewWorkspaceInput): Change {
  const folder = givenFolder(input.folder);
  const name = cleanName(input.name);
  const projectName = text(input.projectName, "The project's name").trim();
  const refusal = projectNameRefusal(projectName);
  if (refusal) throw new Refusal(`${refusal}.`);
  const agents = [...new Set((Array.isArray(input.agents) ? input.agents : []).map((agent) => offeredAgent(agent)))];
  const checked = checkBoardFolder(folder);
  if (checked.ok) return { dir: checked.dir, addWorkspace: { name: checked.name, project: { name: projectName, folder: rootOfBoard(checked.dir) } } };
  if (checked.kind !== "no-board") throw new Refusal(checked.reason);
  // A new board goes in docs/pinboard; a folder with a board in docs/codelead/board was added as it is, above.
  const dir = path.join(folder, ...NEW_BOARD_FOLDER.split("/"));
  return {
    dir,
    newBoard: { name, person: person() },
    addWorkspace: { name, project: { name: projectName, folder } },
    addAgents: agents,
    writeText: agents.map((agent) => ({ folder, agent })),
    launcher: input.launcher === true
  };
}

async function preview(build: () => Change): Promise<Preview> {
  try {
    const change = build();
    const described = describeChange(change.launcher ? await setup() : plainSetup(), change);
    return { ...described, problems: described.problems.map(homeWords) };
  } catch (error) {
    return { items: [], problems: [homeWords(message(error))] };
  }
}

async function apply(build: () => Change, messagesFor: (change: Change) => Array<{ folder: string; agent: string }>): Promise<Result> {
  let change: Change;
  try {
    change = build();
  } catch (error) {
    return { ok: false, done: [], failed: [message(error)], messages: [] };
  }
  const applied = applyChange(change.launcher ? await setup() : plainSetup(), change);
  const ok = applied.done.length > 0 || applied.failed.length === 0;
  const result: Result = { ok, id: change.dir, done: applied.done.map(homeWords), failed: applied.failed.map(homeWords), messages: ok ? firstMessages(plainSetup(), change.dir, messagesFor(change)) : [] };
  if (applied.lineAdded) {
    forgetLoginPath();
    result.lineAdded = shown(applied.lineAdded);
  }
  if (change.launcher) result.launcher = await launcherInfo();
  refreshMenus();
  return result;
}

const plain = (done: string[] = [], failed: string[] = []): Result => ({ ok: failed.length === 0, done, failed, messages: [] });

function details(workspace: Workspace): WorkspaceDetails {
  const checked = checkBoardFolder(workspace.dir);
  if (!checked.ok) throw new Refusal(checked.reason);
  const ctx = boardContext({ dir: checked.dir });
  const { config } = readBoardConfig(ctx.dir);
  const agents = config.participants.filter((entry) => entry.kind === "agent");
  const workspaceFolder = workspaceOf(ctx.root, config);
  const projects: ProjectDetails[] = workspace.projects.map((project, index) => {
    const holdsBoard = index === 0;
    const boardFolder = holdsBoard ? boardFolderIn(project.folder, checked.dir) : undefined;
    return {
      name: project.name,
      folder: project.folder,
      folderShown: shown(project.folder),
      holdsBoard,
      missing: !fs.existsSync(project.folder),
      citable: realOf(path.join(workspaceFolder, project.name)) === realOf(project.folder),
      agents: agents.flatMap((participant) => {
        const agent = agentOf(participant.id);
        if (!agent) return [];
        const file = blockFileOf(agent);
        const there = file !== undefined && hasBlock(readText(realFile(path.join(project.folder, file))));
        return [
          {
            id: agent.id,
            name: agent.name,
            text: file === undefined ? ("none" as const) : there ? ("present" as const) : ("missing" as const),
            ...(file ? { file } : {}),
            message: agent.first({ workspace: config.name, project: project.name, holdsBoard, boardDir: workspace.dir, ...(boardFolder !== undefined ? { boardFolder } : {}) })
          }
        ];
      })
    };
  });
  return {
    id: workspace.dir,
    name: config.name,
    boardShown: shown(checked.dir),
    person: personName(config.participants),
    workspaceFolderShown: shown(workspaceFolder),
    agents: agents.map((entry) => ({ id: entry.id, name: entry.name, known: agentOf(entry.id) !== undefined })),
    addable: offeredAgents(offerHere(agents.map((entry) => entry.id)))
      .filter((agent) => !agents.some((entry) => entry.id === agent.id))
      .map((agent) => ({ id: agent.id, name: agent.name, does: agent.does })),
    projects
  };
}

function personName(participants: Participant[]): string {
  const found = participants.find((entry) => entry.kind === "person");
  return found ? `${found.name} (${found.id})` : "nobody";
}

/** Each method of the contract (shellContract.ts); its arguments come from the page, so each is checked here. */
const methods: Record<MethodName, (...args: unknown[]) => unknown> = {
  ready: () => {
    shellReady = true;
    void readCodeleadCommand();
    const requests = pendingRequests.splice(0);
    return { state: shellState(), requests };
  },
  open: (id) => {
    const workspace = workspaceNamed(id);
    return openWorkspace(workspace.dir);
  },
  openOnBoard: (id, project) => {
    const workspace = workspaceNamed(id);
    const name = text(project, "The project");
    if (!workspace.projects.some((entry) => entry.name === name)) throw new Refusal("That project is not in this workspace.");
    return openWorkspace(workspace.dir, name);
  },
  chooseFolder: async () => {
    void readCodeleadCommand();
    const start = store.list()[0]?.projects[0]?.folder;
    const folder = await outside.chooseFolder(window, start ? path.dirname(start) : undefined);
    if (folder === undefined) return null;
    const resolved = path.resolve(folder);
    knownFolders.add(resolved);
    const info = folderInfo(resolved);
    knownFolders.add(info.folder);
    return info;
  },
  previewWorkspace: (input) => preview(() => workspaceChange(input as NewWorkspaceInput)),
  createWorkspace: async (input) => {
    const result = await apply(
      () => workspaceChange(input as NewWorkspaceInput),
      (change) => (change.writeText ?? []).map((entry) => ({ folder: entry.folder, agent: entry.agent }))
    );
    if (result.ok && result.id) {
      waiting.delete(keyOf(result.id));
      void openWorkspace(result.id);
    }
    return result;
  },
  details: (id) => {
    void readCodeleadCommand();
    try {
      return details(workspaceNamed(id));
    } catch (error) {
      return { problem: message(error) };
    }
  },
  rename: (id, value) => {
    const workspace = workspaceNamed(id);
    const name = cleanName(value);
    const done: string[] = [];
    const failed: string[] = [];
    try {
      if (renameBoard(boardContext({ dir: workspace.dir }), name)) done.push(`board.json: the workspace is called ${name}.`);
      store.rename(workspace.dir, name);
    } catch (error) {
      return plain([], [message(error)]);
    }
    // The agents' notes name the workspace: each one there is written again with the new name.
    const config = readBoardConfig(workspace.dir).config;
    workspace.projects.forEach((project, index) => {
      for (const participant of config.participants) {
        const agent = agentOf(participant.id);
        const file = agent ? blockFileOf(agent) : undefined;
        if (!agent || file === undefined) continue;
        const target = path.join(project.folder, file);
        try {
          if (!hasBlock(readText(realFile(target)))) continue;
          const boardFolder = index === 0 ? boardFolderIn(project.folder, workspace.dir) : undefined;
          const block = blockText({ id: agent.id, workspace: name, project: project.name, holdsBoard: index === 0, codeleadGuide: guideNamesCodelead(workspace.dir), ...(boardFolder !== undefined ? { boardFolder } : {}) });
          if (writeBlock(target, block) !== "same") done.push(`${shown(target)}: the note names the new name.`);
        } catch (error) {
          failed.push(`${shown(target)}: ${message(error)}`);
        }
      }
    });
    if (board && sameFolder(board.dir, workspace.dir)) {
      board.name = name;
      if (trayState.kind !== "none") trayState = { ...trayState, name };
    }
    refreshMenus();
    return plain(done, failed);
  },
  reveal: (folder) => {
    const target = text(folder, "The folder");
    if (!store.list().some((workspace) => sameFolder(workspace.dir, target) || workspace.projects.some((project) => sameFolder(project.folder, target)))) throw new Refusal("That folder is not one of the app's.");
    outside.reveal(target);
  },
  previewProject: (id, folder, name) => preview(() => projectChange(workspaceNamed(id), folder, name)),
  addProject: (id, folder, name) => {
    const workspace = workspaceNamed(id);
    return apply(
      () => projectChange(workspace, folder, name),
      (change) => agentsOfBoard(workspace).map((agent) => ({ folder: change.addProject!.folder, agent }))
    );
  },
  removeProject: (id, folder) => {
    const workspace = workspaceNamed(id);
    try {
      store.removeProject(workspace.dir, projectFolder(workspace, folder));
    } catch (error) {
      if (error instanceof StoreRefusal || error instanceof Refusal) return plain([], [error.message]);
      throw error;
    }
    refreshMenus();
    return plain(["The project left the workspace's list. Its folder and its files stay as they are."]);
  },
  previewAgent: (id, agent) => preview(() => agentChange(workspaceNamed(id), agent)),
  addAgent: (id, agent) => {
    const workspace = workspaceNamed(id);
    return apply(
      () => agentChange(workspace, agent),
      (change) => workspace.projects.map((project) => ({ folder: project.folder, agent: change.addAgents![0]! }))
    );
  },
  previewRemoveAgent: (id, agent) => preview(() => agentRemoval(workspaceNamed(id), agent)),
  removeAgent: (id, agent) => apply(() => agentRemoval(workspaceNamed(id), agent), () => []),
  previewText: (id, folder, agent, on) => preview(() => textChange(workspaceNamed(id), folder, agent, on === true)),
  setText: (id, folder, agent, on) =>
    apply(
      () => textChange(workspaceNamed(id), folder, agent, on === true),
      (change) => change.writeText ?? []
    ),
  forget: async (id) => {
    const workspace = workspaceNamed(id);
    if (board && sameFolder(board.dir, workspace.dir)) {
      await closeBoard();
      setContent({ kind: "choose" });
    }
    if (selected && sameFolder(selected, workspace.dir)) {
      selected = board?.dir;
      setContent(board ? { kind: "board" } : { kind: "choose" });
    }
    store.forget(workspace.dir);
    waiting.delete(keyOf(workspace.dir));
    refreshMenus();
    return plain([`${workspace.name} left the list. Its board and every file of its projects stay as they are.`]);
  },
  copy: (value) => outside.copy(text(value, "The text")),
  launcher: () => launcherInfo(),
  installLauncher: () => apply(() => ({ dir: board?.dir ?? store.list()[0]?.dir ?? HOME, launcher: true }), () => []),
  removeLauncherLine: () => changeCommand((setting) => removeLines(setting, commandRecord)),
  removeLauncher: () => changeCommand((setting) => removeCommand(setting, commandRecord)),
  cover: (value) => {
    covered = value === true;
    layout();
  },
  collapse: (value) => setCollapsed(value === true)
};

function agentsOfBoard(workspace: Workspace): string[] {
  try {
    return readBoardConfig(workspace.dir)
      .config.participants.filter((entry) => entry.kind === "agent" && agentOf(entry.id) !== undefined)
      .map((entry) => entry.id);
  } catch {
    return [];
  }
}

function projectChange(workspace: Workspace, folderValue: unknown, nameValue: unknown): Change {
  const folder = givenFolder(folderValue);
  const name = text(nameValue, "The project's name").trim();
  const problem = store.projectProblem(workspace.dir, { name, folder });
  if (problem) throw new Refusal(problem);
  return { dir: workspace.dir, addProject: { name, folder }, writeText: agentsOfBoard(workspace).map((agent) => ({ folder, agent })) };
}

function agentChange(workspace: Workspace, agentValue: unknown): Change {
  const agent = offeredAgent(agentValue, agentsOfBoard(workspace));
  return { dir: workspace.dir, addAgents: [agent], writeText: workspace.projects.map((project) => ({ folder: project.folder, agent })) };
}

function agentRemoval(workspace: Workspace, agentValue: unknown): Change {
  const agent = knownAgent(agentValue);
  return { dir: workspace.dir, removeAgent: agent, removeText: workspace.projects.map((project) => ({ folder: project.folder, agent })) };
}

function textChange(workspace: Workspace, folderValue: unknown, agentValue: unknown, on: boolean): Change {
  const folder = projectFolder(workspace, folderValue);
  const agent = knownAgent(agentValue);
  return on ? { dir: workspace.dir, addAgents: [agent], writeText: [{ folder, agent }] } : { dir: workspace.dir, removeText: [{ folder, agent }] };
}

function fromShell(event: IpcMainInvokeEvent): boolean {
  if (!window || event.sender !== window.webContents) return false;
  try {
    const url = new URL(event.senderFrame?.url ?? "");
    return url.protocol === `${SHELL_SCHEME}:` && url.host === "shell";
  } catch {
    return false;
  }
}

ipcMain.handle(CALL, async (event, method: unknown, ...args: unknown[]) => {
  if (!fromShell(event)) throw new Error("Refused: only the app's own page may call.");
  if (typeof method !== "string" || !Object.prototype.hasOwnProperty.call(methods, method)) throw new Error(`Refused: there is no method ${String(method)}.`);
  try {
    return await (methods[method as MethodName] as (...rest: unknown[]) => unknown)(...args);
  } catch (error) {
    if (error instanceof Refusal) return { ok: false, done: [], failed: [error.message], messages: [], items: [], problems: [error.message] };
    log(`Pinboard: ${method}: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`);
    return { ok: false, done: [], failed: [homeWords(message(error))], messages: [], items: [], problems: [homeWords(message(error))] };
  }
});

// ---------------------------------------------------------------------------------------------
// The board page's bridge (boardPreload.ts): the file dialog, and opening or showing an attachment

const HOST_PICK = "pinboard-host:pick";
const HOST_OPEN = "pinboard-host:open";
const HOST_REVEAL = "pinboard-host:reveal";
const NOT_AN_ATTACHMENT = "That is not an attachment of a card on this board.";

/** True when a call comes from the board's view, from the open board's own origin, in its main frame. */
function fromBoard(event: IpcMainInvokeEvent): boolean {
  if (!boardView || !board || event.sender !== boardView.webContents) return false;
  const frame = event.senderFrame;
  if (!frame || frame.parent !== null) return false;
  try {
    return new URL(frame.url).origin === board.session.origin;
  } catch {
    return false;
  }
}

function refFrom(value: unknown): AttachmentRef | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const entry = value as Record<string, unknown>;
  if ((typeof entry.card !== "string" && typeof entry.card !== "number") || typeof entry.attachment !== "string" || entry.attachment === "") return undefined;
  if (entry.index !== undefined && (typeof entry.index !== "number" || !Number.isInteger(entry.index) || entry.index < 0)) return undefined;
  return { card: entry.card, attachment: entry.attachment, ...(typeof entry.index === "number" ? { index: entry.index } : {}) };
}

/**
 * The file of an attachment the page named: the card read through the package's core, the
 * attachment found on it by its label (and its place in the list), its file found by the package's
 * rules (the repository, the workspace's projects, the home folder, the board's copies). Never a path
 * from the page. Anything else is refused, in words.
 */
function attachmentFile(value: unknown): { file: string; folder: boolean; lines?: string } | { words: string } {
  const ref = refFrom(value);
  if (!ref || !board) return { words: NOT_AN_ATTACHMENT };
  try {
    const ctx = boardContext({ dir: board.dir, ...(TEST ? { home: HOME } : {}) });
    const id = parseCardId(String(ref.card));
    if (id === undefined) return { words: NOT_AN_ATTACHMENT };
    const attachment = attachmentOfCard(getCard(ctx, id).card.attachments, ref);
    if (!attachment) return { words: NOT_AN_ATTACHMENT };
    const { config } = readBoardConfig(ctx.dir);
    const places = { root: ctx.root, workspace: workspaceOf(ctx.root, config), home: ctx.home, projects: store.find(board.dir)?.projects ?? [], board: ctx.dir };
    const found = fileOfAttachment(places, attachment);
    if ("words" in found) return found;
    return { ...found, ...(attachment.lines ? { lines: attachment.lines } : {}) };
  } catch {
    return { words: NOT_AN_ATTACHMENT };
  }
}

ipcMain.handle(HOST_PICK, async (event) => {
  if (!fromBoard(event)) throw new Error("Refused: only the board's page may ask.");
  return outside.chooseFiles(window);
});

ipcMain.handle(HOST_OPEN, async (event, value: unknown) => {
  if (!fromBoard(event)) throw new Error("Refused: only the board's page may ask.");
  const found = attachmentFile(value);
  if ("words" in found) return { done: false, words: found.words };
  const action = openAction(found.file, found.folder, found.lines);
  switch (action.kind) {
    case "open": {
      const problem = await outside.openPath(action.file);
      return problem ? { done: false, words: problem } : { done: true };
    }
    case "editor":
      outside.openExternal(action.href);
      return { done: true };
    case "reveal":
      outside.reveal(action.file);
      return { done: true, ...(action.words ? { words: action.words } : {}) };
    case "refused":
      return { done: false, words: action.words };
  }
});

ipcMain.handle(HOST_REVEAL, async (event, value: unknown) => {
  if (!fromBoard(event)) throw new Error("Refused: only the board's page may ask.");
  const found = attachmentFile(value);
  if ("words" in found) return { done: false, words: found.words };
  outside.reveal(found.file);
  return { done: true };
});

// ---------------------------------------------------------------------------------------------
// Start and quit

/** True once the first workspace is open (or the list shown): macOS's `activate` comes at launch too. */
let started = false;

async function start(requested: string | undefined): Promise<void> {
  store = new WorkspaceStore(app.getPath("userData"));
  commandRecord = new CommandRecord(app.getPath("userData"));
  await repairCommandAtStart();
  void readCodeleadCommand();
  collapsed = readAppState().collapsed === true;
  harden(session.defaultSession, (url) => requestAllowed(url, currentOrigin()));
  shellSession = setUpShellSession();
  // Packed, the Dock shows the bundle's own icon (assets/icon.icns); from the sources it would show Electron's.
  const dockIcon = MAC && !app.isPackaged ? appIcon() : undefined;
  if (dockIcon) app.dock?.setIcon(dockIcon);
  tray = new Tray(MAC ? iconOf("template", 16) : iconOf("color", 16));
  if (!MAC) tray.on("click", showWindow);
  refreshMenus();
  createWindow();
  nativeTheme.on("updated", () => {
    window?.setBackgroundColor(darkGround());
    boardView?.setBackgroundColor(darkGround());
  });
  try {
    if (requested !== undefined) await openFolder(requested);
    else {
      const list = store.list();
      const order = [...store.recent(list.length), ...list.filter((workspace) => workspace.opened === undefined)];
      const last = order.find((workspace) => checkBoardFolder(workspace.dir).ok);
      if (last) await openWorkspace(last.dir);
      else setContent({ kind: "choose" });
    }
  } finally {
    started = true;
    refreshClosed();
  }
}

if (TEST) {
  (globalThis as Record<string, unknown>).__pinboardDesktop = {
    tray: () => ({ ...shownWords, menu: tray ? trayMenu(shownWords).items.map((item) => item.label) : [] }),
    board: () => (board ? { dir: board.dir, url: board.session.url, name: board.name } : null),
    recorded: () => JSON.parse(JSON.stringify(recorded)) as typeof recorded,
    /** The folder the next folder dialog answers with (null: Cancel). */
    answerFolder: (folder: string | null) => {
      testFolders.push(folder);
    },
    /** The files the next file dialog (Choose files… on a card) answers with (null: Cancel). */
    answerFiles: (files: string[] | null) => {
      testFiles.push(files);
    },
    workspaces: () => JSON.parse(JSON.stringify(store.list())) as Workspace[],
    shellState: () => JSON.parse(JSON.stringify(shellState())) as ShellState,
    boardShown: () => (boardView ? { visible: boardView.getVisible(), bounds: boardView.getBounds() } : null),
    /** The board's view as a PNG, for the test's pictures of the whole window. */
    capture: async () => (boardView && boardView.getVisible() ? (await boardView.webContents.capturePage()).toPNG().toString("base64") : null),
    appIcon: () => {
      const icon = appIcon();
      return icon ? icon.getSize() : null;
    },
    preferences: () => ({ ...PREFERENCES }),
    /** The board view's own preferences (its preload: the attachment bridge). */
    boardPreferences: () => {
      const held = boardPreferences();
      return { ...held, preload: held.preload ? path.basename(held.preload) : null };
    },
    applicationMenu: () => Menu.getApplicationMenu()?.items.map((item) => ({ label: item.label, items: item.submenu?.items.map((entry) => entry.label) ?? [] })) ?? []
  };
}

const requested = folderFromArgv(process.argv, process.defaultApp === true, process.cwd());

app.enableSandbox();
if (!app.requestSingleInstanceLock({ folder: requested ?? null })) {
  // Another Pinboard runs for this user: it has been told (second-instance), and shows the folder given.
  app.quit();
} else {
  app.on("second-instance", (_event, argv, workingDirectory, additionalData) => {
    const sent = (additionalData as { folder?: unknown } | null)?.folder;
    const folder = typeof sent === "string" ? sent : folderFromArgv(argv, process.defaultApp === true, workingDirectory);
    void (async () => {
      if (folder !== undefined) await openFolder(folder);
      else showWindow();
    })();
  });
  app.on("web-contents-created", (_event, contents) => {
    if (shellSession && contents.session === shellSession) guardShell(contents);
    else guardBoard(contents);
  });
  app.on("activate", () => {
    if (started) showWindow();
  });
  // The window hides rather than closes; at Quit every window closes and the app ends here.
  app.on("window-all-closed", () => {
    if (quitting) app.quit();
  });
  app.on("before-quit", (event) => {
    quitting = true;
    if (stopped) return;
    event.preventDefault();
    void (async () => {
      try {
        if (window) keepWindowPlace(window);
        await closeBoard();
      } catch (error) {
        log(`Pinboard: stopping the board's server: ${message(error)}`);
      } finally {
        stopped = true;
        tray?.destroy();
        tray = undefined;
        app.quit();
      }
    })();
  });
  for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => app.quit());
  app
    .whenReady()
    .then(() => start(requested))
    .catch((error: unknown) => {
      log(`Pinboard could not start: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`);
      app.quit();
    });
}
