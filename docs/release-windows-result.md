# The Windows download: what was made and what was seen

The result of following [docs/releasing-windows.md](docs/releasing-windows.md) from start to end on
2026-12-08, on a Windows 11 x64 machine. Nothing was published, pushed or uploaded.

## In short

The zip is made. The app works on Windows, with three things to know first:

- **`npm run pack` failed as it stands.** It was fixed with one line on a local branch, and the zip
  is built from that branch, not from `main`.
- **The tray icon is not the one the page describes.** It shows a round "CL" mark.
- **47 tests fail.** From their error lines, most expect macOS forms (`~/…` with forward slashes,
  `~/.zprofile`, a shell-script launcher, file modes, links). The same flows worked by hand in the
  packed app.

The clicks were not done by a person: a script drove the packed app and the tray. The one thing
stood in for was the system's folder chooser, which was made to answer with the test folder.

## The report

```text
Commit built: 6288f29 (local branch windows-pack-company-name) = origin/main 66b2456 + one line in scripts/pack.mjs.
  The checkout was at 653b936; I fast-forwarded local main to origin/main (66b2456), as a fresh clone would give.
Windows version and processor (x64 or ARM): Windows 11 Pro 10.0.26200, x64 (AMD Ryzen 7 5700G)
Node.js version: v22.17.1 (git 2.39.2.windows.1, npm 10.9.2)

npm test: 13/19 files, 155/202 tests (47 failed, run on 66b2456). Typecheck and build passed.
Failed tests, each with its first error line:
  test/app.e2e.test.ts (18 of 37)
    :481  TimeoutError: locator.waitFor … '#folder-shown' with text '~/projects/plain-folder'
    :645  AssertionError: expected '@echo off\r\nrem pinboard-desktop-lau…' to contain '# pinboard-desktop-launcher'
    :660  TimeoutError: locator.waitFor … '#folder-shown' with text '~/projects/first-try'
    :681  TimeoutError: locator.click … waiting for locator('#empty-new')
    :763  AssertionError: expected null to be +0
    :779  TimeoutError: locator.waitFor … '#folder-shown' with text '~/projects/quiet'
    :801  TimeoutError: locator.waitFor … '#existing-board' "This folder already has a board, website…"
    :816  TimeoutError: locator.click … '.pd-row[data-workspace='website'] .pd-row-more'
    :854  TimeoutError: locator.click … '#manage-back'
    :875  TimeoutError: locator.click … '#manage-back'
    :921  Error: ENOENT: no such file or directory, open '…\home\projects\my-app\docs\pinboard\board.json'
    :945  TimeoutError: locator.waitFor … '#folder-shown' with text '~/projects/quiet'
    :964  TimeoutError: locator.waitFor … '#existing-board' "This folder already has a board, old-shop…"
    :994  TimeoutError: locator.click … '.pd-row[data-workspace='my-app'] .pd-row-more'
    :1008 TimeoutError: locator.waitFor … '#command [data-command-where='installed']'
    :1042 AssertionError: expected [ 'the empty list' ] to deeply equal [ 'the empty list', …(8) ]
    :1099 TimeoutError: locator.waitFor … '#folder-shown' with text '~/projects/demo'
    :1129 TimeoutError: locator.waitFor … '#command [data-command-where='installed']'
  test/commandPlace.test.ts (16 of 29)
    :98   AssertionError: expected 'ok' to be 'not-writable'
    :105  Error: EPERM: operation not permitted, symlink
    :138  AssertionError: /usr/bin: expected false to be true
    :152  AssertionError: expected undefined to be 'C:\Users\pedro\AppData\Local\Temp\pin…'
    :175  AssertionError: expected [ …(2) ] to deeply equal [ …(2) ]
    :187  AssertionError: expected { shell: 'zsh', …(4) } to match object { shell: 'zsh', …(3) }
    :214  AssertionError: expected 438 to be 384
    :241  Error: EPERM: operation not permitted, symlink
    :278  AssertionError: expected '# bash\n\n# pinboard:start\n# Added b…' to contain 'export PATH="$HOME/.local/bin:$PATH"'
    :290  AssertionError: expected { shell: 'fish', …(4) } to match object { shell: 'fish', …(3) }
    :301  AssertionError: expected { Object (place, how, ...) } to match object { how: 'advice', …(2) }
    :316  AssertionError: expected [ …(2) ] to deeply equal [ …(2) ]
    :326  AssertionError: expected [ '~/bin\pinboard: removed.' ] to deeply equal [ '~/bin/pinboard: removed.' ]
    :338  AssertionError: expected { plan: { …(3) }, …(2) } to match object { installed: { …(4) }, lines: [] }
    :431  AssertionError: expected 'C:\Applications\Pinboard.app\Contents…' to be '/Applications/Pinboard.app/Contents/M…'
    :458  AssertionError: expected undefined to be 'C:\Users\pedro\AppData\Local\Temp\pin…'
  test/launcher.test.ts (6 of 10)
    :18   AssertionError: expected { dir: '\home\robin\.local\bin', …(1) } to deeply equal { dir: '/home/robin/.local/bin', …(1) }
    :52   AssertionError: expected { …(2) } to deeply equal { …(2) }
    :103  AssertionError: expected null to be +0
    :111  AssertionError: expected null to be +0
    :117  TypeError: Cannot read properties of undefined (reading 'trim')
    :125  AssertionError: expected null to be 1
  test/workspaceSetup.test.ts (4 of 10)
    :55   AssertionError: expected { kind: 'board', …(4) } to match object { kind: 'board', …(3) }
    :82   AssertionError: expected 'There is a board in ~/projects\web\do…' to match /There is a board in ~\/proje…/
    :88   Error: EPERM: operation not permitted, symlink 'AGENTS.md' -> '…\home\projects\web\CLAUDE.md'
    :120  AssertionError: expected [ { …(4) }, …(1) ] to deeply equal [ { …(4) }, …(1) ]  ("~/projects/web/…" expected, "~/projects\\web\\…" received)
  test/markedBlock.test.ts (2 of 13)
    :108  Error: EPERM: operation not permitted, symlink 'AGENTS.md' ->
    :119  AssertionError: expected 438 to be 384
  test/workspaces.test.ts (1 of 11)
    :137  AssertionError: expected '~/projects\web' to be '~/projects/web'

npm run pack (x64): the line it printed, or the error
  On 66b2456, the error:
    Error: Could not locate a package.json file in "C:\Projects\codelead-pinboard-desktop" or its parent
    directories for an Electron app with the following fields: author
  With the fix (6288f29): Packed out\Pinboard-win32-x64 (358.9 MB).

The list of step 4, lines 1 to 14: works / fails, and what was seen
  1  works. A window with "Start with a workspace".
  2  fails in part. Taskbar: the right icon (white brackets with a small board, on navy). Tray: a round
     "CL" mark, blue C and white L on black, not the brackets. It is the mark drawn in src/icon.ts.
     Windows put the icon among the hidden icons; its tooltip read "Pinboard: no board is open".
  3  works. Step 2 of 4, "Which agents take part?". The folder showed as ~\AppData\Local\Temp\…\try1\first-board.
  4  works, with one more entry: Claude Code, Codex, CodeLead and OpenClaw. A codelead command is installed on this machine.
  5  works. Every file listed; the board's folder ends in docs\pinboard. The command's note reads "Pinboard does
     not know your shell's settings file", which is odd wording on Windows.
  6  works. The first message for Claude Code with a Copy button; Copy put it on the clipboard and the button read "Copied".
  7  works. "~\AppData\Local\Pinboard\bin is not on your PATH. Run this line once in PowerShell, then open a new
     terminal:" followed by one [Environment]::SetEnvironmentVariable("Path", …, "User") line with its own Copy button.
  8  works. The board, titled "Pinboard · first-board", with Inbox, Backlog, Ideas, Pinned, Ready, In progress, For review, Done.
  9  works. Card "First card on Windows" and a comment, both kept, in docs\pinboard\items\0001-first-card-on-windows.md.
  10 works. docs\pinboard\board.json is there, and CLAUDE.md holds the block between <!-- pinboard:start --> and <!-- pinboard:end -->.
  11 works, after running the line of 7 once. pinboard where printed …\try1\first-board\docs\pinboard.
  12 works. "claude: 2 new on 1 card since the board began (no cursor yet)." and the card's two events; exit code 0.
  13 works. Closing the window hid it and the app stayed. The tray menu showed: first-board, No card is addressed
     to you, No decision waits on you, Show the board, New workspace…, Workspaces, Quit. Show the board brought
     the window back. Quit ended the app.
  14 works. The workspace was listed and its board opened with the card.

The zip, unzipped elsewhere: lines 1, 2 and 14 again
  1  works. With the app's settings folder empty, "Start with a workspace".
  2  as above: taskbar icon right, tray icon the "CL" mark.
  14 works. Quit and started again: first-board listed, its board opened. The same on a first start from a second new folder.
  Seen once, not seen again: the first start from the unzipped folder, under my driving script, listed the
  workspace but left the board's area empty. Started plainly from the same folder, the board opened each time.

File: Pinboard-0.1.0-windows-x64.zip
  C:\Projects\codelead-pinboard-desktop\out\release\Pinboard-0.1.0-windows-x64.zip
Size: 159,087,023 bytes (151.7 MB)
SHA-256: DF2CEE845465898EA9108BE5826069B3FAB78D593B171203F5206E4D05C6BEF0

What the test changed on this machine (the command's folder, the user's Path):
  - C:\Users\pedro\AppData\Local\Pinboard\bin\pinboard.cmd, written by the app. It now names the app in
    C:\Projects\codelead-pinboard-desktop\out\Pinboard-win32-x64; each copy started from another folder rewrote it.
  - The user's Path: I ran the app's line once. It added C:\Users\pedro\AppData\Local\Pinboard\bin. The Path
    already ended in ";", so there is now an empty entry (";;") before it. The Path as it was is saved in
    C:\Users\pedro\AppData\Local\Temp\claude\s\943692566663\scratchpad\user-path-before.txt
  - C:\Users\pedro\AppData\Roaming\Pinboard, the app's settings, listing the one test workspace.
  - My mistake: a cleanup line of mine deleted that Roaming\Pinboard folder once. It held only what this test
    had made. I added the test folder back with "Add an existing folder"; the board's files were never touched.
  - The test workspace: C:\Users\pedro\AppData\Local\Temp\claude\s\943692566663\scratchpad\try1\first-board
  - The tray clicks moved the mouse pointer for a moment each time.
  - Installed nothing. The app is not running.
What Windows said when the app was started (any warning):
  Nothing. No "Windows protected your PC", no firewall question. The .exe is not signed (Get-AuthenticodeSignature:
  NotSigned). The zip was made here and never downloaded, so this says nothing about another computer: there,
  expect "Windows protected your PC", then More info, then Run anyway. The release's notes should say so.

What I changed, if anything: the branch and the pull request
  Local branch windows-pack-company-name, one commit, 6288f29, not pushed. No pull request: gh is not signed in
  on this machine, and you asked for nothing to be published.
  scripts/pack.mjs: win32metadata gets CompanyName, set to the product's name ("Pinboard"). I chose that name;
  another may be wanted, or an author in package.json. The packager reads win32metadata only when packing for
  Windows; the macOS pack was not run, since this is a Windows machine.
  The repository is back on main, at 66b2456, clean.
What I did not try, and why:
  - A real download on another computer, so no SmartScreen warning was seen.
  - The system's folder chooser itself: the script answered in its place.
  - A left click on the tray icon, and the tray menu's New workspace… and Workspaces items.
  - Fixing the 47 tests or the tray icon: larger than a small Windows fix, and the icon is your choice of mark.
  - The ARM zip: not asked for.
  - gh release upload: not asked for, and gh is not signed in.
```

## Notes

### The pack fix

- On Windows the packager fills the `.exe`'s CompanyName from `author` in `package.json`. There is
  none, so it stops unless `win32metadata.CompanyName` is given.
- The fix is one line in `scripts/pack.mjs`, on the local branch `windows-pack-company-name`
  (commit `6288f29`). `main` still fails to pack on Windows until that line, or an `author`, is in.
- The packed `.exe` reads: ProductName Pinboard, FileDescription Pinboard, CompanyName Pinboard,
  ProductVersion 0.1.0.

### The failed tests

Read from the error lines only; no test was debugged one by one.

- **Paths shown with `/`.** Many tests expect `~/projects/web`; on Windows the app shows
  `~\projects\web` (or a mix, `~/projects\web`, in `shownPath` and the setup's words). The
  end-to-end tests then wait for text that never comes, and the tests after them in the same file
  fail in a chain (a button that is not there, a board that was never made).
- **The launcher's form.** Tests expect the shell script (`# pinboard-desktop-launcher`, `~/.local/bin`,
  a line in `~/.zprofile`); Windows gets the `.cmd` file and no settings file.
- **Running the launcher.** Where a test runs the installed command and reads its exit code, it
  gets `null`: the command did not start. By hand, from PowerShell, the same `.cmd` ran and exited 0.
- **File modes.** `expected 438 to be 384` is `0o666` against `0o600`: Windows does not keep those modes.
- **Links.** `EPERM: operation not permitted, symlink`: making a link needs a right this account
  does not have (Developer Mode or an elevated shell).
- **The mixed path `~/projects\web`** in `workspaces.test.ts:137` may be worth a look in the app
  itself, not only in the tests: the test passes `"darwin"`-style expectations, but a `~/` followed
  by backslashes is a form nobody wants on either system.

### Things seen in the app that the list does not ask about

- **The tray icon** is drawn in code (`src/icon.ts`, style `color`), which says "the whole mark, for
  the Windows tray": the round "CL". The taskbar and the window use `assets/icon.ico` and
  `build/icon.png`, the brackets. So the two differ by design of the code as it stands, not by accident
  of packing.
- **Windows hides a new tray icon** under "Show hidden icons". A newcomer who closes the window may
  not find the app again: the window is hidden, not closed, and the icon is out of sight. The
  release's notes could say where to look.
- **The tray menu is drawn by the app's runtime**, not by Windows: it is a small window of the app's
  own process. It worked; it only matters to whoever automates it.
- **The launcher follows the copy last started.** Each start from another folder rewrote
  `pinboard.cmd` to name that copy (`command.json` recorded `"why": "another-copy"`). If that folder
  is later deleted, `pinboard` stops until the app is started again from where it now is.
- **The line that adds the folder to the `Path`** appends `";<folder>"` to whatever is there. If the
  user's Path already ends in `;`, an empty entry is left (`;;`), which is harmless. It also reads the
  Path with its `%NAME%` parts already filled in and writes that back, so a Path that held such
  parts would lose them. This machine's Path held none.
- **Step 3's words on Windows**: "Pinboard does not know your shell's settings file" reads as a
  shortcoming; on Windows there is no such file to know.
- **CodeLead in the agents list**: shown because a `codelead` command is on this machine's Path.
- **Reading the files in Windows PowerShell 5.1** shows `…` and `·` as `â€¦` and `Â·`. The files are
  right (UTF-8); it is PowerShell's default reading.

### How the hand test was done

- The packed `Pinboard.exe` was started with Playwright (the repository's own copy), with no test
  setting, so the app used its real folders. Clicks and typing in the window went through it.
- The system's folder chooser was replaced in the running app by a function that answers with the
  test folder. The app asked for it with the title "Choose the project's folder".
- The taskbar and the tray were read through Windows' UI Automation; the tray icon and its menu were
  clicked with the real mouse pointer. Pictures of the screen were taken for the icons.
- `pinboard where` and `pinboard check --as claude` were run in a new `powershell.exe` started in the
  test folder, with the Path a newly opened window gets (the machine's, then the user's).
- For the zip, the app was started plainly (`Start-Process`), and its window was read from a picture.

### To undo what the test left

1. Delete `C:\Users\pedro\AppData\Local\Pinboard` and `C:\Users\pedro\AppData\Roaming\Pinboard`.
2. Take `C:\Users\pedro\AppData\Local\Pinboard\bin` out of the user's `Path` (and the empty entry
   before it). The Path as it was is in `user-path-before.txt`, named above.
3. The test workspace, the two unzipped copies, the pictures and the test log are under
   `C:\Users\pedro\AppData\Local\Temp\claude\s\943692566663\scratchpad`. A reboot can clear that
   folder; copy out what is to be kept.
4. `out\` holds the packed app and the zip; git ignores it.

### Open for the owner

- Take the pack fix (push the branch and open the pull request, or add an `author`), and say which
  company name the `.exe` should carry.
- Decide the tray icon: the "CL" mark or the brackets.
- Decide what to do with the 47 tests: make them hold on Windows, or mark which are for macOS only.
- Try the zip after a real download on another Windows computer, for the SmartScreen warning.
