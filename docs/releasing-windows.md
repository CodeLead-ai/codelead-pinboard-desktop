# Making the Windows download

This page is for the person or the coding agent who makes the Windows download of Pinboard Desktop,
on a Windows machine. Read it to the end before you start.

## What you are asked to make

- **One file:** `Pinboard-<version>-windows-x64.zip`. Unzipped, it gives a folder `Pinboard` with
  `Pinboard.exe` inside. The version is the `version` of `package.json` (today `0.1.0`).
- **Its SHA-256 checksum.**
- **A report** of what you tried and what you saw (the form is at the end).

You publish nothing. The owner of the repository publishes the release.

## What you must know first

- **Nobody has run this app on Windows yet.** The code has its Windows paths: the tray icon, the
  `pinboard` command as a `.cmd` file, the line that adds its folder to the user's `Path`. None of
  it has been tried. Your first job is to find out what works. Expect some things to fail.
- **A failure is a result, not a blocker to hide.** Write down the exact words of every failure.
- The macOS download is made on a Mac with `npm run release:mac`. Nothing in this page concerns it.

## Rules

1. **Never push to `main`. Never publish, edit or delete a release.**
2. **A fix goes on a branch, as a pull request.** Fix only what is small and belongs to Windows.
   Keep what you change behind `process.platform === "win32"`, or show with a test that it changes
   nothing on other systems. You cannot run the macOS tests there, so say that in the pull request.
3. **Anything larger: stop and report.** Do not redesign.
4. **Use a new, empty folder for every try.** Do not open one of the owner's real projects with the
   app while you test.
5. **Install nothing without telling the owner first** (Node.js and git are the only things needed).
6. **No key, password or token** in a file, a commit, a pull request or the report.
7. **Do not sign the app.** There is no Windows signing certificate. Do not make, buy or borrow one.

## What the machine needs

- Windows 10 or 11.
- **Node.js 22.12 or later:** `node --version`.
- **git**, on the `Path`: `git --version`. `npm` uses it to fetch the board's package from GitHub.
- PowerShell. Every command below is for PowerShell.
- No compiler is needed. The app has no native module.

## Steps

### 1. Get the sources

```powershell
git clone https://github.com/CodeLead-ai/codelead-pinboard-desktop.git
cd codelead-pinboard-desktop
git log --oneline -1
npm ci
```

Write down the commit that `git log` printed. The download is made from that commit.

### 2. Run the tests

```powershell
npm test
```

This runs the typecheck, the build, then every test. Some tests start the real app on workspaces in
a temporary folder, with a temporary home folder: they do not touch the user's own settings.

- Write down the last lines: how many test files and tests passed and failed.
- For each failure, keep the test's name and the error's first lines.
- **Failures here do not stop the next steps.** Go on, so that the report covers everything.

### 3. Pack the app for x64

```powershell
$env:PINBOARD_PACK_ARCH = "x64"
npm run pack
```

- It must print `Packed out\Pinboard-win32-x64` with a size.
- **Why `x64` is set by hand:** without it the app is packed for this machine's own processor. On
  an ARM machine that would be `arm64`, which most Windows computers cannot run. An x64 app runs on
  both.

### 4. Try the packed app by hand

Start `out\Pinboard-win32-x64\Pinboard.exe`. Then go through this list, in this order. For each
line write **works** or **fails**, and for a failure what you saw. A person at the screen can do the
clicks while the agent keeps the list.

| # | Do this | It should |
|---|---|---|
| 1 | Start `Pinboard.exe` | Open a window that says "Start with a workspace". |
| 2 | Look at the taskbar and the tray | Show the app's icon (white brackets with a small board, on navy). |
| 3 | Make a new, empty folder with `git init` in it. In the app: **New workspace**, choose that folder | Go to step 2 of 4, "Which agents take part?". |
| 4 | Read the list of agents | Show Claude Code, Codex and OpenClaw. |
| 5 | Tick Claude Code, click **Next: review** | Show every file it will write. The board's folder ends in `docs\pinboard`. |
| 6 | Click **Create the workspace** | Show the first message for Claude Code, with a **Copy** button. |
| 7 | Read what the screen says about the `pinboard` command | Say where the command is, and either that new terminals find it, or one line to run once in PowerShell. |
| 8 | Click **Open the board** | Show the board with its columns. |
| 9 | Make a card in Inbox, open it, write a comment | Keep both. The card is a file under `docs\pinboard\items\`. |
| 10 | Open the folder | Hold `docs\pinboard\board.json` and a `CLAUDE.md` with a block between two `pinboard` marker lines. |
| 11 | Open a **new** PowerShell window in that folder: `pinboard where` | Print the board's folder. |
| 12 | In the same window: `pinboard check --as claude` | Print what is new for `claude`, with exit code 0. |
| 13 | Close the app's window, then use the tray icon | Show its menu; **Show the board** brings the window back. |
| 14 | Quit the app and start it again | List the workspace, and open its board. |

Two things this test changes on the machine, on purpose, because the real app does them:

- It writes `pinboard.cmd` under the user's `AppData\Local\Pinboard\bin`.
- It may add that folder to the user's `Path`.

Say both in the report. To undo them later: delete the `Pinboard` folders under `AppData\Local` and
`AppData\Roaming`, and take the `Pinboard\bin` entry out of the user's `Path`.

### 5. Make the zip

```powershell
$version = (Get-Content package.json | ConvertFrom-Json).version
New-Item -ItemType Directory -Force out\release | Out-Null
Remove-Item -Recurse -Force out\release\Pinboard -ErrorAction SilentlyContinue
Copy-Item -Recurse out\Pinboard-win32-x64 out\release\Pinboard
Compress-Archive -Path out\release\Pinboard -DestinationPath "out\release\Pinboard-$version-windows-x64.zip" -Force
Remove-Item -Recurse -Force out\release\Pinboard
Get-FileHash -Algorithm SHA256 "out\release\Pinboard-$version-windows-x64.zip"
```

Then check the zip itself, the way a stranger meets it:

1. Unzip it into another new folder.
2. Start `Pinboard\Pinboard.exe` from there.
3. Do lines 1, 2 and 14 of the list again.

### 6. What Windows will say about an unsigned app

The app is not signed. On another computer, after a download, Windows shows **"Windows protected
your PC"**. The way through is **More info**, then **Run anyway**. That is expected. Say it in the
report, so that the release's notes can say it too.

### 7. Hand it over

- Leave the zip in `out\release\` and give the owner its full path, its size and its checksum.
- **Only if the owner asks for it, and `gh` is signed in on this machine:** add the file to the
  release that already exists as a draft for this version. Add, nothing else:

```powershell
gh release upload "v$version" "out\release\Pinboard-$version-windows-x64.zip" --repo CodeLead-ai/codelead-pinboard-desktop
```

  If that release does not exist, stop and say so. Do not create it.

## Optional: a second zip for ARM computers

Only if the owner asks. The same steps with `$env:PINBOARD_PACK_ARCH = "arm64"`, the folder
`out\Pinboard-win32-arm64`, and the name `Pinboard-<version>-windows-arm64.zip`.

## The report

Give the owner this, filled in:

```text
Commit built:
Windows version and processor (x64 or ARM):
Node.js version:

npm test: <files passed>/<files>, <tests passed>/<tests>
Failed tests, each with its first error line:

npm run pack (x64): the line it printed, or the error

The list of step 4, lines 1 to 14: works / fails, and what was seen
The zip, unzipped elsewhere: lines 1, 2 and 14 again

File: Pinboard-<version>-windows-x64.zip
Size:
SHA-256:

What the test changed on this machine (the command's folder, the user's Path):
What Windows said when the app was started (any warning):

What I changed, if anything: the branch and the pull request
What I did not try, and why:
```

If you built on an ARM machine, say that the x64 app ran there through Windows' own emulation, and
not on a real x64 computer.
