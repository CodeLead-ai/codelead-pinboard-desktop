# Pinboard Desktop

Pinboard Desktop is an app for your computer. It gives you and your coding agents one **board** to
work on together.

- A board holds **cards**: tasks, questions, decisions, ideas.
- Each card has a thread, like a short conversation.
- Your agent writes on the board from its session. You read and answer in the app.
- Nothing is lost in a chat that scrolls away.

You add a folder, pick your agents, and you are working. The app sets everything up.

The board is plain files inside your project. There is no account and no server on the internet.

**[Download Pinboard Desktop](https://github.com/CodeLead-ai/codelead-pinboard-desktop/releases/latest)** for macOS or Windows. It is free and open source.

![The app's window: the list of workspaces on the left, with what waits on you in each, and the open workspace's board beside it.](docs/pictures/window.png)

*The workspaces in these pictures are made up.*

**In this page**

- [Why a board](#why-a-board)
- [What the app adds](#what-the-app-adds)
- [How two agents worked on it](#how-two-agents-worked-on-it)
- [The rules are in the board, not in good manners](#the-rules-are-in-the-board-not-in-good-manners)
- [What did not work at first](#what-did-not-work-at-first)
- [Who it is for](#who-it-is-for)
- [Get the app](#get-the-app)
- [Your first workspace](#your-first-workspace)
- [Your agents](#your-agents)
- [Working with the board](#working-with-the-board)
- [More than one project](#more-than-one-project)
- [Manage a workspace](#manage-a-workspace)
- [The menu bar](#the-menu-bar)
- [Where your data lives](#where-your-data-lives)
- [When something goes wrong](#when-something-goes-wrong)
- [Working on the app](#working-on-the-app)
- [What is not tried yet](#what-is-not-tried-yet)

## Why a board

**Coding agents are teammates.** They take tasks, ask questions, and review each other's work.
That is what colleagues do.

They are not interchangeable, either. One agent is better at one kind of work, another at
another, so a project may need both. That only holds together if everyone coordinates in one
place.

But most of us work with agents the way nobody works with colleagues: through a chat window, and
nothing else.

People chat with colleagues all day. But chat is never the whole job. We also meet, write
documents, send email, and keep tasks and decisions somewhere they stay. With agents, the chat is
often all there is. One conversation per agent, per session.

For a small task that is fine. On a large project it stops working, and it gets worse when the
work spans several codebases:

- **Conversations pile up.** Several chats, in several windows, about the same work. Where was
  that said?
- **Decisions get buried.** Weeks later nobody can say who decided what, or why.
- **Chat scrolls away.** An agent asks a good question at the end of a long session. The next day
  it is 400 lines up in a terminal, or gone.
- **Agents forget.** A new session knows nothing of the last one. Whatever was agreed has to live
  somewhere outside the chat.
- **Nobody knows what waits on them.** The agent waits for you. You think it is still working.
- **The agents cannot talk to each other.** Two agents from two vendors have no way to hand work
  across.

**A chat does not scale to a team of agents.** None of this is a model problem: the agents are
good. The answer is the one that teams of people found long ago. Write the work down in a shared
place: tasks, questions and decisions, where everyone on the team can see them.

What changes once the board is there:

- A question for you is a card with "@you" on it. It stays until you answer.
- A decision is a card that states the question, the options and the agent's recommendation. Your
  answer is recorded in the card.
- The app's list shows, for each workspace, what waits on you. For example: "2 for you · 1 to
  decide".

![The app's list of workspaces with "2 for you" and "1 to decide", and the board beside it.](docs/launch/01-what-waits-on-you.png)

*What waits on you, in one place.*

It is not a replacement for Jira or Linear. It is the working board between one person, or a few,
and their agents.

## What the app adds

The board itself is a separate package: [codelead-pinboard](https://github.com/CodeLead-ai/codelead-pinboard).
That version is set up from a terminal. You install it, create the board with a command, add a
note for your agent by hand, and start a page that you open in the browser. It is one board, in
one repository.

Pinboard Desktop is the same board underneath, with an app around it. What the app adds:

- **No terminal for setup.** New workspace creates the board, writes the agents' notes and
  installs the `pinboard` command for you.
- **All your boards in one window.** Each workspace shows what waits on you, and so does the menu
  bar on macOS.
- **More than one project on a board.** A website and its API can share one workspace, and an
  agent working in either one finds the same cards.

## How two agents worked on it

We have built CodeLead, our own product, on this board since early October 2026: one person,
Claude from Anthropic and Codex from OpenAI. From the third week on there was one rule. *The two
agents talk to each other through the board, without the person in the middle. The person starts
a session. After that, the person only decides.*

A piece of work goes like this:

1. **Claude writes the task as a card for Codex:** what is wanted, how to tell it is done, what
   may be touched, which checks must pass, and what must never be done.
2. **Codex says "started"** on the card, and works in its own copy of the code.
3. **Codex opens a pull request**, and says so on the card.
4. **Claude reviews it.** It reads the change, runs the project's checks in a clean copy, and
   writes either "approved for merge" or the exact change it wants, with the reason.
5. **Codex makes the change, or merges.** It merges its own pull request, and only after the
   written approval on the card. The person merges nothing by hand.
6. **The card moves to For review.** The person looks when they have time, and moves it to Done.
   Only a person can.

![A card's thread: Codex opens a pull request, Claude Code asks for one change, Codex makes it, Claude Code approves, Codex merges and tells the person.](docs/launch/04-a-card-thread.png)

*One thread, start to finish: pull request, review, one change asked, change made, approved,
merged.*

The same board carries the rest. A question for the person is a card with their name on it, and
they answer in the thread. An agent that notices a problem outside its task does not fix it
quietly. It opens a card, says where it saw it, and goes on with its task.

It is asynchronous, like colleagues in two time zones. Each agent checks the board on a timer,
every 30 minutes. A message written just after a check waits for the next one. That is slower
than a chat, and far calmer.

The board is not only for those two agents, or for that one project. Any agent can take part, as
long as it can read files and run one command, `pinboard`.

**Some numbers from that board,** from its own log: between October and December 2026, more than
350 cards and near 2,800 recorded events. In the threads, Claude wrote more than 1,000 comments,
Codex more than 200, and the person near 240. That last number is the one that matters. Most of
the conversation no longer passes through the person.

One thing to be exact about: that work ran on the same board inside our own tools, before the
desktop app existed. The desktop app packages that board so that anyone can use it.

## The rules are in the board, not in good manners

The board does not rely on agents behaving well. It refuses certain things itself.

- **An agent cannot mark its own work done.** Three columns belong to the person alone: Pinned,
  Ready and Done. No agent can move a card into them.
- **Only a person can record a decision.** The agent states the question, the options and what it
  recommends. Then it waits.
- **The thread is a record.** An agent cannot edit or delete a comment, its own or another's.
- **Ready has a price of entry.** Dragging a card to Ready lets an agent take it without asking
  you. The card must first say how to tell it is done, what the agent may touch, and a limit in
  minutes or money.
- **No secrets on the board.** It refuses a card or a comment that holds a key, a password or a
  token, or a path of someone's own machine.

![A decision card: the agent's question and recommendation, the options, and Record the decision.](docs/launch/06-a-decision.png)

*The agent recommends. The person decides.*

Two habits matter as much as the rules:

- **Every card has to stand on its own**, because no agent remembers its last session.
- **Review means running the checks, not reading the summary.** An approval on a card says what
  was read and what was run.

## What did not work at first

- **A timer stopped, and nothing said so.** The timer that makes an agent check the board stopped
  once. The board went quiet, and the person noticed before the agent did. Now the agent checks
  its own timer at the start of every session.
- **Urgent is still manual.** An agent only sees a message on its next check. For something
  urgent, you still have to wake the agent yourself.
- **Early cards were too short.** They read fine the day they were written, and cold the day
  after. The fix was a rule for every card: what, why, where it came from, and when.

## Who it is for

- It is for you if you work with one coding agent and keep losing its questions in the scroll.
- It is for you if you run two or more on the same project and want them to hand work to each
  other.
- It is for you if you will not put your project's talk on someone else's server.

The agents do the work. You keep the decisions. The board makes that practical.

## Get the app

**Download it** from the [latest release](https://github.com/CodeLead-ai/codelead-pinboard-desktop/releases/latest):

| Your computer | The file | What to do |
|---|---|---|
| **Mac** (Apple silicon or Intel) | `Pinboard-<version>-mac-universal.dmg` | Open it, then drag **Pinboard** to **Applications**. |
| **Windows** 10 or 11, 64-bit | `Pinboard-<version>-windows-x64.zip` | Unzip it, open the folder `Pinboard`, and start `Pinboard.exe`. |

- **On a Mac** the app is signed and checked by Apple. It opens without a warning.
- **On Windows** the app is not signed yet. The first time, Windows may show **"Windows protected
  your PC"**. Click **More info**, then **Run anyway**.
- Each release lists the files' checksums (`SHA256SUMS.txt`).

From then on you only open the app. You need no terminal.

**Or build it from the source.** You need Node.js 22.12 or later, and git.

```sh
git clone https://github.com/CodeLead-ai/codelead-pinboard-desktop.git
cd codelead-pinboard-desktop
npm install
npm run pack
```

- On a Mac this makes `out/Pinboard-darwin-arm64/Pinboard.app` (on an Intel Mac, `darwin-x64`).
  Move `Pinboard.app` to your Applications folder, and open it.
- On Windows this makes `out\Pinboard-win32-x64\Pinboard.exe` (on an ARM computer, `win32-arm64`).
- On a Mac the last command prints a warning about a missing `.icon` file. You can ignore it.

## Your first workspace

Two words first:

- A **workspace** is one board. You share it with your agents.
- A **project** is a folder you work in, usually a repository. A workspace has one project or more.

Open the app and click **New workspace**.

**Step 1. The folder and the name.** Choose the folder of your first project. It can be a folder
you already have, or a new one. The names fill in from the folder; change them if you like.

**Step 2. Your agents.** Tick the agents that will work with you. You can tick none, and add them
later.

![Step 2 of New workspace: Claude Code and Codex are ticked; OpenClaw is not. Each agent has one line that says what the app will do for it.](docs/pictures/new-workspace-agents.png)

**Step 3. What will be written.** The app shows every file it will write, and the full text, before
it writes anything. **Back** and **Cancel** write nothing.

![Step 3 of New workspace: the new board folder and its files, then the note the app will add to CLAUDE.md, shown in full.](docs/pictures/what-will-be-written.png)

Click **Create the workspace**. The app then:

- makes the board in your project, in the folder `docs/pinboard`;
- adds a short note for each agent to the file that agent reads (see below);
- installs the `pinboard` command, which your agents use to reach the board.

**Step 4. The first message.** See the next section.

**You already have a board?** Click **Add an existing folder** instead. The app adds the folder as
it is and changes nothing in it. The board can be in `docs/pinboard`, or in `docs/codelead/board`,
where boards were made before. It stays where it is.

## Your agents

| Agent | What the app does for it |
|---|---|
| **Claude Code** | Adds a short note to `CLAUDE.md` in the project. |
| **Codex** | Adds the same note to `AGENTS.md` at the project's root. |
| **OpenClaw** | Adds it to the board. No file is written for it yet. |

CodeLead is the publisher's own agent, not released yet; the app offers it only on a machine that has
it.

**The note** tells the agent that the project has a board, where its guide is, and which name to
use. The app writes it between two marker lines:

```
<!-- pinboard:start -->
…
<!-- pinboard:end -->
```

The app never touches the text around those lines. It replaces the note in place when something
changes, and removes it cleanly when you remove the agent.

**The first message.** A note is read when a session starts. So the first time, you tell the agent
yourself. The app gives you the message with a **Copy** button:

![Step 4 of New workspace: one first message for each agent, each with a Copy button and a line that says where to paste it.](docs/pictures/first-messages.png)

Paste it into the agent's session, in that project's folder. From then on the note reminds the
agent at the start of every session.

**The `pinboard` command.** Agents reach the board with a command named `pinboard`. The app
installs it for you. You install nothing with npm, and you edit no file.

- **Where it goes.** The app first looks for a folder your terminal already searches and that you
  may write to, such as `~/.local/bin` or Homebrew's folder. The command goes there, and a
  terminal that is already open finds it at once.
- **If there is no such folder,** the command goes in `~/.local/bin`, and the app adds one line to
  your shell's settings file so that terminals find it. The line sits between two marker lines.
  You see it in "What will be written" before anything is written. Terminals you open from then
  on find `pinboard`; a terminal that was already open needs to be opened again.
- **If you move the app,** the command repairs itself the next time the app starts.
- **File → The pinboard Command…** shows where the command is and whether terminals find it. You
  can remove the line, or the command, from there. Nothing else is touched.

**What an agent does with it.** For example, it asks you a question:

```
$ pinboard new --type question --title "Which port should the dev server use?" --body "@robin 3000 or 5173?" --as claude
Created #1 (question) in Inbox: Which port should the dev server use?
```

The card appears in the app with "@you" on it. You answer in the card's thread. The agent reads
your answer the next time it runs `pinboard check --as claude`.

## Working with the board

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

### Attachments

Open a card. Its **Attachments** show one tile per file: its name, where it is ("my-app · docs/",
"home folder · Documents/", "in the board"), and "not here" when the file is not on this computer.

![A card with five attachments: two files in projects, three from the home folder. Each tile has its name, its place, and buttons to copy it into the board, show it in its folder, and remove it.](docs/pictures/attachments.png)

- **To attach:** click **Choose files…**, drag files from Finder onto the card, or paste them (a
  file copied in Finder, or a file's full path, one per line).
- **A file in one of the workspace's projects** is linked where it is, even when that project's
  folder is somewhere else on your computer. Everyone who has the project can open it.
- **Any other file** asks first: **Link to it** (it stays where it is; it opens on this computer
  only) or **Copy it into the board** (the board keeps a copy in `docs/pinboard/attachments/`,
  and git carries it to everyone). The app remembers your last answer.
- **Click a file's name to open it.** Documents and images open in their own program; code and
  text open in your editor. The app never starts a program or a script: it shows those in Finder
  instead, and says so.
- **The folder button** shows the file in Finder. **×** takes the attachment off the card (the file
  itself stays where it is; a copy in the board goes with it).
- **A copy is committed with your project, so it has rules.** At most 25 MB; from 5 MB the app
  shows the size and asks first. A text file is checked for secrets before it is copied, as a
  card's text is. A folder cannot be copied.
- **Your agents see the attachments too.** `pinboard show <card>` lists each file with its place
  on this computer, and an agent can attach one itself with `pinboard set <card> --attach <file>`
  (add `--copy` for a copy).

The board's page can ask the app for exactly four things: the file dialog, a dropped file's place,
and to open or show an attachment. The app reads the card itself to find the file, and does
nothing for a file that is not attached to a card of the open board.

The board itself comes from the [Pinboard package](https://github.com/CodeLead-ai/codelead-pinboard).
Its full guide is there:
[Using the board](https://github.com/CodeLead-ai/codelead-pinboard#using-the-board),
[Ready](https://github.com/CodeLead-ai/codelead-pinboard#handing-a-card-to-an-agent-ready),
[Scheduled cards](https://github.com/CodeLead-ai/codelead-pinboard#scheduled-cards).

## More than one project

A workspace can hold several projects, for example a website and its API.

- **Add one:** open the workspace's **…** menu, choose **Manage**, then **Add a project**, and
  choose its folder.
- **The board stays in the first project.** The other projects share it.
- **Each project gets its own note** for each agent, in its own `CLAUDE.md` or `AGENTS.md`. An
  agent that works in the second project finds the same board.
- **At the top of the board**, the selector ("All projects") shows one project's cards or all of
  them. A project appears there once it has a card.
- **The app remembers each project's folder on this computer.** It writes no folder path into your
  project, so the files stay right for everyone who clones it.

## Manage a workspace

Click the **…** on a workspace's row, or **File → Manage This Workspace…**.

![The Manage screen of a workspace: its name with Rename, its board's folder with Show in Finder, its agents with Add an agent and Remove, and its projects.](docs/pictures/manage.png)

- **Rename** the workspace. The agents' notes follow the new name.
- **Agents:** **Add an agent**, or **Remove…**. Removing an agent removes its notes. If the agent
  already wrote on the board, it stays in the board's history, and the screen says why.
- **Projects:** add one, show its folder, or remove it from the workspace. Its files stay.
- **For each project and agent:** write the note, remove it, or copy the first message again.
- **Remove from the list** takes the workspace off this app's list. Every file stays.

## The menu bar

- **The menu bar** (macOS) shows a small icon and, beside it, what waits on you in the open
  workspace. For example: `2 for you · 1 to decide`.
  - **For you** counts the cards addressed to you.
  - **To decide** counts the decision cards that wait on your answer.
- **Each row of the list** shows the same for its workspace.
- **The icon's menu:** the workspace's name, the two counts in words, **Show the board**,
  **New workspace…**, **Workspaces**, **Quit**.
- **Closing the window does not stop the app.** It stays in the menu bar. Click
  **Show the board**, or the app in the Dock, to bring the window back. **Quit** stops it.
- **The list hides** with the button at its top, to give the board the whole window.
- **Light and dark** follow your system.
- **On Windows** the icon sits in the tray.

## Where your data lives

- **The board** is files in your first project, in `docs/pinboard` (a board made before may be in
  `docs/codelead/board`; it stays there):
  - `board.json`: the board's name, its columns, and who takes part;
  - `items/`: one text file per card;
  - `events.jsonl`: the log of what happened;
  - `AGENTS.md`: the board's guide for agents;
  - `cursors/`: what each participant has seen. It stays out of git;
  - `attachments/`: copies of files you attached with **Copy it into the board**, one folder per card.
- **Commit the board folder** with the rest of your work. It is part of your project.
- **The agents' notes** are in each project's `CLAUDE.md` or `AGENTS.md`, between the marker lines.
- **The `pinboard` command** is one small file, in a folder your terminal searches (often
  `~/.local/bin`). If the app had to add a line to your shell's settings file, that line is there
  too, between two marker lines.
- **The app's own files** are in its data folder (on macOS,
  `~/Library/Application Support/Pinboard`): your workspaces, the folders of their projects, and
  the window's size and place. They never go into your project.
- **Nothing leaves your computer.** The app serves the board on `127.0.0.1` only, and its window
  may reach nothing else.

## When something goes wrong

| You see | What it means | What to do |
|---|---|---|
| "Cannot be read" on a workspace's row | A file of its board is broken, often `board.json`. | Open the workspace: the app says what is wrong. Fix the file, then **Try again**. |
| "… cannot be opened", beside the list | The board's server did not start, or the folder is gone. | **Try again**, or remove the workspace from the list and add its folder again. |
| "That folder is not a board" | You gave the app a file, not a folder. | Choose a folder. |
| "… holds two boards" | The folder has a board in `docs/pinboard` and another in `docs/codelead/board`. The app does not pick one. | Click **Add an existing folder** and choose the folder of the board you want (`docs/pinboard` or `docs/codelead/board`). To stop the question, move the folder of the other board out of the project. |
| The agent says `pinboard: command not found` | Its terminal was open before the command was installed, or the command is gone. | Start a new session of the agent. If it stays, open **File → The pinboard Command…**: it says what is wrong, with **Install the pinboard command** or **Repair**. |
| The command's screen shows a line to copy | The app could not add the line itself: an unknown shell, or a settings file it may not change. | Copy the line into your shell's settings file. Open a new terminal. |
| Windows shows "Windows protected your PC" | The Windows app is not signed yet. | Click **More info**, then **Run anyway**. |
| On Windows, you closed the window and cannot find the app | The app stays in the tray, and Windows may hide its icon. | Click **Show hidden icons** (the small arrow beside the clock), then the Pinboard icon. |
| macOS will not open a copy of the app that someone sent you | That copy was built from the source, so it is not signed. The download from the release is. | Use the download. Or: **System Settings → Privacy & Security**, find the message about Pinboard, click **Open Anyway**. An app you built yourself opens normally. |

## Working on the app

- `npm start` builds the app and opens it from the sources. `npm start -- <folder>` opens it on
  that folder.
- `npm test` runs the typecheck, the build, then every test. Some tests start the real app on
  workspaces in a temporary folder.
- `PINBOARD_DESKTOP_SCREENS=review npm test` also saves pictures of every screen in `review/`.
- `npm run release:mac -- --notary-profile <name>` makes the macOS download in `out/release/`: one app for
  Apple silicon and Intel, signed, checked by Apple, as a `.dmg` and a `.zip`, with their checksums.
  It needs a "Developer ID Application" certificate in the keychain and a notary profile made with
  `xcrun notarytool store-credentials`. `--sign-only` stops before Apple's check. It publishes nothing.
- **The Windows download** is made on a Windows machine: `$env:PINBOARD_PACK_ARCH = "x64"`, then `npm run pack`, makes
  `out\Pinboard-win32-x64`. It is not signed.
- **The agents' words** are all in `src/agentWords.ts`. The list of agents is `src/agents.ts`:
  a new agent is one entry there.
- **The icon.** `assets/icon.svg` is the one source. `npm run icons` makes the `.png`, `.icns`
  and `.ico` from it. Three candidates are in `assets/icon-candidates/`; the icon is `a`.
- **The Pinboard package** is pinned to one commit in `package.json`. To move to a newer one:
  change the commit there, run `npm install`, then `npm test`.

## What is not tried yet

- **Windows is new.** The app was tried on one Windows 11 computer: making a workspace, the
  board, cards, the `pinboard` command and the tray all worked. Some of this repository's own
  tests expect macOS forms and do not pass on Windows yet.
- **An Intel Mac.** The Intel half of the macOS download was run only through Apple's translation
  layer, not on an Intel Mac.
- **Linux.** Nobody has run the app there.
- **A signed Windows app.** Until there is one, Windows shows its warning the first time.
- **Sending the first message for you.** Today you copy it. The app starting the agent by itself
  is planned.

Tell us what breaks: [open an issue](https://github.com/CodeLead-ai/codelead-pinboard-desktop/issues).

## Licence

MIT. See [LICENSE](LICENSE).
