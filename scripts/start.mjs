// `npm start [-- <board folder>]`: builds the app, then starts it with this repository's Electron.
// ELECTRON_RUN_AS_NODE is taken out of its environment: a terminal inside an editor built on Electron
// can carry it, and Electron would then run as plain Node instead of opening a window.
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const electron = createRequire(import.meta.url)("electron");

// A relative folder is read from where the command was typed: npm runs a script in its package's
// folder and says where it was typed in INIT_CWD.
const from = process.env.INIT_CWD ?? process.cwd();
const args = process.argv.slice(2).map((word) => (word.startsWith("-") ? word : path.resolve(from, word)));

const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
const child = spawn(electron, [root, ...args], { stdio: "inherit", env, windowsHide: false });
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => child.kill(signal));
child.on("exit", (code, signal) => process.exit(code ?? (signal ? 1 : 0)));
