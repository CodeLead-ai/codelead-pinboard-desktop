# Pinboard Desktop

Pinboard Desktop opens a Pinboard board in a window of its own. It shows the board's page, and it
shows in the menu bar (macOS) or the tray (Windows) what waits on you.

Pinboard is the board between a person and their coding agents: cards with threads, kept as plain
files in the project's repository. The board and its page come from the
[Pinboard package](https://github.com/CodeLead-ai/codelead-pinboard). This app adds the window,
the counts, the folder dialog and the recent boards. There is no command to keep running and no
browser tab to find.

![The app's window on a board: columns Inbox, Backlog, Ideas, Pinned, Ready and In progress, with a question addressed to the person, two tasks, an idea and a decision.](docs/pictures/window.png)

*A board made up for this picture.*

## What you need

- **Node.js 22.12 or later** (`engines` in `package.json`), with npm.
- **git**, and access to GitHub and the npm registry: `npm install` fetches the Pinboard package
  from GitHub and builds it.
- macOS or Windows. The app was built and tested on macOS (Apple silicon). The code has a Windows
  path (the tray), not tried here. Linux is not tried either.

## Install and start

```sh
git clone https://github.com/CodeLead-ai/codelead-pinboard-desktop.git
cd codelead-pinboard-desktop
npm install
npm start -- ~/projects/my-app
```

- `npm install` fetches the app's tools, and the Pinboard package at the commit `package.json`
  names. npm builds that package as it installs it (the package's own `prepare` script). SSH keys
  for GitHub are not needed.
- Electron's program itself is downloaded the first time a command needs it (`npm start`,
  `npm test`, `npm run icons`). That command then prints `Downloading Electron binary...` first.
- `npm start -- <folder>` builds the app, then opens it on that folder. Give it the board folder
  itself (`~/projects/my-app/docs/codelead/board`) or the project that holds one
  (`~/projects/my-app`). A relative folder is read from where you typed the command.
- `npm start` with no folder opens the board you opened last (see below).

## Make the app

```sh
npm run pack
```

This makes the app for your computer in `out/`:

- macOS: `out/Pinboard-darwin-<arch>/Pinboard.app`, for example
  `out/Pinboard-darwin-arm64/Pinboard.app` on Apple silicon. It is about 250 MB.
- Windows: `out/Pinboard-win32-<arch>/Pinboard.exe` (not tried here).

Move `Pinboard.app` to your Applications folder if you like, and open it.

On a Mac, the packager prints a warning that it found no icon with the extension `.icon`. That is
expected: the app's icon is `assets/icon.icns`.

**The app is not signed** with a developer certificate. It has no installer.

- An app you build on your own Mac carries no quarantine flag, so macOS does not run its
  first-open check on it. (Checked: `xattr` shows no `com.apple.quarantine` on the packed app.
  That macOS then opens it without asking is standard Gatekeeper behaviour; not tried here by
  double-click.)
- A copy that came from somewhere else (a download, a chat attachment) gets the quarantine flag.
  macOS then refuses to open it and says it cannot verify the app. The way through, on recent
  macOS: **System Settings → Privacy & Security**, find the message about Pinboard, click
  **Open Anyway**. (Standard Gatekeeper behaviour; not tried here.)

## How a project gets a board

**From the app.** Choose a folder that has no board yet. The app asks:

> **Create a board in this folder?**
>
> There is no board in ~/projects/my-app yet. Pinboard can create one there.
>
> It writes one new folder, docs/codelead/board, inside the folder you chose. In it: board.json,
> AGENTS.md, events.jsonl, .gitignore, and the empty folders items and cursors. Nothing else is
> changed, and a file that is already there is kept as it is.
>
> The board will be called my-app-workspace. You are its person (robin). Claude Code (claude) is
> its agent. You can change these later in board.json.

(The dialog shows the full path of the folder, and your own user name instead of `robin`.)

- **Create the Board** writes the board and opens it.
- **Cancel** writes nothing.

The board goes in the folder you chose, not in a repository above it. The app uses the Pinboard
package's own code for this, the same as `pinboard init`.

**From the command line.** In the project's folder, with the Pinboard package installed there
(see "How a coding agent takes part" below):

```sh
cd ~/projects/my-app
npx pinboard init --person robin:Robin
```

```
Board created in docs/codelead/board: board.json, AGENTS.md, events.jsonl, .gitignore, items/, cursors/.
Participants: robin (person), claude (agent). Agents read docs/codelead/board/AGENTS.md.
```

It then prints the paragraph to give your agent (see "How a coding agent takes part").

Its options (`npx pinboard init --help`):

- `--name <name>`: the board's name (default: `<repository>-workspace`);
- `--person <id[:Name]>`: a person of the board (repeatable; default: this computer's user);
- `--agent <id[:Name]>`: an agent of the board (repeatable; default: `claude:Claude Code`);
- `--board <dir>`: the board folder (default: `docs/codelead/board` of the repository you are in);
- `--json`: print JSON.

Unlike the app, `pinboard init` puts the board at the root of the git repository you are in (in
the current folder when it is in no repository).

## What the app does

- **A window on one board.** The app starts the board's server itself, inside the app, and shows
  the board's page in its window. It is the Pinboard package's own page and server (the same code
  as `pinboard serve`), so everything on the page works the same way. The window's title is the
  page's: `Pinboard · my-app-workspace`.
- **A folder given.** `npm start -- <folder>` (or `Pinboard <folder>` for the packed app) opens the
  board in that folder. The folder is the board folder, or a folder that holds one in
  `docs/codelead/board`. The app does not look in the folders above it.
- **No folder given.** The app opens the board you opened last. A board that is gone since is
  dropped from the list without a word. The first time, the app asks for a folder. If you cancel
  that question and no board is open, the app quits.
- **A folder with no board.** The app offers to create one there (see above).
- **A folder that cannot be opened** is refused, with the reason: there is no folder there, its
  `board.json` cannot be read, or the board has no person. The app keeps showing the board it
  showed before; with none open, it asks for another folder.
- **The menu bar (macOS).** A small icon, and beside it what waits on you, for example
  `2 for you · 1 to decide`. Nothing beside the icon when nothing waits; `!` when the board cannot
  be read. "For you" counts the cards addressed to you (the "@you" on the page). "To decide"
  counts the decision cards that wait on you (not decided, not in the last column, not archived).
- **The tray (Windows).** An icon with the same words in its tooltip. A click on the icon shows
  the board, or asks for a folder when none is open.
- **The menu** of that icon:
  - the board's name;
  - the two counts in full words ("1 card is addressed to you", "No decision waits on you");
    a click shows the board;
  - **Show the board**;
  - **Open a board folder…**;
  - **Recent boards**: the boards you opened before, the open one checked;
  - **Quit**.
- **Live counts.** The counts change as soon as the board's files change: a card an agent writes,
  a decision you take, a card you open. The app follows the server's own stream of changes, as the
  page does. It does not poll.
- **Recent boards.** The last ten boards you opened, in the menu and in **File → Open Recent**.
- **The application menu.** On a Mac: **Pinboard** (About, Hide, Quit Pinboard `Cmd+Q`);
  **File**: Open a Board Folder… (`Cmd+O`), Open Recent, Close Window (`Cmd+W`); **Edit**;
  **View**: Reload, Actual Size, Zoom In, Zoom Out, Toggle Full Screen (and Toggle Developer Tools
  when started with `npm start`); **Window**. On Windows the same, without the Pinboard menu,
  with `Ctrl+O`, and with the system's quit item at the end of File instead of Close Window.
- **Closing the window** hides it. The board stays open, in the menu bar or the tray. A click on
  the app in the Dock (macOS) or on **Show the board** brings the window back. **Quit** stops the
  board's server and ends the app.
- **One app at a time.** Starting the app again does not open a second one. The running app shows
  its window, with the folder you gave the second start.
- **Links.** A web or mail link opens in your browser. A link to a card's file opens in VS Code
  (it is a `vscode://file/…` link: the system hands it to VS Code when VS Code is installed).
  The window itself never leaves the board; any other kind of link does nothing.
- **Only this computer.** The board's server listens on 127.0.0.1 only. The window may reach that
  server and nothing else: every other network request is blocked. The page gets no permissions
  (notifications, camera and the like are refused) and cannot download files.
- **Schedules keep running.** While the app has a board open (the window closed too, until you
  quit), the board's server makes the cards of the schedules that are due: when it starts, then
  every minute. This is the Pinboard package's server doing what it always does.
- **The window's size and place are remembered**, maximized or not. If its screen is gone, the
  window comes back on the main screen. The first time it opens at 1320 × 860, or smaller on a
  small screen.
- **The same address each time.** The app uses the server's last port again when it is free, so
  what the page keeps in your browser storage (a collapsed column, say) is still there.
- **Spelling.** On macOS, the page's text fields are checked with the system's own spell checker.

## Using the page

![A card open beside the board: its type, column, colour mark, title, description, the task's fields, an attachment, and the start of its thread.](docs/pictures/card.png)

The page is the Pinboard package's page. In brief:

- **Columns:** Inbox, Backlog, Ideas, Pinned, Ready, In progress, For review, Done. Drag a card to
  move it. Pinned, Ready and Done are yours: no agent moves a card into them.
- **Cards:** a title, a type (task, question, decision, idea, review, note) and a description in
  markdown. A new card lands in Inbox.
- **Threads:** open a card to read its thread and answer. Type `@` to address someone (`@claude`).
- **Decisions:** a decision card shows its question on its face. Your answer goes in its
  `decided` field. The agent sees it at its next check.
- **Ready:** drag a card to Ready to let an agent pick it up without you. It must say how to tell
  it is done, what it may touch, and a limit in minutes or money.
- **Schedules:** the clock at the top opens them. A schedule puts a card in Ready at its times.

The full guide is the package's README:
[Using the board](https://github.com/CodeLead-ai/codelead-pinboard#using-the-board),
[Ready](https://github.com/CodeLead-ai/codelead-pinboard#handing-a-card-to-an-agent-ready),
[Scheduled cards](https://github.com/CodeLead-ai/codelead-pinboard#scheduled-cards).

## How a coding agent takes part

- **`AGENTS.md`** in the board folder teaches the agent. It was written for an agent that has never
  seen a board: the files, how to check, reply, create cards and take a card from Ready. It tells
  the agent it may read and write the board's files with its own tools. It names the commands as
  `codelead board …`: the same commands as `pinboard …` below, under a host program's name.
- **Tell the agent once**, in the file it reads at the start of every session (`CLAUDE.md`, a root
  `AGENTS.md` or the like). For example:

  ```
  This repository has a Pinboard in docs/codelead/board. Read docs/codelead/board/AGENTS.md
  once per session, take part as `claude`, and run `npx pinboard check --as claude` at the
  start of the session and whenever asked.
  ```

- **The `pinboard` commands** come with the Pinboard package. Install it in the project, once (npm
  adds it to the project's `package.json`):

  ```sh
  cd ~/projects/my-app
  npm install github:CodeLead-ai/codelead-pinboard
  npx pinboard check --as robin
  ```

  The commands (`npx pinboard --help`): `init`, `check`, `list`, `show`, `new`, `reply`, `move`,
  `set`, `take`, `renew`, `release`, `archive`, `unarchive`, `validate`, `add-ready`, `import`,
  `tidy`, `schedules`, `serve`. The agent runs them; you work on the page. For example, an agent
  asks you a question:

  ```
  $ npx pinboard new --type question --title "Which port should the dev server use?" --body "@robin 3000 or 5173?" --as claude
  Created #1 (question) in Inbox: Which port should the dev server use?
  docs/codelead/board/items/0001-which-port-should-the-dev-server-use.md
  ```

  The card appears on the page with "@you", and the menu bar says `1 for you`.
- More: the package's [Installing](https://github.com/CodeLead-ai/codelead-pinboard#installing)
  and [The commands](https://github.com/CodeLead-ai/codelead-pinboard#the-commands).

## Where the data lives

- **The board** is files in the project's repository, in `docs/codelead/board`: `board.json`,
  `AGENTS.md`, `events.jsonl`, one markdown file per card in `items/`, and `cursors/` (what each
  participant has seen; kept out of git by the board's `.gitignore`). Commit the board folder with
  the rest of your work. The app keeps nothing of its own there.
- **The app's own files** are in its user-data folder (on macOS
  `~/Library/Application Support/Pinboard`): `recent-boards.json` (the boards you opened) and
  `app-state.json` (the window's place and the port). They never go into a board's folder.

## When something goes wrong

The app's own words, and what to do:

- **"That folder is not a board"**, with one of:
  - "There is no folder at …": the path is a file or does not exist. Choose a folder.
  - "The board.json in … cannot be used: …": the file is broken; the words after the colon say
    how (for example "board.json does not parse as JSON"). Fix the file, or run
    `npx pinboard validate` in the project.
  - "Refused: the board has no person among its participants, and the page writes as the
    board's person. …": add a person to `board.json`'s participants, as
    `{ "id": "alex", "kind": "person", "name": "Alex" }`.
- **"The board cannot be opened"**, with the server's words: the board's server did not start.
  The window hides; choose the board again from the menu.
- **"The board cannot be created"**, with the reason: the folder could not be written (no
  permission, say), or a board appeared there meanwhile.
- **`!` in the menu bar, and "The board cannot be read"** in the menu, with the server's words: a
  file of the board is broken, often `board.json`. Fix it; the counts come back by themselves.
- **When building:**
  - "The app's tools are not installed: run `npm install` in this repository first."
  - "The Pinboard package (@codelead/pinboard) is not installed: run `npm install` in this
    repository first."
  - "The Pinboard package is installed without its build: … Run `npm install` again; if it stays
    missing, delete node_modules and run `npm install`."
  - "The app is not built: run `npm run build` here first (npm run pack does it)."
- **No window opens from a terminal inside an editor:** such a terminal can set
  `ELECTRON_RUN_AS_NODE`, which makes Electron run as plain Node. `npm start` removes it; if you
  start Electron another way, unset it first.

## Working on the app

- `npm test`: the typecheck, the build, then every test. One test starts the real app on boards
  in a temporary folder.
- `npm run typecheck`, `npm run build`: each step alone.
- `npm run icons`: makes `assets/icon.png`, `assets/icon.icns` (macOS only, with `iconutil`) and
  `assets/icon.ico` from `assets/icon.svg`, and the previews of the candidate icons in
  `assets/icon-candidates/preview`. The drawing is done by Electron's own renderer.
- **The icon.** `assets/icon-candidates/` holds three candidates (`a.svg`, `b.svg`, `c.svg`);
  `assets/icon.svg` is a copy of `a.svg` for now. To use another one: copy its SVG over
  `assets/icon.svg`, run `npm run icons`, and commit the files it made. The menu bar and tray icons
  are drawn in code (`src/icon.ts`) and do not change.
- The Pinboard package is pinned to one commit in `package.json`. To move to a newer one: change
  the commit there, run `npm install`, then `npm test`.

## Licence

MIT. See [LICENSE](LICENSE).
