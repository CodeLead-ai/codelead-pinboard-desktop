import type { FirstMessage } from "../agents.js";
import type { Bridge, CommandPlanShown, Content, FolderInfo, LauncherInfo, ProjectDetails, Result, ShellRequest, ShellState, WorkspaceDetails, WorkspaceRow } from "../shellContract.js";
import type { Preview, PreviewItem } from "../workspaceSetup.js";

/**
 * The app's own page: the list of workspaces on the left (New workspace on top), what shows beside it
 * when no board does (the first start, a workspace that cannot be opened), and the steps that cover
 * the board: New workspace (name and folder, agents, what will be written, first messages), Manage
 * (name, agents, projects and the agents' text in each, remove from the list) and the pinboard
 * command. Plain DOM, no framework: the main process holds every state that matters and is asked
 * through `window.pinboard` (preload.ts); nothing here reads or writes a file.
 */

const bridge = (window as unknown as { pinboard: Bridge }).pinboard;
const root = document.getElementById("app")!;

// ---------------------------------------------------------------------------------------------
// Small helpers

type Child = Node | string | null | undefined | false | Child[];
type Props = Record<string, unknown>;

function h(tag: string, props: Props = {}, ...children: Child[]): HTMLElement {
  const element = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === "class") element.className = String(value);
    else if (key.startsWith("on") && typeof value === "function") element.addEventListener(key.slice(2).toLowerCase(), value as EventListener);
    else if (key === "value") (element as HTMLInputElement).value = String(value);
    else if (key === "checked") (element as HTMLInputElement).checked = value === true;
    else if (value === true) element.setAttribute(key, "");
    else element.setAttribute(key, String(value));
  }
  append(element, children);
  return element;
}

function append(parent: Node, children: Child[]): void {
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    if (Array.isArray(child)) append(parent, child);
    else parent.appendChild(typeof child === "string" ? document.createTextNode(child) : child);
  }
}

const ICONS: Record<string, string[]> = {
  plus: ["M12 5v14", "M5 12h14"],
  sidebar: ["M3 6a3 3 0 0 1 3-3h12a3 3 0 0 1 3 3v12a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3z", "M9.5 3v18"],
  more: ["M5 12h.01", "M12 12h.01", "M19 12h.01"],
  folder: ["M3 7.5A2.5 2.5 0 0 1 5.5 5H9l2 2h7.5A2.5 2.5 0 0 1 21 9.5v8a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 17.5z"],
  info: ["M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z", "M12 16v-4.5", "M12 8h.01"],
  alert: ["M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z", "M12 9v4", "M12 17h.01"],
  check: ["M20 6 9 17l-5-5"],
  copy: ["M9 9h10a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1V10a1 1 0 0 1 1-1z", "M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1"],
  back: ["M15 18l-6-6 6-6"],
  board: ["M4 5h4.5v14H4z", "M10.75 5h4.5v9h-4.5z", "M17.5 5H20v11.5h-2.5z"]
};

function icon(name: string, size = 16): SVGElement {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", name === "more" ? "3" : "1.8");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  svg.setAttribute("aria-hidden", "true");
  for (const d of ICONS[name] ?? []) {
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", d);
    svg.appendChild(path);
  }
  return svg;
}

const plural = (count: number, one: string, many: string): string => `${count} ${count === 1 ? one : many}`;
const PROJECT_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

// ---------------------------------------------------------------------------------------------
// What the page shows

interface Flow {
  step: 1 | 2 | 3 | 4;
  folder?: FolderInfo;
  name: string;
  nameEdited: boolean;
  project: string;
  projectEdited: boolean;
  agents: string[];
  launcher: boolean;
  launcherInfo?: LauncherInfo;
  preview?: Preview;
  result?: Result;
  busy: boolean;
  error?: string;
}

type Sub =
  | { kind: "add-agent"; agent?: string; preview?: Preview; result?: Result }
  | { kind: "remove-agent"; agent: string; name: string; preview?: Preview; result?: Result }
  | { kind: "text"; folder: string; project: string; agent: string; name: string; on: boolean; preview?: Preview; result?: Result }
  | { kind: "add-project"; folder?: FolderInfo; name: string; edited: boolean; preview?: Preview; result?: Result }
  | { kind: "remove-project"; folder: string; project: string; result?: Result }
  | { kind: "forget"; result?: Result };

type View =
  | { kind: "home" }
  | { kind: "new"; flow: Flow }
  | { kind: "manage"; id: string; name: string; details?: WorkspaceDetails; problem?: string; sub?: Sub; rename?: string; said?: Result; busy?: boolean }
  | { kind: "command"; info?: LauncherInfo; result?: Result; busy?: boolean };

let state: ShellState | undefined;
let view: View = { kind: "home" };

const isMac = (): boolean => state?.platform === "darwin";
const revealWords = (): string => (state?.platform === "darwin" ? "Show in Finder" : state?.platform === "win32" ? "Show in Explorer" : "Show in the file manager");
const listKey = (): string => (isMac() ? "⌃⌘S" : "Ctrl+Shift+S");

/** Re-renders while keeping the field the person types in, and where. */
function keeping(render: () => void): void {
  const active = document.activeElement as HTMLInputElement | null;
  const id = active?.id;
  const selection = active && typeof active.selectionStart === "number" ? [active.selectionStart, active.selectionEnd ?? active.selectionStart] : undefined;
  render();
  if (!id) return;
  const again = document.getElementById(id) as HTMLInputElement | null;
  if (!again) return;
  again.focus();
  if (selection && typeof again.setSelectionRange === "function") {
    try {
      again.setSelectionRange(selection[0]!, selection[1]!);
    } catch {
      // A checkbox or a button has no selection.
    }
  }
}

/** Moves to another view: a page that covers the board is drawn before the board goes, and the board comes back before the page goes, so nothing flickers. */
async function go(next: View, focusTitle = true): Promise<void> {
  const wasCovered = view.kind !== "home";
  const covers = next.kind !== "home";
  view = next;
  if (covers) {
    renderMain(focusTitle);
    if (!wasCovered) await bridge.call("cover", true);
  } else {
    if (wasCovered) await bridge.call("cover", false);
    renderMain(false);
  }
}

function render(): void {
  if (!state) return;
  document.body.classList.toggle("platform-darwin", isMac());
  root.dataset.collapsed = String(state.collapsed);
  keeping(() => {
    root.replaceChildren(sidebar(state!), strip(), h("main", { class: "pd-main", id: "main" }));
    renderMain(false);
  });
}

function renderMain(focusTitle: boolean): void {
  const main = document.getElementById("main");
  if (!main || !state) return;
  keeping(() => main.replaceChildren(mainView()));
  if (focusTitle) (main.querySelector(".pd-title") as HTMLElement | null)?.focus();
}

function mainView(): Node {
  switch (view.kind) {
    case "home":
      return homeView(state!.content);
    case "new":
      return flowView(view.flow);
    case "manage":
      return manageView(view);
    case "command":
      return commandView(view);
  }
}

// ---------------------------------------------------------------------------------------------
// The list

function waits(row: WorkspaceRow): Node[] {
  const waiting = row.waiting;
  if (waiting.kind === "reading") return [h("span", { class: "pd-quiet" }, "Reading…")];
  if (waiting.kind === "problem") return [h("span", { class: "pd-trouble", title: waiting.reason }, icon("alert", 13), "Cannot be read")];
  const out: Node[] = [];
  if (waiting.addressed > 0) out.push(h("span", { class: "pd-count pd-count-you" }, `${waiting.addressed} for you`));
  if (waiting.decisions > 0) out.push(h("span", { class: "pd-count pd-count-decide" }, `${waiting.decisions} to decide`));
  if (out.length === 0) out.push(h("span", { class: "pd-quiet" }, "Nothing waits"));
  return out;
}

function rowWords(row: WorkspaceRow): string {
  const parts = [row.name, plural(row.projects, "project", "projects")];
  if (row.waiting.kind === "counted") {
    if (row.waiting.addressed > 0) parts.push(`${row.waiting.addressed} for you`);
    if (row.waiting.decisions > 0) parts.push(`${row.waiting.decisions} to decide`);
    if (row.waiting.addressed === 0 && row.waiting.decisions === 0) parts.push("nothing waits");
  } else if (row.waiting.kind === "problem") parts.push("cannot be read");
  return parts.join(", ");
}

function sidebar(current: ShellState): Node {
  return h(
    "aside",
    { class: "pd-side", "aria-label": "Workspaces" },
    h(
      "div",
      { class: "pd-side-head" },
      h("span", { class: "pd-side-title" }, "Pinboard"),
      h("button", { class: "icon-button small", id: "hide-list", type: "button", title: `Hide the list (${listKey()})`, "aria-label": "Hide the list", onclick: () => void bridge.call("collapse", true) }, icon("sidebar"))
    ),
    h(
      "div",
      { class: "pd-side-body" },
      h("button", { class: "pd-new", id: "new-workspace", type: "button", onclick: () => void startFlow() }, h("span", { class: "pd-new-mark" }, icon("plus", 14)), "New workspace"),
      h("h2", { class: "pd-label" }, "Workspaces"),
      current.rows.length === 0
        ? h("p", { class: "pd-side-empty" }, "None yet.")
        : h(
            "ul",
            { class: "pd-rows" },
            current.rows.map((row, index) =>
              h(
                "li",
                { class: "pd-row", "aria-current": row.open ? "true" : "false", "data-workspace": row.name },
                h(
                  "button",
                  { class: "pd-row-open", id: `row-${index}`, type: "button", "aria-label": rowWords(row), onclick: () => void openRow(row) },
                  h("span", { class: "pd-row-line" }, h("span", { class: "pd-row-name" }, row.name), h("span", { class: "pd-row-projects" }, plural(row.projects, "project", "projects"))),
                  h("span", { class: "pd-row-meta" }, ...waits(row))
                ),
                h(
                  "button",
                  { class: "icon-button small pd-row-more", id: `row-more-${index}`, type: "button", title: `Manage ${row.name}`, "aria-label": `Manage ${row.name}`, onclick: () => void openManage(row.id, row.name) },
                  icon("more")
                )
              )
            )
          )
    )
  );
}

function strip(): Node {
  return h(
    "div",
    { class: "pd-strip" },
    h("button", { class: "icon-button", id: "show-list", type: "button", title: `Show the list (${listKey()})`, "aria-label": "Show the list", onclick: () => void bridge.call("collapse", false) }, icon("sidebar")),
    h("button", { class: "icon-button", id: "strip-new", type: "button", title: "New workspace", "aria-label": "New workspace", onclick: () => void startFlow() }, icon("plus"))
  );
}

async function openRow(row: WorkspaceRow): Promise<void> {
  await go({ kind: "home" });
  await bridge.call("open", row.id);
}

// ---------------------------------------------------------------------------------------------
// Beside the list, when no step covers the board

function homeView(content: Content): Node {
  switch (content.kind) {
    case "board":
      return h("div", { class: "pd-center" });
    case "loading":
      return h("div", { class: "pd-center" }, h("p", { class: "pd-muted" }, `Opening ${content.name}…`));
    case "empty":
      return h(
        "div",
        { class: "pd-center" },
        h(
          "div",
          { class: "pd-hello" },
          h("div", { class: "pd-hello-mark" }, icon("board", 26)),
          h("h1", { class: "pd-title", tabindex: "-1" }, "Start with a workspace"),
          h("p", { class: "pd-lead" }, "A workspace is a board you share with your coding agents. It lives in the folder of a project you work on, and can hold more projects later."),
          h(
            "div",
            { class: "pd-actions" },
            h("button", { class: "primary", id: "empty-new", type: "button", onclick: () => void startFlow() }, icon("plus", 15), "New workspace"),
            h("button", { class: "secondary", id: "empty-existing", type: "button", onclick: () => void startFlow(undefined, true) }, icon("folder", 15), "Add an existing folder")
          ),
          h("ol", { class: "pd-steps-hint" }, h("li", {}, h("b", {}, "1"), "Pick a folder"), h("li", {}, h("b", {}, "2"), "Choose your agents"), h("li", {}, h("b", {}, "3"), "Send them a first message"))
        )
      );
    case "choose":
      return h(
        "div",
        { class: "pd-center" },
        h(
          "div",
          { class: "pd-hello" },
          h("h1", { class: "pd-title", tabindex: "-1" }, "Choose a workspace"),
          h("p", { class: "pd-lead" }, "Pick one in the list, or make a new one."),
          h("div", { class: "pd-actions" }, h("button", { class: "primary", type: "button", onclick: () => void startFlow() }, icon("plus", 15), "New workspace"))
        )
      );
    case "problem":
      return h(
        "div",
        { class: "pd-center" },
        h(
          "div",
          { class: "pd-hello" },
          h("div", { class: "pd-hello-mark pd-hello-trouble" }, icon("alert", 24)),
          h("h1", { class: "pd-title", tabindex: "-1" }, content.title),
          h("p", { class: "pd-lead pd-selectable" }, content.reason),
          content.id
            ? h(
                "div",
                { class: "pd-actions" },
                h("button", { class: "primary", type: "button", onclick: () => void bridge.call("open", content.id!) }, "Try again"),
                h("button", { class: "secondary", type: "button", onclick: () => void openManage(content.id!, content.title) }, "Manage…")
              )
            : null
        )
      );
  }
}

// ---------------------------------------------------------------------------------------------
// What will be written, and first messages (New workspace, and Manage's steps)

function blockWords(change: string): string {
  switch (change) {
    case "create":
      return "a new file";
    case "append":
      return "added at the end";
    case "replace":
      return "the note there is replaced";
    case "same":
      return "already there, unchanged";
    default:
      return "left as it is";
  }
}

function previewView(preview: Preview, launcherToggle?: { checked: boolean; onChange: (checked: boolean) => void }): Node {
  const items = preview.items.map((item) => previewItem(item, launcherToggle));
  return h(
    "div",
    {},
    preview.problems.length > 0 ? preview.problems.map((problem) => h("div", { class: "pd-note pd-note-danger", role: "alert" }, icon("alert"), h("div", { class: "pd-selectable" }, problem))) : null,
    items
  );
}

function previewItem(item: PreviewItem, launcherToggle?: { checked: boolean; onChange: (checked: boolean) => void }): Node {
  switch (item.kind) {
    case "board":
      return h(
        "section",
        { class: "pd-card", "data-preview": "board" },
        h("div", { class: "pd-write-head" }, h("h3", { class: "pd-card-title" }, "A new board"), h("span", { class: "pd-tag pd-tag-new" }, "new folder")),
        h("p", { class: "pd-file" }, item.dirShown),
        h("div", { class: "pd-chips" }, item.files.map((file) => h("span", { class: "pd-chip" }, file))),
        h("p", { class: "pd-muted pd-small" }, `Called ${item.name}. Taking part: ${item.participants.join(", ")}.`)
      );
    case "participants":
      return h("section", { class: "pd-card", "data-preview": "participants" }, h("div", { class: "pd-write-head" }, h("h3", { class: "pd-card-title" }, "The board's participants"), h("span", { class: "pd-file" }, item.fileShown)), h("p", { class: "pd-muted pd-small" }, `Joining: ${item.add.join(", ")}.`));
    case "participant-remove":
      return h(
        "section",
        { class: "pd-card", "data-preview": "participant-remove" },
        h("div", { class: "pd-write-head" }, h("h3", { class: "pd-card-title" }, "The board's participants"), h("span", { class: "pd-file" }, item.fileShown)),
        h("p", { class: "pd-muted pd-small" }, item.removes ? `${item.name} leaves the board.` : `${item.name} stays on the board, because ${item.stays}: the board keeps who wrote what. It is only no longer told about the board.`)
      );
    case "block":
      return h(
        "section",
        { class: "pd-card", "data-preview": "block", "data-agent": item.agent },
        h(
          "div",
          { class: "pd-write-head" },
          h("h3", { class: "pd-card-title" }, `For ${item.agentName}, in ${item.project}`),
          h("span", { class: `pd-tag ${item.change === "create" ? "pd-tag-new" : item.change === "skip" ? "pd-tag-skip" : ""}` }, blockWords(item.change))
        ),
        h("p", { class: "pd-file" }, item.fileShown),
        item.change === "skip" ? h("p", { class: "pd-muted pd-small" }, item.reason ?? "") : h("pre", { class: "pd-block" }, item.block)
      );
    case "block-remove":
      return h(
        "section",
        { class: "pd-card", "data-preview": "block-remove", "data-agent": item.agent },
        h("div", { class: "pd-write-head" }, h("h3", { class: "pd-card-title" }, `${item.agentName}'s note, in ${item.project}`), h("span", { class: "pd-file" }, item.fileShown)),
        h(
          "p",
          { class: "pd-muted pd-small" },
          !item.present
            ? "There is no note there: nothing to remove."
            : item.deletes
              ? "The note is removed, and the file is deleted: Pinboard made it, and nothing else is in it."
              : "The note is removed. The rest of the file stays as it is."
        )
      );
    case "note":
      return h("div", { class: "pd-note pd-note-plain" }, icon("info"), h("div", {}, item.text));
    case "list":
      return h("div", { class: "pd-note pd-note-plain" }, icon("info"), h("div", {}, item.text));
    case "launcher": {
      const words = "Your agents run it to read and write the board. It runs with this app: no npm, nothing else to install.";
      const plan = item.plan;
      if (item.state === "foreign")
        return h("section", { class: "pd-card", "data-preview": "launcher", "data-how": "foreign" }, h("h3", { class: "pd-card-title" }, "The pinboard command"), h("p", { class: "pd-muted pd-small" }, `A pinboard that is not Pinboard's is in ${item.foreignShown ?? plan.fileShown}. It stays as it is, so Pinboard does not install its own there.`));
      if (item.current) return h("section", { class: "pd-card", "data-preview": "launcher", "data-how": "current" }, h("h3", { class: "pd-card-title" }, "The pinboard command"), h("p", { class: "pd-muted pd-small" }, `Installed already, in ${plan.fileShown}.`));
      const title = commandTitle(plan);
      const more = plan.how === "advice" ? adviceWords(plan) : words;
      return h(
        "section",
        { class: "pd-card", "data-preview": "launcher", "data-how": plan.how },
        launcherToggle
          ? h(
              "label",
              { class: "pd-check" },
              h("input", { type: "checkbox", id: "install-launcher", checked: launcherToggle.checked, onchange: (event: Event) => launcherToggle.onChange((event.target as HTMLInputElement).checked) }),
              h("span", {}, h("span", { class: "pd-card-title", "data-command-title": "true" }, title), h("br"), h("span", { class: "pd-muted pd-small" }, more))
            )
          : h("div", {}, h("h3", { class: "pd-card-title", "data-command-title": "true" }, title), h("p", { class: "pd-muted pd-small" }, more)),
        lineBlock(plan)
      );
    }
  }
}

/** What the command step says will happen, in one line: where it goes, and how terminals find it there. */
function commandTitle(plan: CommandPlanShown): string {
  if (plan.how === "path") return `The pinboard command, in ${plan.dirShown} (a folder your terminal already searches)`;
  if (plan.how === "line" && plan.line) {
    return plan.line.change === "same"
      ? `The pinboard command, in ${plan.dirShown} (the line in ${plan.line.fileShown} that lets terminals find it is there already)`
      : `The pinboard command, in ${plan.dirShown}, and one line added to ${plan.line.fileShown} so that terminals find it`;
  }
  return `The pinboard command, in ${plan.dirShown}`;
}

/** Why the app gives a line to copy instead of adding it, in words. */
function adviceWords(plan: CommandPlanShown): string {
  return `${plan.adviceReason ?? "Pinboard does not know your shell's settings file."} Once the command is installed, Pinboard shows you the line that lets terminals find it.`;
}

/** The lines the app adds to the shell's settings file, shown in full before they are written. */
function lineBlock(plan: CommandPlanShown): Node | null {
  if (plan.how !== "line" || !plan.line || plan.line.change === "same") return null;
  return h(
    "div",
    { class: "pd-command-line", "data-command-line": "true" },
    h("div", { class: "pd-write-head" }, h("span", { class: "pd-file" }, plan.line.fileShown), h("span", { class: `pd-tag ${plan.line.change === "create" ? "pd-tag-new" : ""}` }, blockWords(plan.line.change))),
    h("pre", { class: "pd-block" }, plan.line.block)
  );
}

function copyButton(textToCopy: string, id: string): HTMLElement {
  const button = h("button", { class: "secondary small", type: "button", id, "aria-label": "Copy" }, icon("copy", 14), "Copy");
  button.addEventListener("click", () => {
    void bridge.call("copy", textToCopy);
    button.replaceChildren(icon("check", 14), "Copied");
    button.classList.add("pd-copied");
    setTimeout(() => {
      button.replaceChildren(icon("copy", 14), "Copy");
      button.classList.remove("pd-copied");
    }, 1600);
  });
  return button;
}

function messagesView(messages: FirstMessage[], prefix: string): Node {
  return h(
    "section",
    { class: "pd-card" },
    messages.map((entry, index) =>
      h(
        "div",
        { class: "pd-message", "data-agent": entry.agent, "data-project": entry.project },
        h("div", { class: "pd-message-head" }, h("h3", { class: "pd-card-title" }, entry.kind === "command" ? `${entry.agentName}: run this, in ${entry.project}` : `${entry.agentName}, in ${entry.project}`)),
        h("div", { class: "pd-copy-row" }, h("pre", { class: "pd-message-text" }, entry.text), copyButton(entry.text, `${prefix}-copy-${index}`)),
        h("p", { class: "pd-muted pd-small" }, entry.where)
      )
    )
  );
}

/** The line to copy, only when Pinboard cannot add it itself (a shell it does not know, a settings file it may not write) and terminals do not find the command. */
function pathView(info: LauncherInfo | undefined, id: string): Node | null {
  if (!info?.installed || info.installed.found === true || info.plan.how !== "advice" || !info.plan.advice) return null;
  return h(
    "div",
    { class: "pd-note", "data-path-advice": "true" },
    icon("info"),
    h(
      "div",
      { style: undefined },
      h("strong", {}, info.installed.found === "unknown" ? `Check that a terminal finds pinboard.` : `One more step: a terminal does not find pinboard yet.`),
      h("p", { class: "pd-small", style: undefined }, `${info.installed.dirShown} is not on your PATH. ${info.plan.adviceReason ? `${info.plan.adviceReason} ` : ""}${info.plan.advice.how}`),
      h("div", { class: "pd-copy-row" }, h("pre", { class: "pd-message-text" }, info.plan.advice.line), copyButton(info.plan.advice.line, id))
    )
  );
}

/** After the app added its line: the one thing still true for terminals and agents' sessions that were open before. */
function lineAddedView(result: Result): Node | null {
  if (!result.lineAdded) return null;
  return h(
    "div",
    { class: "pd-note pd-note-plain", "data-command-note": "true" },
    icon("info"),
    h(
      "div",
      {},
      h("div", {}, "Terminals you open from now on find pinboard; in a terminal that is already open, open a new one."),
      h("div", { class: "pd-small pd-muted" }, `The same for an agent: if its session was already running, start a new session. (Pinboard added one line to ${result.lineAdded}.)`)
    )
  );
}

function doneView(result: Result): Node | null {
  if (result.done.length === 0 && result.failed.length === 0) return null;
  return h(
    "div",
    {},
    result.failed.map((line) => h("div", { class: "pd-note pd-note-danger", role: "alert" }, icon("alert"), h("div", { class: "pd-selectable" }, line))),
    result.done.length > 0 ? h("div", { class: "pd-note pd-note-plain" }, icon("check"), h("div", {}, result.done.map((line) => h("div", {}, line)))) : null
  );
}

// ---------------------------------------------------------------------------------------------
// New workspace

const STEPS = ["Name and folder", "Agents", "What will be written", "First messages"];

function stepsView(current: number, existing: boolean): Node {
  const steps = existing ? ["Name and folder"] : STEPS;
  return h(
    "ol",
    { class: "pd-steps", "aria-label": "Steps" },
    steps.map((label, index) =>
      h("li", { "aria-current": index + 1 === current ? "step" : undefined, class: index + 1 < current ? "pd-step-done" : undefined }, h("span", { class: "pd-step-number" }, index + 1 < current ? icon("check", 11) : String(index + 1)), label)
    )
  );
}

async function startFlow(folder?: FolderInfo, chooseFirst = false): Promise<void> {
  const flow: Flow = { step: 1, name: "", nameEdited: false, project: "", projectEdited: false, agents: [], launcher: true, busy: false };
  if (folder) takeFolder(flow, folder);
  await go({ kind: "new", flow });
  void bridge.call("launcher").then((info) => {
    flow.launcherInfo = info;
    // Ticked when there is something to do, but not to take the command from another copy of the app that this one (from its sources) leaves alone.
    flow.launcher = info.action !== undefined && info.otherCopy === undefined;
  });
  if (chooseFirst) await chooseFolder(flow);
}

function takeFolder(flow: Flow, folder: FolderInfo): void {
  flow.folder = folder;
  if (!flow.nameEdited || folder.board) flow.name = folder.name;
  if (!flow.projectEdited) flow.project = folder.projectName;
}

async function chooseFolder(flow: Flow): Promise<void> {
  const folder = await bridge.call("chooseFolder");
  if (folder) takeFolder(flow, folder);
  if (view.kind === "new" && view.flow === flow) renderMain(false);
}

function flowInput(flow: Flow): { folder: string; name: string; projectName: string; agents: string[]; launcher: boolean } {
  return { folder: flow.folder?.folder ?? "", name: flow.name, projectName: flow.project, agents: flow.agents, launcher: flow.launcher };
}

const stepOneReady = (flow: Flow): boolean => flow.folder !== undefined && !flow.folder.problem && flow.name.trim() !== "" && PROJECT_NAME.test(flow.project.trim());

function flowView(flow: Flow): Node {
  const existing = flow.folder?.board !== undefined;
  const cancel = h("button", { class: "secondary", type: "button", id: "flow-cancel", onclick: () => void go({ kind: "home" }) }, flow.step === 4 ? "Close" : "Cancel");
  const back = flow.step > 1 && flow.step < 4 ? h("button", { class: "secondary", type: "button", id: "flow-back", onclick: () => void flowTo(flow, (flow.step - 1) as Flow["step"]) }, "Back") : null;
  let body: Child[];
  let next: HTMLElement;
  switch (flow.step) {
    case 1: {
      const nameInput = h("input", {
        class: "field-input",
        id: "workspace-name",
        type: "text",
        value: flow.name,
        disabled: existing,
        autocomplete: "off",
        spellcheck: "false",
        "aria-describedby": "workspace-name-hint",
        oninput: (event: Event) => {
          flow.name = (event.target as HTMLInputElement).value;
          flow.nameEdited = true;
          updateNext();
        }
      });
      const projectInput = h("input", {
        class: "field-input",
        id: "project-name",
        type: "text",
        value: flow.project,
        autocomplete: "off",
        spellcheck: "false",
        "aria-describedby": "project-name-hint",
        oninput: (event: Event) => {
          flow.project = (event.target as HTMLInputElement).value;
          flow.projectEdited = true;
          updateNext();
        }
      });
      body = [
        h("h1", { class: "pd-title", tabindex: "-1" }, existing ? "Add a workspace" : "New workspace"),
        h("p", { class: "pd-lead" }, "A workspace is a board for you and your coding agents. It lives in the folder of its first project; more projects can join it later."),
        h(
          "section",
          { class: "pd-card" },
          h(
            "div",
            { class: "pd-field" },
            h("span", { class: "pd-field-label", id: "folder-label" }, "Folder of the first project"),
            h(
              "div",
              { class: "pd-folder" },
              h("div", { class: `pd-folder-path${flow.folder ? " pd-chosen" : ""}`, id: "folder-shown", "aria-labelledby": "folder-label" }, icon("folder", 15), h("span", {}, flow.folder?.folderShown ?? "No folder chosen yet")),
              h("button", { class: "secondary", type: "button", id: "choose-folder", onclick: () => void chooseFolder(flow) }, flow.folder ? "Choose another…" : "Choose a folder…")
            ),
            h("span", { class: "pd-field-hint" }, "An existing folder, or a new one you make in the dialog.")
          ),
          flow.folder?.problem ? h("div", { class: "pd-note pd-note-danger", role: "alert" }, icon("alert"), h("div", {}, flow.folder.problem)) : null,
          existing && !flow.folder?.problem ? h("div", { class: "pd-note", id: "existing-board" }, icon("info"), h("div", {}, `This folder already has a board, ${flow.folder!.board!.name}; it will be added as it is. Nothing in the folder is changed.`)) : null,
          h("label", { class: "pd-field" }, h("span", { class: "pd-field-label" }, "Workspace name"), nameInput, h("span", { class: "pd-field-hint", id: "workspace-name-hint" }, existing ? "The board's own name. You can rename it later, in Manage." : "The board's name, shown in the list and on the board.")),
          h("label", { class: "pd-field" }, h("span", { class: "pd-field-label" }, "First project's name"), projectInput, h("span", { class: "pd-field-hint", id: "project-name-hint" }, `Its cards get the tag repo:${flow.project.trim() || "<name>"}. One word: letters, digits, ".", "-" and "_".`))
        ),
        flow.error ? h("div", { class: "pd-note pd-note-danger", role: "alert" }, icon("alert"), h("div", {}, flow.error)) : null
      ];
      next = existing
        ? h("button", { class: "primary", type: "button", id: "flow-next", disabled: !stepOneReady(flow) || flow.busy, onclick: () => void addExisting(flow) }, "Add the workspace")
        : h("button", { class: "primary", type: "button", id: "flow-next", disabled: !stepOneReady(flow), onclick: () => void flowTo(flow, 2) }, "Next: agents");
      const updateNext = (): void => {
        next.toggleAttribute("disabled", !stepOneReady(flow) || flow.busy);
        const hint = document.getElementById("project-name-hint");
        if (hint) hint.textContent = `Its cards get the tag repo:${flow.project.trim() || "<name>"}. One word: letters, digits, ".", "-" and "_".`;
      };
      break;
    }
    case 2:
      body = [
        h("h1", { class: "pd-title", tabindex: "-1" }, "Which agents take part?"),
        h("p", { class: "pd-lead" }, "Pinboard adds each agent you tick to the board, and tells it about the board. You can add or remove agents later."),
        h(
          "fieldset",
          { class: "pd-choices pd-gap" },
          h("legend", { class: "pd-hidden" }, "Agents"),
          state!.agents.map((agent) =>
            h(
              "label",
              { class: "pd-choice", "data-agent": agent.id },
              h("input", {
                type: "checkbox",
                id: `agent-${agent.id}`,
                checked: flow.agents.includes(agent.id),
                onchange: (event: Event) => {
                  const checked = (event.target as HTMLInputElement).checked;
                  flow.agents = state!.agents.map((entry) => entry.id).filter((id) => (id === agent.id ? checked : flow.agents.includes(id)));
                }
              }),
              h("span", { class: "pd-choice-name" }, agent.name, h("span", { class: "pd-choice-id" }, agent.id)),
              h("span", { class: "pd-choice-does" }, agent.does)
            )
          )
        )
      ];
      next = h("button", { class: "primary", type: "button", id: "flow-next", onclick: () => void flowTo(flow, 3) }, "Next: review");
      break;
    case 3:
      body = [
        h("h1", { class: "pd-title", tabindex: "-1" }, "What will be written"),
        h("p", { class: "pd-lead" }, "Nothing is written until you click Create the workspace. Back and Cancel write nothing."),
        flow.preview
          ? previewView(flow.preview, {
              checked: flow.launcher,
              onChange: (checked) => {
                flow.launcher = checked;
              }
            })
          : h("p", { class: "pd-muted" }, "Reading…"),
        flow.result && !flow.result.ok ? doneView(flow.result) : null
      ];
      next = h("button", { class: "primary", type: "button", id: "flow-next", disabled: !flow.preview || flow.preview.problems.length > 0 || flow.busy, onclick: () => void create(flow) }, flow.busy ? "Creating…" : "Create the workspace");
      break;
    case 4: {
      const result = flow.result!;
      body = [
        h("h1", { class: "pd-title", tabindex: "-1" }, result.messages.length > 0 ? "Send each agent its first message" : "The workspace is ready"),
        h(
          "p",
          { class: "pd-lead" },
          result.messages.length > 0 ? "Copy each message and paste it where it says. From then on, the note in the agent's file reminds it at the start of every session." : "No agent takes part yet. Add one from Manage, in the list, when you are ready."
        ),
        result.failed.length > 0 ? doneView({ ...result, done: [] }) : null,
        lineAddedView(result),
        pathView(result.launcher, "path-copy"),
        result.messages.length > 0 ? messagesView(result.messages, "first") : null
      ];
      next = h("button", { class: "primary", type: "button", id: "flow-next", onclick: () => void go({ kind: "home" }) }, "Open the board");
      break;
    }
  }
  return h("div", { class: "pd-page", id: "flow" }, h("div", { class: "pd-sheet" }, existing ? null : stepsView(flow.step, existing), ...body, h("div", { class: "pd-foot" }, back, cancel, h("span", { class: "pd-grow" }), next)));
}

async function flowTo(flow: Flow, step: Flow["step"]): Promise<void> {
  flow.step = step;
  flow.error = undefined;
  if (step === 3) {
    flow.preview = undefined;
    flow.result = undefined;
    renderMain(true);
    flow.preview = await bridge.call("previewWorkspace", flowInput(flow));
  }
  if (view.kind === "new" && view.flow === flow) renderMain(true);
}

async function addExisting(flow: Flow): Promise<void> {
  flow.busy = true;
  renderMain(false);
  const result = await bridge.call("createWorkspace", { ...flowInput(flow), agents: [], launcher: false });
  flow.busy = false;
  if (result.ok) {
    await go({ kind: "home" });
    return;
  }
  flow.error = result.failed.join(" ");
  renderMain(false);
}

async function create(flow: Flow): Promise<void> {
  flow.busy = true;
  renderMain(false);
  const result = await bridge.call("createWorkspace", flowInput(flow));
  flow.busy = false;
  flow.result = result;
  if (result.ok) flow.step = 4;
  if (view.kind === "new" && view.flow === flow) renderMain(true);
}

// ---------------------------------------------------------------------------------------------
// Manage a workspace

async function openManage(id: string, name: string): Promise<void> {
  const next: View = { kind: "manage", id, name };
  await go(next);
  await refreshManage(next);
}

async function refreshManage(target: View & { kind: "manage" }): Promise<void> {
  const details = await bridge.call("details", target.id);
  if ("problem" in details) {
    target.problem = details.problem;
    target.details = undefined;
  } else {
    target.details = details;
    target.problem = undefined;
    target.name = details.name;
    target.rename = details.name;
  }
  if (view === target) renderMain(false);
}

function manageView(current: View & { kind: "manage" }): Node {
  if (current.sub) return subView(current, current.sub);
  const details = current.details;
  const back = h("button", { class: "text-button pd-back", type: "button", id: "manage-back", onclick: () => void go({ kind: "home" }) }, icon("back", 14), "Back to the board");
  const forget = h(
    "section",
    { class: "pd-danger-zone" },
    h("h3", { class: "pd-card-title" }, "Remove from the list"),
    h("p", { class: "pd-muted pd-small" }, "The workspace leaves Pinboard's list on this computer. Its board and every file of its projects stay as they are."),
    h("button", { class: "secondary", type: "button", id: "forget", onclick: () => setSub(current, { kind: "forget" }) }, "Remove from the list…")
  );
  if (!details) {
    return h(
      "div",
      { class: "pd-page", id: "manage" },
      h("div", { class: "pd-sheet" }, back, h("h1", { class: "pd-title", tabindex: "-1" }, current.name), current.problem ? h("div", { class: "pd-note pd-note-danger", role: "alert" }, icon("alert"), h("div", { class: "pd-selectable" }, current.problem)) : h("p", { class: "pd-muted" }, "Reading…"), forget)
    );
  }
  const renameInput = h("input", {
    class: "field-input",
    id: "manage-name",
    type: "text",
    value: current.rename ?? details.name,
    autocomplete: "off",
    spellcheck: "false",
    "aria-label": "Workspace name",
    oninput: (event: Event) => {
      current.rename = (event.target as HTMLInputElement).value;
      renameButton.toggleAttribute("disabled", (current.rename ?? "").trim() === "" || current.rename.trim() === details.name);
    }
  });
  const renameButton = h(
    "button",
    {
      class: "secondary",
      type: "button",
      id: "rename",
      disabled: (current.rename ?? details.name).trim() === details.name,
      onclick: async () => {
        current.said = await bridge.call("rename", current.id, current.rename ?? "");
        await refreshManage(current);
      }
    },
    "Rename"
  );
  return h(
    "div",
    { class: "pd-page", id: "manage" },
    h(
      "div",
      { class: "pd-sheet" },
      back,
      h("h1", { class: "pd-title", tabindex: "-1" }, details.name),
      h("p", { class: "pd-lead" }, `${plural(details.projects.length, "project", "projects")} · you take part as ${details.person}`),
      current.said ? doneView(current.said) : null,
      h("h2", { class: "pd-section-title" }, "Workspace"),
      h(
        "section",
        { class: "pd-card" },
        h("label", { class: "pd-field" }, h("span", { class: "pd-field-label" }, "Name"), h("div", { class: "pd-inline" }, renameInput, renameButton)),
        h(
          "div",
          { class: "pd-field" },
          h("span", { class: "pd-field-label" }, "Board"),
          h("div", { class: "pd-inline" }, h("span", { class: "pd-file pd-grow" }, details.boardShown), h("button", { class: "secondary small", type: "button", onclick: () => void bridge.call("reveal", details.id) }, revealWords()))
        )
      ),
      h("h2", { class: "pd-section-title" }, "Agents"),
      h(
        "section",
        { class: "pd-card", id: "manage-agents" },
        details.agents.length === 0
          ? h("p", { class: "pd-muted" }, "No agent takes part yet.")
          : h(
              "ul",
              { class: "pd-list" },
              details.agents.map((agent) =>
                h(
                  "li",
                  { class: "pd-item", "data-agent": agent.id },
                  h("div", { class: "pd-item-main" }, h("span", { class: "pd-item-name" }, agent.name), h("span", { class: "pd-choice-id" }, agent.id), agent.known ? null : h("div", { class: "pd-muted pd-small" }, "Set up outside Pinboard.")),
                  agent.known ? h("button", { class: "secondary small", type: "button", id: `remove-agent-${agent.id}`, onclick: () => void startSub(current, { kind: "remove-agent", agent: agent.id, name: agent.name }) }, "Remove…") : null
                )
              )
            ),
        details.addable.length > 0 ? h("div", { class: "pd-actions", style: undefined }, h("button", { class: "secondary", type: "button", id: "add-agent", onclick: () => setSub(current, { kind: "add-agent" }) }, icon("plus", 14), "Add an agent")) : null
      ),
      h("h2", { class: "pd-section-title" }, "Projects"),
      details.projects.map((project, index) => projectCard(current, details, project, index)),
      h("div", { class: "pd-actions" }, h("button", { class: "secondary", type: "button", id: "add-project", onclick: () => void startAddProject(current) }, icon("plus", 14), "Add a project")),
      forget
    )
  );
}

function projectCard(current: View & { kind: "manage" }, details: WorkspaceDetails, project: ProjectDetails, index: number): Node {
  return h(
    "section",
    { class: "pd-card", "data-project": project.name },
    h(
      "div",
      { class: "pd-project-head" },
      h("span", { class: "pd-project-name" }, project.name),
      project.holdsBoard ? h("span", { class: "pd-tag pd-tag-new" }, "holds the board") : null,
      h("span", { class: "pd-grow" }),
      h("button", { class: "secondary small", type: "button", onclick: () => void openOnBoard(current.id, project.name) }, "Open on the board"),
      h("button", { class: "secondary small", type: "button", onclick: () => void bridge.call("reveal", project.folder) }, revealWords())
    ),
    h("div", { class: "pd-project-folder" }, project.folderShown),
    project.missing ? h("div", { class: "pd-note pd-note-danger" }, icon("alert"), h("div", {}, "The folder is not there any more.")) : null,
    !project.citable ? h("p", { class: "pd-muted pd-small" }, `A card cannot link this project's files as ${project.name}:<path>: its folder is not ${project.name} in the workspace folder (${details.workspaceFolderShown}).`) : null,
    project.agents.length > 0
      ? h(
          "div",
          { class: "pd-agents-here" },
          project.agents.map((agent, agentIndex) =>
            h(
              "div",
              { class: "pd-agent-here", "data-agent": agent.id },
              h(
                "div",
                { class: "pd-agent-here-head" },
                h("span", { class: "pd-item-name" }, agent.name),
                h(
                  "span",
                  { class: "pd-muted pd-small pd-grow" },
                  agent.text === "present" ? `The note is in ${agent.file}.` : agent.text === "missing" ? `No note in ${agent.file} yet.` : agent.id === "codelead" ? "Reads the board by itself." : "Nothing to write here yet."
                ),
                agent.text === "missing" ? h("button", { class: "secondary small", type: "button", id: `text-on-${index}-${agent.id}`, onclick: () => void startSub(current, { kind: "text", folder: project.folder, project: project.name, agent: agent.id, name: agent.name, on: true }) }, "Write the note…") : null,
                agent.text === "present" ? h("button", { class: "secondary small", type: "button", id: `text-off-${index}-${agent.id}`, onclick: () => void startSub(current, { kind: "text", folder: project.folder, project: project.name, agent: agent.id, name: agent.name, on: false }) }, "Remove the note…") : null
              ),
              h("div", { class: "pd-copy-row" }, h("pre", { class: "pd-message-text" }, agent.message.text), copyButton(agent.message.text, `manage-copy-${index}-${agentIndex}`))
            )
          )
        )
      : null,
    index === 0
      ? h("p", { class: "pd-muted pd-small", style: undefined }, "This project holds the workspace's board, so it stays while the workspace is in the list.")
      : h("div", { class: "pd-actions", style: undefined }, h("button", { class: "text-button danger", type: "button", id: `remove-project-${index}`, onclick: () => setSub(current, { kind: "remove-project", folder: project.folder, project: project.name }) }, "Remove from the workspace…"))
  );
}

async function openOnBoard(id: string, project: string): Promise<void> {
  await go({ kind: "home" });
  await bridge.call("openOnBoard", id, project);
}

function setSub(current: View & { kind: "manage" }, sub: Sub | undefined): void {
  current.sub = sub;
  current.said = undefined;
  if (view === current) renderMain(true);
}

async function startSub(current: View & { kind: "manage" }, sub: Sub): Promise<void> {
  setSub(current, sub);
  if (sub.kind === "remove-agent") sub.preview = await bridge.call("previewRemoveAgent", current.id, sub.agent);
  if (sub.kind === "text") sub.preview = await bridge.call("previewText", current.id, sub.folder, sub.agent, sub.on);
  if (view === current && current.sub === sub) renderMain(false);
}

async function startAddProject(current: View & { kind: "manage" }): Promise<void> {
  const sub: Sub = { kind: "add-project", name: "", edited: false };
  setSub(current, sub);
  await chooseProjectFolder(current, sub);
}

async function chooseProjectFolder(current: View & { kind: "manage" }, sub: Sub & { kind: "add-project" }): Promise<void> {
  const folder = await bridge.call("chooseFolder");
  if (folder) {
    sub.folder = folder;
    if (!sub.edited) sub.name = folder.projectName;
    sub.preview = folder.problem ? undefined : await bridge.call("previewProject", current.id, folder.folder, sub.name);
  }
  if (view === current && current.sub === sub) renderMain(false);
}

async function finish(current: View & { kind: "manage" }, sub: Sub, run: () => Promise<Result>): Promise<void> {
  current.busy = true;
  renderMain(false);
  const result = await run();
  current.busy = false;
  sub.result = result;
  if (sub.kind === "forget" && result.ok) {
    await go({ kind: "home" });
    return;
  }
  if (view === current && current.sub === sub) renderMain(true);
}

function subView(current: View & { kind: "manage" }, sub: Sub): Node {
  const close = async (): Promise<void> => {
    setSub(current, undefined);
    await refreshManage(current);
  };
  const cancel = h("button", { class: "secondary", type: "button", id: "sub-cancel", onclick: () => void close() }, sub.result ? "Done" : "Cancel");
  const busy = current.busy === true;
  let title: string;
  let body: Child[] = [];
  let action: HTMLElement | null = null;
  switch (sub.kind) {
    case "add-agent": {
      const choices = current.details?.addable ?? [];
      title = sub.result ? "Send the agent its first message" : "Add an agent";
      if (sub.result) body = [doneView({ ...sub.result, done: [] }), sub.result.messages.length > 0 ? messagesView(sub.result.messages, "agent") : null];
      else if (sub.preview && sub.agent) {
        body = [h("p", { class: "pd-lead" }, "What will be written. Nothing is written until you click Add."), previewView(sub.preview)];
        const name = choices.find((choice) => choice.id === sub.agent)?.name ?? sub.agent;
        action = h("button", { class: "primary", type: "button", id: "sub-apply", disabled: busy || sub.preview.problems.length > 0, onclick: () => void finish(current, sub, () => bridge.call("addAgent", current.id, sub.agent!)) }, `Add ${name}`);
      } else {
        body = [
          h("p", { class: "pd-lead" }, "The agent joins the board once, and gets its note in every project of the workspace."),
          h(
            "fieldset",
            { class: "pd-choices pd-gap" },
            h("legend", { class: "pd-hidden" }, "Agents"),
            choices.map((agent) =>
              h(
                "label",
                { class: "pd-choice", "data-agent": agent.id },
                h("input", {
                  type: "radio",
                  name: "agent",
                  id: `add-${agent.id}`,
                  checked: sub.agent === agent.id,
                  onchange: () => {
                    sub.agent = agent.id;
                    nextButton.removeAttribute("disabled");
                  }
                }),
                h("span", { class: "pd-choice-name" }, agent.name, h("span", { class: "pd-choice-id" }, agent.id)),
                h("span", { class: "pd-choice-does" }, agent.does)
              )
            )
          )
        ];
        const nextButton = h(
          "button",
          {
            class: "primary",
            type: "button",
            id: "sub-next",
            disabled: !sub.agent,
            onclick: async () => {
              sub.preview = await bridge.call("previewAgent", current.id, sub.agent!);
              if (view === current && current.sub === sub) renderMain(true);
            }
          },
          "Next: review"
        );
        action = nextButton;
      }
      break;
    }
    case "remove-agent":
      title = `Remove ${sub.name}`;
      if (sub.result) body = [doneView(sub.result)];
      else {
        body = [h("p", { class: "pd-lead" }, `${sub.name} leaves this workspace: its note goes from every project. Nothing is written until you click Remove.`), sub.preview ? previewView(sub.preview) : h("p", { class: "pd-muted" }, "Reading…")];
        action = h("button", { class: "primary", type: "button", id: "sub-apply", disabled: busy || !sub.preview || sub.preview.problems.length > 0, onclick: () => void finish(current, sub, () => bridge.call("removeAgent", current.id, sub.agent)) }, `Remove ${sub.name}`);
      }
      break;
    case "text":
      title = sub.on ? `${sub.name}'s note in ${sub.project}` : `Remove ${sub.name}'s note from ${sub.project}`;
      if (sub.result) body = [doneView(sub.result), sub.result.messages.length > 0 ? messagesView(sub.result.messages, "text") : null];
      else {
        body = [h("p", { class: "pd-lead" }, "What will be written. Nothing is written until you click the button below."), sub.preview ? previewView(sub.preview) : h("p", { class: "pd-muted" }, "Reading…")];
        action = h(
          "button",
          { class: "primary", type: "button", id: "sub-apply", disabled: busy || !sub.preview || sub.preview.problems.length > 0, onclick: () => void finish(current, sub, () => bridge.call("setText", current.id, sub.folder, sub.agent, sub.on)) },
          sub.on ? "Write the note" : "Remove the note"
        );
      }
      break;
    case "add-project": {
      title = sub.result ? "The project joined the workspace" : "Add a project";
      if (sub.result) body = [doneView({ ...sub.result, done: [] }), sub.result.messages.length > 0 ? messagesView(sub.result.messages, "project") : h("p", { class: "pd-muted" }, "No agent takes part yet, so nothing was written in the project.")];
      else {
        const refresh = async (): Promise<void> => {
          if (!sub.folder || sub.folder.problem) return;
          sub.preview = PROJECT_NAME.test(sub.name.trim()) ? await bridge.call("previewProject", current.id, sub.folder.folder, sub.name.trim()) : { items: [], problems: [`"${sub.name}" cannot be a project's name: one word of letters, digits, ".", "-" and "_".`] };
          if (view === current && current.sub === sub) renderMain(false);
        };
        body = [
          h("p", { class: "pd-lead" }, "A project is a folder you work in. Its cards carry the tag repo:<name>, and the board's project selector shows them."),
          h(
            "section",
            { class: "pd-card" },
            h(
              "div",
              { class: "pd-field" },
              h("span", { class: "pd-field-label" }, "Folder"),
              h(
                "div",
                { class: "pd-folder" },
                h("div", { class: `pd-folder-path${sub.folder ? " pd-chosen" : ""}`, id: "project-folder-shown" }, icon("folder", 15), h("span", {}, sub.folder?.folderShown ?? "No folder chosen yet")),
                h("button", { class: "secondary", type: "button", id: "project-choose", onclick: () => void chooseProjectFolder(current, sub) }, sub.folder ? "Choose another…" : "Choose a folder…")
              )
            ),
            sub.folder?.problem ? h("div", { class: "pd-note pd-note-danger", role: "alert" }, icon("alert"), h("div", {}, sub.folder.problem)) : null,
            h(
              "label",
              { class: "pd-field" },
              h("span", { class: "pd-field-label" }, "Project name"),
              h("input", {
                class: "field-input",
                id: "new-project-name",
                type: "text",
                value: sub.name,
                autocomplete: "off",
                spellcheck: "false",
                oninput: (event: Event) => {
                  sub.name = (event.target as HTMLInputElement).value;
                  sub.edited = true;
                },
                onchange: () => void refresh()
              }),
              h("span", { class: "pd-field-hint" }, "Its cards get the tag repo:<name>.")
            )
          ),
          sub.preview ? h("h2", { class: "pd-section-title" }, "What will be written") : null,
          sub.preview ? previewView(sub.preview) : null
        ];
        action = h(
          "button",
          { class: "primary", type: "button", id: "sub-apply", disabled: busy || !sub.folder || !!sub.folder.problem || !sub.preview || sub.preview.problems.length > 0, onclick: () => void finish(current, sub, () => bridge.call("addProject", current.id, sub.folder!.folder, sub.name.trim())) },
          "Add the project"
        );
      }
      break;
    }
    case "remove-project":
      title = `Remove ${sub.project} from the workspace`;
      if (sub.result) body = [doneView(sub.result)];
      else {
        body = [h("p", { class: "pd-lead" }, `${sub.project} leaves the workspace's list on this computer. Its folder and its files stay as they are, the agents' notes included; its cards stay on the board.`)];
        action = h("button", { class: "primary", type: "button", id: "sub-apply", disabled: busy, onclick: () => void finish(current, sub, () => bridge.call("removeProject", current.id, sub.folder)) }, "Remove from the workspace");
      }
      break;
    case "forget":
      title = `Remove ${current.name} from the list`;
      if (sub.result) body = [doneView(sub.result)];
      else {
        body = [h("p", { class: "pd-lead" }, "The workspace leaves Pinboard's list on this computer. The board and every file of its projects stay as they are: you can add the folder again at any time.")];
        action = h("button", { class: "primary", type: "button", id: "sub-apply", disabled: busy, onclick: () => void finish(current, sub, () => bridge.call("forget", current.id)) }, "Remove from the list");
      }
      break;
  }
  return h("div", { class: "pd-page", id: "manage-step" }, h("div", { class: "pd-sheet" }, h("p", { class: "pd-eyebrow" }, `Workspace ${current.name}`), h("h1", { class: "pd-title", tabindex: "-1" }, title), ...body, h("div", { class: "pd-foot" }, cancel, h("span", { class: "pd-grow" }), action)));
}

// ---------------------------------------------------------------------------------------------
// The pinboard command

async function openCommand(): Promise<void> {
  const next: View = { kind: "command" };
  await go(next);
  next.info = await bridge.call("launcher");
  if (view === next) renderMain(false);
}

/** Runs one of the command screen's actions, then shows what it did and the command as it is now. */
async function commandAction(current: View & { kind: "command" }, method: "installLauncher" | "removeLauncherLine" | "removeLauncher"): Promise<void> {
  current.busy = true;
  renderMain(false);
  current.result = await bridge.call(method);
  current.info = current.result.launcher ?? (await bridge.call("launcher"));
  current.busy = false;
  if (view === current) renderMain(false);
}

/** Where Install or Repair puts the command, in words. */
function planWords(plan: CommandPlanShown): string {
  if (plan.how === "path") return `in ${plan.dirShown} (a folder your terminal already searches)`;
  if (plan.how === "line" && plan.line && plan.line.change !== "same") return `in ${plan.dirShown}, and adds one line to ${plan.line.fileShown} so that terminals find it`;
  if (plan.how === "line" && plan.line) return `in ${plan.dirShown} (the line in ${plan.line.fileShown} lets terminals find it)`;
  return `in ${plan.dirShown}`;
}

function commandView(current: View & { kind: "command" }): Node {
  const info = current.info;
  const busy = current.busy === true;
  const close = h("button", { class: "secondary", type: "button", id: "command-close", onclick: () => void go({ kind: "home" }) }, "Close");
  const head = [
    h("h1", { class: "pd-title", tabindex: "-1" }, "The pinboard command"),
    h("p", { class: "pd-lead" }, "Your agents read and write the board with the pinboard command, from any project of a workspace: pinboard check, pinboard new, pinboard reply. Pinboard installs it for you; it runs with this app, with no npm.")
  ];
  if (!info) return h("div", { class: "pd-page", id: "command" }, h("div", { class: "pd-sheet" }, ...head, h("p", { class: "pd-muted" }, "Reading…"), h("div", { class: "pd-foot" }, close)));

  const installed = info.installed;
  const where = installed
    ? h("div", { class: "pd-note pd-note-plain", "data-command-where": "installed" }, icon(installed.current ? "check" : "info"), h("div", {}, h("strong", {}, `Installed, in ${installed.fileShown}.`)))
    : info.foreign
      ? h("div", { class: "pd-note pd-note-danger", "data-command-where": "foreign" }, icon("alert"), h("div", {}, `There is a pinboard in ${info.foreign} that is not Pinboard's. It stays as it is, so Pinboard does not install its own there.`))
      : h("div", { class: "pd-note pd-note-plain", "data-command-where": "missing" }, icon("info"), h("div", {}, h("strong", {}, "Not installed."), ` Install puts it ${planWords(info.plan)}.`));
  const found = !installed
    ? null
    : installed.found === true
      ? h("div", { class: "pd-note pd-note-plain", "data-command-found": installed.via ?? "path" }, icon("check"), h("div", {}, installed.via === "line" ? `Terminals you open find it, through the line Pinboard added to ${info.plan.line?.fileShown ?? "your shell's settings file"}.` : `Terminals find it: ${installed.dirShown} is a folder they already search.`))
      : installed.found === "unknown"
        ? h("div", { class: "pd-note pd-note-plain", "data-command-found": "unknown" }, icon("info"), h("div", {}, "Pinboard could not read your terminal's PATH, so it cannot tell whether terminals find it."))
        : h("div", { class: "pd-note pd-note-danger", "data-command-found": "no" }, icon("alert"), h("div", {}, `Terminals do not find it: ${installed.dirShown} is not on your PATH.${info.action === "repair" ? ` Repair puts it ${planWords(info.plan)}.` : ""}`));
  const otherCopy = info.otherCopy
    ? h("div", { class: "pd-note pd-note-plain", "data-command-other-copy": "true" }, icon("info"), h("div", {}, `It runs another copy of Pinboard: ${info.otherCopy}. This copy runs from its sources, so it leaves the command to that copy. Use this copy makes it run this one.`))
    : null;
  const outOfDate = installed && !installed.current && !info.otherCopy ? h("div", { class: "pd-note pd-note-plain" }, icon("info"), h("div", {}, `It is not the one this copy of the app writes. Repair writes it again, ${planWords(info.plan)}.`)) : null;
  const repaired = info.repaired
    ? h("div", { class: "pd-note pd-note-plain", "data-command-repaired": info.repaired.why }, icon("check"), h("div", {}, `Repaired on ${info.repaired.on}: ${info.repaired.why === "moved" ? "the app had moved" : "another copy of the app had installed it"}.`))
    : null;
  const shadow = info.shadow
    ? h("div", { class: "pd-note pd-note-danger", "data-command-shadow": "true", role: "alert" }, icon("alert"), h("div", {}, h("strong", {}, `Another pinboard comes first on your PATH: ${info.shadow}.`), " A terminal runs that one, not Pinboard's. Rename or remove it to use Pinboard's."))
    : null;
  const toAdd = info.action && info.plan.how === "line" ? lineBlock(info.plan) : null;

  const lines = info.lines.map((entry, index) =>
    h(
      "section",
      { class: "pd-card", "data-command-line": entry.fileShown },
      h("div", { class: "pd-write-head" }, h("h3", { class: "pd-card-title" }, "The line Pinboard added"), h("span", { class: "pd-file" }, entry.fileShown)),
      h("pre", { class: "pd-block" }, entry.block),
      h(
        "div",
        { class: "pd-inline" },
        h("p", { class: "pd-muted pd-small pd-grow" }, `Remove the line takes these lines out of ${entry.fileShown}, and nothing else.${installed?.via === "line" ? ` Terminals you open afterwards no longer find pinboard in ${installed.dirShown}.` : ""}`),
        h("button", { class: "secondary small", type: "button", id: index === 0 ? "command-remove-line" : `command-remove-line-${index}`, disabled: busy, onclick: () => void commandAction(current, "removeLauncherLine") }, "Remove the line")
      )
    )
  );

  const removable = installed !== undefined || info.lines.length > 0;
  const lineFiles = info.lines.map((entry) => entry.fileShown).join(" and ");
  const removeWords = installed
    ? `Deletes ${installed.fileShown}${lineFiles ? `, and the line Pinboard added to ${lineFiles}` : ""}. Nothing else is touched. Your agents cannot reach the board with pinboard until you install it again.`
    : `Takes the line Pinboard added out of ${lineFiles}. Nothing else is touched.`;
  const remove = removable
    ? h(
        "section",
        { class: "pd-danger-zone" },
        h("h3", { class: "pd-card-title" }, "Remove the command"),
        h("p", { class: "pd-muted pd-small" }, removeWords),
        h("button", { class: "secondary", type: "button", id: "command-remove", disabled: busy, onclick: () => void commandAction(current, "removeLauncher") }, "Remove the command")
      )
    : null;

  const actionLabel = info.action === "install" ? "Install the pinboard command" : info.otherCopy ? "Use this copy" : "Repair";
  return h(
    "div",
    { class: "pd-page", id: "command" },
    h(
      "div",
      { class: "pd-sheet" },
      ...head,
      current.result ? doneView(current.result) : null,
      current.result ? lineAddedView(current.result) : null,
      h("section", { class: "pd-card" }, where, found, otherCopy, outOfDate, repaired, shadow, toAdd, pathView(info, "command-path-copy")),
      lines,
      remove,
      h(
        "div",
        { class: "pd-foot" },
        close,
        h("span", { class: "pd-grow" }),
        info.action ? h("button", { class: "primary", type: "button", id: "command-install", disabled: busy, onclick: () => void commandAction(current, "installLauncher") }, actionLabel) : null
      )
    )
  );
}

// ---------------------------------------------------------------------------------------------
// Start

function handle(request: ShellRequest): void {
  if (request.kind === "new-workspace") void startFlow(request.folder);
  else if (request.kind === "add-existing") void startFlow(undefined, true);
  else if (request.kind === "manage") void openManage(request.id, state?.rows.find((row) => row.id === request.id)?.name ?? "Workspace");
  else void openCommand();
}

document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape" || view.kind === "home") return;
  if (view.kind === "manage" && view.sub && !view.busy) {
    setSub(view, undefined);
    void refreshManage(view);
    return;
  }
  if (view.kind === "new" && view.flow.busy) return;
  void go({ kind: "home" });
});

bridge.onState((next) => {
  const before = state?.content;
  state = next;
  const sideOnly = view.kind !== "home" || JSON.stringify(before) === JSON.stringify(next.content);
  if (sideOnly && document.getElementById("main")) {
    root.dataset.collapsed = String(next.collapsed);
    keeping(() => {
      const side = root.querySelector(".pd-side");
      if (side) side.replaceWith(sidebar(next));
    });
  } else render();
});
bridge.onRequest(handle);

void bridge.call("ready").then(({ state: first, requests }) => {
  state = first;
  render();
  for (const request of requests) handle(request);
});
