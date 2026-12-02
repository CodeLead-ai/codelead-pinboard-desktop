# Pinboard Desktop

Pinboard Desktop is a small app for your computer. It opens a **board** in a window of its own, and
it shows in the menu bar what waits on you.

A board is where you and your coding agents work together. It holds **cards**: tasks, questions,
decisions, ideas. Each card has a thread, like a short conversation. The agent writes on the board
from its session. You read and answer in the app. Nothing is lost in a chat that scrolls away.

The board is plain files inside your project. There is no account and no server on the internet.

![The app's window on a board: the columns Inbox, Backlog, Ideas, Pinned, Ready and In progress, with a question addressed to the person, two tasks, an idea and a decision.](docs/pictures/window.png)

*A board made up for this picture.*

**In this page**

- [Start in five minutes](#start-in-five-minutes)
- [Your first board](#your-first-board)
- [Working with the board](#working-with-the-board)
- [Bring your coding agent in](#bring-your-coding-agent-in)
- [The menu bar and the window](#the-menu-bar-and-the-window)
- [Make it an app you can double-click](#make-it-an-app-you-can-double-click)
- [Where your data lives](#where-your-data-lives)
- [When something goes wrong](#when-something-goes-wrong)
- [Everything the app does](#everything-the-app-does)
- [Working on the app](#working-on-the-app)
- [What is not tried yet](#what-is-not-tried-yet)

## Start in five minutes

**You need:**

- **Node.js 22.12 or later**, with npm.
- **git**.
- An internet connection for the install. After that the app works offline.

**Install and start:**

```sh
git clone https://github.com/CodeLead-ai/codelead-pinboard-desktop.git
cd codelead-pinboard-desktop
npm install
npm start -- ~/projects/my-app
```

Put your own project's folder in place of `~/projects/my-app`.

- `npm install` takes from ten seconds to a few minutes, depending on your connection. It also
  fetches the [Pinboard package](https://github.com/CodeLead-ai/codelead-pinboard), which holds
  the board itself, and builds it. You need no GitHub key.
- The first `npm start` may print `Downloading Electron binary...` and take a little longer.
- `npm start -- <folder>` opens the app on that folder.
- `npm start` alone opens the board you opened last.

## Your first board

Your project has no board yet? The app makes one.

1. Start the app on your project's folder: `npm start -- ~/projects/my-app`.
2. The app asks:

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

3. Click **Create the Board**. The board opens. **Cancel** writes nothing.

The dialog shows your folder's full path, and your own user name in place of `robin`.

**Two agents, or another name?** Open `docs/codelead/board/board.json` in your project and edit
its `participants`. For example, to add a second agent:

```json
{ "id": "codex", "kind": "agent", "name": "Codex" }
```

Save the file. The app picks the change up by itself.

**Commit the board folder** with the rest of your work. It is part of your project.

## Working with the board

![A card open beside the board: its type, column, colour mark, title, description, the task's fields, an attachment, and the start of its thread.](docs/pictures/card.png)

- **Columns.** Inbox, Backlog, Ideas, Pinned, Ready, In progress, For review, Done. Drag a card
  to move it.
- **Three columns are yours alone:** Pinned, Ready and Done. No agent moves a card into them.
- **Cards.** Click **+** on a column to make one. A card has a title, a type (task, question,
  decision, idea, review, note) and a description.
- **Threads.** Click a card to open it. Read its thread and answer at the bottom. Type `@` to
  address someone, for example `@claude`.
- **Decisions.** A decision card shows its question on its face. You answer in its `decided`
  field. The agent sees your answer at its next check.
- **Ready.** Drag a card to Ready to let an agent pick it up without you. The card must say three
  things first: how to tell it is done, what the agent may touch, and a limit in minutes or money.
- **Schedules.** The clock at the top opens them. A schedule puts a card in Ready at its times,
  for example every Monday at 9:00.

The full guide is in the Pinboard package:
[Using the board](https://github.com/CodeLead-ai/codelead-pinboard#using-the-board),
[Ready](https://github.com/CodeLead-ai/codelead-pinboard#handing-a-card-to-an-agent-ready),
[Scheduled cards](https://github.com/CodeLead-ai/codelead-pinboard#scheduled-cards).

## Bring your coding agent in

An agent takes part with a few commands. It runs them itself. You work in the app.

**1. Give your project the commands, once:**

```sh
cd ~/projects/my-app
npm install github:CodeLead-ai/codelead-pinboard
```

This adds the Pinboard package to your project. The commands are then `npx pinboard …`.
Install it in the project like this: installing it globally with `npm install -g` does not work.

**2. Tell the agent, once.** Put this in the file your agent reads at the start of every session
(`CLAUDE.md`, a root `AGENTS.md`, or the like):

```
This repository has a Pinboard in docs/codelead/board. Read docs/codelead/board/AGENTS.md
once per session and take part as `claude`. Where that file says `codelead board`, run
`npx pinboard` instead. Run `npx pinboard check --as claude` at the start of the session
and whenever asked.
```

For a second agent, give it the same text with its own id, for example `codex`.

**What `AGENTS.md` is.** The board holds a file named `AGENTS.md`. It teaches an agent that has
never seen a board: how to check what is new, reply, make cards, and take a card from Ready. It
names the commands `codelead board …`. They are the same commands as `npx pinboard …`. That is
why the text above tells the agent which name to use.

**An example.** The agent asks you a question:

```
$ npx pinboard new --type question --title "Which port should the dev server use?" --body "@robin 3000 or 5173?" --as claude
Created #1 (question) in Inbox: Which port should the dev server use?
docs/codelead/board/items/0001-which-port-should-the-dev-server-use.md
```

The card appears in the app with "@you" on it, and the menu bar says `1 for you`. You answer in
the card's thread. The agent reads your answer the next time it runs
`npx pinboard check --as claude`.

**The commands** (`npx pinboard --help`): `init`, `check`, `list`, `show`, `new`, `reply`, `move`,
`set`, `take`, `renew`, `release`, `archive`, `unarchive`, `validate`, `add-ready`, `import`,
`tidy`, `schedules`, `serve`. More in the package's
[Installing](https://github.com/CodeLead-ai/codelead-pinboard#installing) and
[The commands](https://github.com/CodeLead-ai/codelead-pinboard#the-commands).

**A board from the command line.** `npx pinboard init --person robin:Robin` makes a board too,
with the names you give. Unlike the app, it puts the board at the root of the git repository you
are in.

## The menu bar and the window

- **The menu bar** (macOS) shows a small icon and, beside it, what waits on you. For example:
  `2 for you · 1 to decide`.
  - **For you** counts the cards addressed to you.
  - **To decide** counts the decision cards that wait on your answer.
  - Nothing beside the icon means nothing waits.
- **The counts are live.** They change the moment an agent writes a card or you answer one.
- **The icon's menu:** the board's name, the two counts in words, **Show the board**,
  **Open a board folder…**, **Recent boards**, **Quit**.
- **Closing the window does not stop the app.** The board stays in the menu bar. Click
  **Show the board**, or the app in the Dock, to bring the window back.
- **Quit** stops it. Use the menu, or `Cmd+Q`.
- **Another project:** **Open a board folder…** (`Cmd+O`), or pick one under **Recent boards**.
  The app remembers the last ten.
- **On Windows** the icon sits in the tray, with the same words in its tooltip.

## Make it an app you can double-click

```sh
npm run pack
```

- **On a Mac** this makes `out/Pinboard-darwin-arm64/Pinboard.app` (on an Intel Mac,
  `darwin-x64`). It is about 250 MB. Move it to your Applications folder if you like, and open it.
- The command prints a warning about a missing `.icon` file. You can ignore it.
- **The app is not signed**, and it has no installer.
  - An app you build on your own Mac opens normally.
  - A copy you got from someone else is stopped by macOS the first time. Go to
    **System Settings → Privacy & Security**, find the message about Pinboard, and click
    **Open Anyway**.

## Where your data lives

- **The board** is files in your project, in `docs/codelead/board`:
  - `board.json`: the board's name, its columns, and who takes part.
  - `items/`: one text file per card.
  - `events.jsonl`: the log of what happened.
  - `AGENTS.md`: the guide for agents.
  - `cursors/`: what each participant has seen. It stays out of git.
- **The app's own files** are in its data folder (on macOS,
  `~/Library/Application Support/Pinboard`): the boards you opened, and the window's size and
  place. They never go into your project.
- **Nothing leaves your computer.** The app serves the board on `127.0.0.1` only, and its window
  may reach nothing else.

## When something goes wrong

| The app says | What it means | What to do |
|---|---|---|
| "That folder is not a board" … "There is no folder at …" | The path is a file, or it does not exist. | Choose a folder. |
| "That folder is not a board" … "The board.json in … cannot be used: …" | The file is broken. The words after the colon say how. | Fix the file, or run `npx pinboard validate` in the project. |
| "Refused: the board has no person among its participants …" | Nobody in `board.json` is a person. | Add one: `{ "id": "alex", "kind": "person", "name": "Alex" }`. |
| "The board cannot be opened" | The board's server did not start. | Choose the board again from the menu. |
| "The board cannot be created" | The folder could not be written, or a board appeared there meanwhile. | Check that you may write in the folder. |
| `!` in the menu bar, "The board cannot be read" in the menu | A file of the board is broken, often `board.json`. | Fix it. The counts come back by themselves. |
| "The app's tools are not installed …" | `npm install` has not run. | Run `npm install` in this repository. |
| "The Pinboard package is installed without its build …" | The install was cut short. | Run `npm install` again. If it stays, delete `node_modules` and run it once more. |

**No window opens when you start it from a terminal inside an editor?** Such a terminal can set
`ELECTRON_RUN_AS_NODE`. `npm start` removes it. If you start Electron another way, unset it first.

## Everything the app does

- **A window on one board.** The app starts the board's server inside itself and shows the board's
  page. It is the Pinboard package's own page, so everything works as it does there.
- **A folder given** (`npm start -- <folder>`): the board folder itself, or a folder that holds one
  in `docs/codelead/board`. The app does not look in the folders above it.
- **No folder given:** the board you opened last. The first time, the app asks for a folder.
- **A folder with no board:** the app offers to create one.
- **A folder that cannot be opened** is refused with the reason. The app keeps showing the board it
  showed before.
- **The menu bar or the tray:** what waits on you, live, and a menu.
- **Recent boards:** the last ten, in the icon's menu and under **File → Open Recent**.
- **Closing the window** hides it. **Quit** ends the app and its server.
- **One app at a time.** Starting it again shows the open window, with the folder you gave.
- **Links.** A web or mail link opens in your browser. A link to a card's file opens in VS Code,
  when VS Code is installed. The window itself never leaves the board.
- **Only this computer.** The server listens on `127.0.0.1`. Every other network request from the
  window is blocked. The page gets no permissions (no camera, no notifications) and cannot
  download files.
- **Schedules keep running** while the app has a board open, also with the window closed. Due
  cards are made when the app starts, then every minute.
- **The window's size and place are remembered.** The first time it opens at 1320 × 860, or
  smaller on a small screen.
- **Spelling.** On macOS, text fields use the system's spell checker.
- **The menus.** **File**: Open a Board Folder… (`Cmd+O`), Open Recent, Close Window (`Cmd+W`).
  **View**: Reload, Actual Size, Zoom In, Zoom Out, Toggle Full Screen.

## Working on the app

- `npm test` runs the typecheck, the build, then every test. One test starts the real app on
  boards in a temporary folder.
- `npm run typecheck` and `npm run build` run each step alone.
- **The icon.** `assets/icon.svg` is the one source. `npm run icons` makes `assets/icon.png`,
  `assets/icon.icns` and `assets/icon.ico` from it. Three candidates are in
  `assets/icon-candidates/` (`a.svg`, `b.svg`, `c.svg`); the icon is `b` for now. To use another
  one: copy its SVG over `assets/icon.svg`, run `npm run icons`, and commit the files it made.
  The small menu bar and tray icons are drawn in code (`src/icon.ts`).
- **The Pinboard package** is pinned to one commit in `package.json`. To move to a newer one:
  change the commit there, run `npm install`, then `npm test`.

## What is not tried yet

- **Windows.** The code has its Windows path (the tray, `Ctrl+O`, `Pinboard.exe` from
  `npm run pack`). Nobody has run it there yet.
- **Linux.** Not tried.
- The app was built and tested on macOS, on Apple silicon.

## Licence

MIT. See [LICENSE](LICENSE).
