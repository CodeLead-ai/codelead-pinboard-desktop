// The app's build: src/main.ts bundled by esbuild with the parts of the Pinboard package it uses (the
// core and the board server, @codelead/pinboard/core and /server) into build/main.js; the package's
// built page (its dist/page) copied as it is into build/page; the app's icon (assets/icon.png) into
// build/icon.png. The app then needs no node_modules at run time, and the packed app (npm run pack)
// holds exactly these.
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const out = path.join(root, "build");
const require = createRequire(import.meta.url);

/** The folder of an installed package, found the way Node finds it (wherever npm put it), or undefined. */
function packageFolder(name) {
  try {
    return path.dirname(require.resolve(`${name}/package.json`));
  } catch {
    return undefined;
  }
}

if (packageFolder("esbuild") === undefined || packageFolder("electron") === undefined) {
  console.error("The app's tools are not installed: run `npm install` in this repository first.");
  process.exit(1);
}
const pinboard = packageFolder("@codelead/pinboard");
if (pinboard === undefined) {
  console.error("The Pinboard package (@codelead/pinboard) is not installed: run `npm install` in this repository first.");
  process.exit(1);
}
const { build } = await import("esbuild");

const needed = [path.join("dist", "server", "index.js"), path.join("dist", "core", "index.js"), path.join("dist", "page", "index.html")];
const missing = needed.filter((file) => !fs.existsSync(path.join(pinboard, file)));
if (missing.length > 0) {
  console.error(
    `The Pinboard package is installed without its build: ${missing.join(", ")} missing in ${pinboard}.\n` +
      "npm builds it when it installs it (the package's prepare script). Run `npm install` again; if it stays missing, delete node_modules and run `npm install`."
  );
  process.exit(1);
}

fs.rmSync(out, { recursive: true, force: true });
await build({
  entryPoints: [path.join(root, "src", "main.ts")],
  outfile: path.join(out, "main.js"),
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  // electron is the runtime's own module. vite is named only by the server's page builder, which the app never calls (it serves a page already built).
  external: ["electron", "vite"],
  legalComments: "none",
  logLevel: "warning"
});
fs.cpSync(path.join(pinboard, "dist", "page"), path.join(out, "page"), { recursive: true });
const icon = path.join(root, "assets", "icon.png");
const withIcon = fs.existsSync(icon);
if (withIcon) fs.copyFileSync(icon, path.join(out, "icon.png"));
else console.warn("assets/icon.png is missing: the window and the Dock keep Electron's own icon (run `npm run icons`).");
console.log(`Built build/main.js, build/page (the Pinboard package's page, as built)${withIcon ? " and build/icon.png" : ""}.`);
