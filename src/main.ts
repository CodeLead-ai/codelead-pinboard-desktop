import path from "node:path";
import {
  app,
  BrowserWindow,
  dialog,
  Menu,
  nativeImage,
  screen,
  session,
  shell,
  Tray,
  type MenuItemConstructorOptions,
  type NativeImage,
  type OpenDialogOptions,
  type Session,
  type WebContents,
  type WebPreferences
} from "electron";
import { folderFromArgv } from "./arguments.js";
import { checkBoardFolder } from "./boardFolder.js";
import { startBoardSession, type BoardSession } from "./boardSession.js";
import { BoardWatch, type WatchResult } from "./boardWatch.js";
import { markPng, type IconStyle } from "./icon.js";
import { readJsonFile, writeJsonFile } from "./jsonFile.js";
import { navigationOf, requestAllowed } from "./navigation.js";
import { boardOffer, createBoard } from "./newBoard.js";
import { RecentBoards, sameFolder, type RecentBoard } from "./recentBoards.js";
import { trayWords, type TrayState, type TrayWords } from "./trayWords.js";
import { MIN_SIZE, parseWindowState, windowPlacement, type WindowState } from "./windowState.js";

/**
 * Pinboard's desktop app: one board's page in a window of its own, served by the package's own board
 * server in this process (127.0.0.1, a free port), and what waits on the person in the menu bar
 * (macOS) or the tray (Windows). The page is the package's built page, unchanged; the app adds the
 * window, the counts, the folder dialog, the offer to create a board in a folder that has none, and
 * the recent boards.
 *
 * The window is a plain browser of that one origin: no preload, no Node, sandboxed. Whatever would
 * take it elsewhere is refused there and handed to the system (navigation.ts).
 *
 * PINBOARD_DESKTOP_TEST=1 (the end-to-end test only) keeps the app's files in
 * PINBOARD_DESKTOP_USER_DATA, records what it would hand to the system or say or ask in a dialog
 * instead of doing it (the answer to the offer of a new board is the test's to set), and exposes what
 * the tray shows as `globalThis.__pinboardDesktop`. Without it, none of that exists.
 */

const TEST = process.env.PINBOARD_DESKTOP_TEST === "1";
const MAC = process.platform === "darwin";
const log = (line: string): void => console.error(line);

if (TEST) {
  const userData = process.env.PINBOARD_DESKTOP_USER_DATA;
  if (!userData || !path.isAbsolute(userData)) {
    console.error("PINBOARD_DESKTOP_TEST needs PINBOARD_DESKTOP_USER_DATA, an absolute folder for the app's own files.");
    app.exit(2);
  } else app.setPath("userData", userData);
}

/** What the app hands to the system: a dialog's words, a question, a folder to choose, an address to open. The test records them instead. */
interface Outside {
  /** Resolves once the person has read it (the folder dialog then comes back, never both at once). */
  tell(message: string, detail: string): Promise<void>;
  /** A question with two buttons, the first the default and the second Cancel; true when the person picks the first. */
  ask(message: string, detail: string, buttons: [string, string]): Promise<boolean>;
  chooseFolder(parent: BrowserWindow | undefined, start: string | undefined): Promise<string | undefined>;
  openExternal(url: string): void;
}

const recorded = { told: [] as Array<{ message: string; detail: string }>, asked: 0, questions: [] as Array<{ message: string; detail: string; buttons: [string, string] }>, opened: [] as string[] };
/** The test's answer to the next questions (Cancel until it says otherwise). */
let testAnswer = false;

const outside: Outside = TEST
  ? {
      tell: async (message, detail) => void recorded.told.push({ message, detail }),
      ask: async (message, detail, buttons) => {
        recorded.questions.push({ message, detail, buttons });
        return testAnswer;
      },
      chooseFolder: async () => {
        recorded.asked += 1;
        return undefined;
      },
      openExternal: (url) => void recorded.opened.push(url)
    }
  : {
      tell: async (message, detail) => {
        const options = { type: "warning" as const, message, detail, buttons: ["OK"] };
        const parent = window;
        await (parent && parent.isVisible() ? dialog.showMessageBox(parent, options) : dialog.showMessageBox(options));
      },
      ask: async (message, detail, buttons) => {
        const options = { type: "question" as const, message, detail, buttons, defaultId: 0, cancelId: 1, noLink: true };
        const parent = window;
        const answer = await (parent && parent.isVisible() ? dialog.showMessageBox(parent, options) : dialog.showMessageBox(options));
        return answer.response === 0;
      },
      chooseFolder: async (parent, start) => {
        const options: OpenDialogOptions = {
          title: "Open a board folder",
          buttonLabel: "Open",
          message: "Choose a board folder, the repository that holds one, or a folder to create a board in.",
          // createDirectory: macOS's dialog offers New Folder (Windows' always does).
          properties: ["openDirectory", "createDirectory"],
          ...(start ? { defaultPath: start } : {})
        };
        const result = parent?.isVisible() ? await dialog.showOpenDialog(parent, options) : await dialog.showOpenDialog(options);
        return result.canceled ? undefined : result.filePaths[0];
      },
      openExternal: (url) => {
        shell.openExternal(url).catch((error: unknown) => log(`Pinboard: could not open ${url}: ${error instanceof Error ? error.message : String(error)}`));
      }
    };

/** The window's preferences: a browser of one origin, nothing more. */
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

interface OpenBoard {
  session: BoardSession;
  watch: BoardWatch;
  name: string;
}

let window: BrowserWindow | undefined;
let tray: Tray | undefined;
let board: OpenBoard | undefined;
let trayState: TrayState = { kind: "none" };
let shownWords: TrayWords = trayWords(trayState);
let quitting = false;
let stopped = false;
let recent: RecentBoards;

const pageDir = (): string => (app.isPackaged ? path.join(process.resourcesPath, "page") : path.join(app.getAppPath(), "build", "page"));
const currentOrigin = (): string | undefined => board?.session.origin;

// ---------------------------------------------------------------------------------------------
// The app's own state: the window's place and the port, in its user-data folder.

interface AppState {
  window?: WindowState;
  port?: number;
}

const stateFile = (): string => path.join(app.getPath("userData"), "app-state.json");

function readAppState(): AppState {
  const value = readJsonFile(stateFile());
  if (typeof value !== "object" || value === null) return {};
  const entry = value as Record<string, unknown>;
  const windowState = parseWindowState(entry.window);
  const port = typeof entry.port === "number" && Number.isInteger(entry.port) && entry.port > 1023 && entry.port < 65536 ? entry.port : undefined;
  return { ...(windowState ? { window: windowState } : {}), ...(port ? { port } : {}) };
}

function writeAppState(change: Partial<AppState>): void {
  try {
    writeJsonFile(stateFile(), { schema: "pinboard.desktop.state/1", ...readAppState(), ...change });
  } catch (error) {
    log(`Pinboard: could not keep the app's state: ${error instanceof Error ? error.message : String(error)}`);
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

/**
 * The application's icon (assets/icon.png, made from assets/icon.svg by `npm run icons`, copied into
 * build/ by the build): the window's on Windows and Linux, and the Dock's on macOS when the app runs
 * from its sources. The packed app carries assets/icon.icns or icon.ico in its bundle instead.
 * Undefined when the file is missing: the window and the Dock keep Electron's own.
 */
function appIcon(): NativeImage | undefined {
  const image = nativeImage.createFromPath(path.join(app.getAppPath(), "build", "icon.png"));
  return image.isEmpty() ? undefined : image;
}

// ---------------------------------------------------------------------------------------------
// The guards: every web contents the app makes (the window, and anything it would open) stays on the app's origin.

function guard(contents: WebContents): void {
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
    else if (decision === "stay" && window) void window.loadURL(url);
    return { action: "deny" };
  });
  contents.on("will-attach-webview", (event) => event.preventDefault());
}

function harden(target: Session): void {
  target.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  target.setPermissionCheckHandler(() => false);
  target.webRequest.onBeforeRequest((details, callback) => callback({ cancel: !requestAllowed(details.url, currentOrigin()) }));
  target.on("will-download", (event) => event.preventDefault());
  if (!MAC) target.setSpellCheckerEnabled(false);
}

// ---------------------------------------------------------------------------------------------
// The window

let saveTimer: NodeJS.Timeout | undefined;

function keepWindowPlace(target: BrowserWindow): void {
  if (target.isDestroyed() || target.isMinimized() || target.isFullScreen()) return;
  writeAppState({ window: { bounds: target.getNormalBounds(), maximized: target.isMaximized() } });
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
    ...(icon ? { icon } : {}),
    webPreferences: { ...PREFERENCES }
  });
  created.once("ready-to-show", () => {
    if (placement.maximized) created.maximize();
    created.show();
  });
  const later = (): void => {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => keepWindowPlace(created), 500);
  };
  created.on("resize", later);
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
  });
  window = created;
  return created;
}

function showWindow(): void {
  if (!board) return;
  const target = window ?? createWindow();
  if (target.webContents.getURL() === "") void target.loadURL(board.session.url);
  if (target.isMinimized()) target.restore();
  target.show();
  target.focus();
}

// ---------------------------------------------------------------------------------------------
// The menu bar's item (macOS) or the tray's icon (Windows), and the application's menu

function folderLabel(entry: RecentBoard): string {
  const parts = entry.dir.split(/[\\/]+/).filter((part) => part !== "");
  const tail = parts.slice(-3).join("/") === "docs/codelead/board" ? parts[parts.length - 4] : parts[parts.length - 1];
  return tail ? `${entry.name} (${tail})` : entry.name;
}

function recentItems(): MenuItemConstructorOptions[] {
  return recent.list().map((entry) => ({
    label: folderLabel(entry),
    type: "checkbox" as const,
    checked: board !== undefined && sameFolder(board.session.dir, entry.dir),
    click: () => void openBoard(entry.dir)
  }));
}

function trayMenu(words: TrayWords): Menu {
  const open = board !== undefined;
  const items: MenuItemConstructorOptions[] = [
    { label: board ? board.name : "Pinboard", enabled: false },
    { label: words.lines[0], enabled: open, click: showWindow },
    ...(words.lines[1] !== "" ? [{ label: words.lines[1], enabled: open, click: showWindow }] : []),
    { type: "separator" },
    { label: "Show the board", enabled: open, click: showWindow },
    { label: "Open a board folder…", click: () => void chooseBoard() },
    { label: "Recent boards", enabled: recent.list().length > 0, submenu: recentItems() },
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
  const template: MenuItemConstructorOptions[] = [
    ...(MAC ? [{ role: "appMenu" as const }] : []),
    {
      label: "File",
      submenu: [
        { label: "Open a Board Folder…", accelerator: "CmdOrCtrl+O", click: () => void chooseBoard() },
        { label: "Open Recent", enabled: recent.list().length > 0, submenu: recentItems() },
        { type: "separator" },
        MAC ? { role: "close" as const } : { role: "quit" as const }
      ]
    },
    { role: "editMenu" },
    {
      label: "View",
      submenu: [
        { role: "reload" },
        ...(app.isPackaged ? [] : [{ role: "toggleDevTools" as const }]),
        { type: "separator" },
        { role: "resetZoom" },
        { role: "zoomIn" },
        { role: "zoomOut" },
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
}

// ---------------------------------------------------------------------------------------------
// Opening a board

function counted(watch: BoardWatch, name: string, result: WatchResult): void {
  if (!board || board.watch !== watch) return;
  trayState = "counts" in result ? { kind: "counted", name, counts: result.counts } : { kind: "problem", name, problem: result.problem };
  renderTray();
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
}

/**
 * Opens the board in a folder in the window. A folder with no board gets the offer to create one
 * there (Cancel writes nothing); any other folder that is not a board is refused, in words. True
 * when a board is open.
 */
function openBoard(folder: string): Promise<boolean> {
  return oneAtATime(() => openNow(folder));
}

/** The offer of a new board in a folder that has none (newBoard.ts). True once the board is there. */
async function offerBoard(folder: string): Promise<boolean> {
  const offer = boardOffer(folder);
  if (!(await outside.ask(offer.message, offer.detail, offer.buttons))) return false;
  try {
    createBoard(offer);
    return true;
  } catch (error) {
    await outside.tell("The board cannot be created", error instanceof Error ? error.message : String(error));
    return false;
  }
}

async function openNow(folder: string): Promise<boolean> {
  let checked = checkBoardFolder(folder);
  if (!checked.ok && checked.kind === "no-board") {
    if (!(await offerBoard(folder))) return false;
    checked = checkBoardFolder(folder);
  }
  if (!checked.ok) {
    await outside.tell("That folder is not a board", checked.reason);
    return false;
  }
  if (board && sameFolder(board.session.dir, checked.dir)) {
    showWindow();
    return true;
  }
  await closeBoard();
  let opened: BoardSession;
  try {
    const port = readAppState().port;
    opened = await startBoardSession({ dir: checked.dir, pageDir: pageDir(), ...(port ? { port } : {}), log });
  } catch (error) {
    // The board shown before is closed already: its page would answer nothing, so the window goes too.
    window?.hide();
    trayState = { kind: "none" };
    refreshMenus();
    await outside.tell("The board cannot be opened", error instanceof Error ? error.message : String(error));
    return false;
  }
  writeAppState({ port: opened.port });
  recent.remember(checked.dir, checked.name);
  const name = checked.name;
  const watch: BoardWatch = new BoardWatch(opened.url, (result) => counted(watch, name, result), { log });
  board = { session: opened, watch, name };
  trayState = { kind: "reading", name };
  refreshMenus();
  watch.start();
  const target = window ?? createWindow();
  try {
    await target.loadURL(opened.url);
  } catch (error) {
    log(`Pinboard: the window did not load the board: ${error instanceof Error ? error.message : String(error)}`);
  }
  showWindow();
  return true;
}

let choosing = false;

/** The folder dialog, again after a folder that is not a board (or a new board declined), until a board opens or the person cancels. */
async function chooseBoard(): Promise<boolean> {
  if (choosing) return false;
  choosing = true;
  try {
    for (;;) {
      const last = recent.list()[0];
      const folder = await outside.chooseFolder(window, last ? path.dirname(last.dir) : undefined);
      if (folder === undefined) return false;
      if (await openBoard(folder)) return true;
    }
  } finally {
    choosing = false;
  }
}

/** The last board opened, when it is still a board; one that is gone is forgotten without a word. */
function lastBoard(): string | undefined {
  for (const entry of recent.list()) {
    if (checkBoardFolder(entry.dir).ok) return entry.dir;
    recent.forget(entry.dir);
  }
  return undefined;
}

// ---------------------------------------------------------------------------------------------
// Start and quit

/** True once the first board is open (or the first dialog answered): macOS's `activate` comes at launch too. */
let started = false;

async function start(requested: string | undefined): Promise<void> {
  recent = new RecentBoards(app.getPath("userData"));
  harden(session.defaultSession);
  // Packed, the Dock shows the bundle's own icon (assets/icon.icns); from the sources it would show Electron's.
  const dockIcon = MAC && !app.isPackaged ? appIcon() : undefined;
  if (dockIcon) app.dock?.setIcon(dockIcon);
  tray = new Tray(MAC ? iconOf("template", 16) : iconOf("color", 16));
  if (!MAC) tray.on("click", () => (board ? showWindow() : void chooseBoard()));
  refreshMenus();
  try {
    if (requested !== undefined && (await openBoard(requested))) return;
    const last = requested === undefined ? lastBoard() : undefined;
    if (last !== undefined && (await openBoard(last))) return;
    // Nothing to show and the person cancelled the dialog: the app ends rather than wait unseen.
    if (!(await chooseBoard()) && !board) app.quit();
  } finally {
    started = true;
  }
}

if (TEST) {
  (globalThis as Record<string, unknown>).__pinboardDesktop = {
    tray: () => ({ ...shownWords, menu: tray ? trayMenu(shownWords).items.map((item) => item.label) : [] }),
    board: () => (board ? { dir: board.session.dir, url: board.session.url, name: board.name } : null),
    recorded: () => JSON.parse(JSON.stringify(recorded)) as typeof recorded,
    /** The answer to the questions from now on: true picks the first button (Create the Board), false Cancel. */
    answer: (yes: boolean) => {
      testAnswer = yes;
    },
    appIcon: () => {
      const icon = appIcon();
      return icon ? icon.getSize() : null;
    },
    preferences: () => ({ ...PREFERENCES })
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
      if (folder !== undefined && (await openBoard(folder))) return;
      if (board) showWindow();
      else if (folder === undefined) await chooseBoard();
    })();
  });
  app.on("web-contents-created", (_event, contents) => guard(contents));
  app.on("activate", () => {
    if (!started) return;
    if (board) showWindow();
    else void chooseBoard();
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
        log(`Pinboard: stopping the board's server: ${error instanceof Error ? error.message : String(error)}`);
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
