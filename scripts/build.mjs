// The app's build, by esbuild:
// - build/main.js: the main process (src/main.ts) with the parts of the Pinboard package it uses (the
//   core and the board server, @codelead/pinboard/core and /server);
// - build/cli.js: the `pinboard` command the app installs (src/launcherCli.ts: the package's command
//   tree, @codelead/pinboard/cli, with the app's lookup of a workspace's board), run by the app's own
//   runtime as Node;
// - build/preload.cjs: the one bridge of the app's own page (src/preload.ts; CommonJS, as a sandboxed
//   preload must be);
// - build/board-preload.cjs: the board page's attachment bridge, window.pinboardHost (src/boardPreload.ts;
//   CommonJS too);
// - build/shell/: the app's own page (src/shell: index.html, shell.css, and shell.js from main.ts),
//   which reads the board page's own stylesheet, named in its index.html here;
// - build/page: the package's built page (its dist/page), copied as it is;
// - build/icon.png: the app's icon (assets/icon.png).
// The app then needs no node_modules at run time, and the packed app (npm run pack) holds exactly these.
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

const needed = [path.join("dist", "server", "index.js"), path.join("dist", "core", "index.js"), path.join("dist", "cli", "index.js"), path.join("dist", "page", "index.html")];
const missing = needed.filter((file) => !fs.existsSync(path.join(pinboard, file)));
if (missing.length > 0) {
  console.error(
    `The Pinboard package is installed without its build: ${missing.join(", ")} missing in ${pinboard}.\n` +
      "npm builds it when it installs it (the package's prepare script). Run `npm install` again; if it stays missing, delete node_modules and run `npm install`."
  );
  process.exit(1);
}

fs.rmSync(out, { recursive: true, force: true });
const common = { bundle: true, legalComments: "none", logLevel: "warning" };
const nodeCode = { ...common, platform: "node", format: "esm", target: "node22" };
await build({
  ...nodeCode,
  entryPoints: [path.join(root, "src", "main.ts")],
  outfile: path.join(out, "main.js"),
  // electron is the runtime's own module. vite is named only by the server's page builder, which the app never calls (it serves a page already built).
  external: ["electron", "vite"]
});
const version = JSON.parse(fs.readFileSync(path.join(pinboard, "package.json"), "utf8")).version;
await build({
  ...nodeCode,
  entryPoints: [path.join(root, "src", "launcherCli.ts")],
  outfile: path.join(out, "cli.js"),
  external: ["vite"],
  define: { PINBOARD_PACKAGE_VERSION: JSON.stringify(String(version)) },
  // The command line's parser (commander) is CommonJS and requires Node's own modules: a module bundle gives it `require`.
  banner: { js: 'import { createRequire as __pinboardRequire } from "node:module"; const require = __pinboardRequire(import.meta.url);' }
});
await build({ ...common, platform: "node", format: "cjs", target: "node22", entryPoints: [path.join(root, "src", "preload.ts")], outfile: path.join(out, "preload.cjs"), external: ["electron"] });
await build({ ...common, platform: "node", format: "cjs", target: "node22", entryPoints: [path.join(root, "src", "boardPreload.ts")], outfile: path.join(out, "board-preload.cjs"), external: ["electron"] });
await build({ ...common, platform: "browser", format: "esm", target: "chrome130", entryPoints: [path.join(root, "src", "shell", "main.ts")], outfile: path.join(out, "shell", "shell.js") });
fs.cpSync(path.join(pinboard, "dist", "page"), path.join(out, "page"), { recursive: true });
const pageCss = fs.readdirSync(path.join(out, "page", "assets")).filter((name) => name.endsWith(".css"));
if (pageCss.length !== 1) {
  console.error(`The Pinboard package's page has ${pageCss.length} stylesheets in dist/page/assets; the app's own page reads exactly one.`);
  process.exit(1);
}
fs.writeFileSync(path.join(out, "shell", "index.html"), fs.readFileSync(path.join(root, "src", "shell", "index.html"), "utf8").replace("PAGE_CSS", pageCss[0]));
fs.copyFileSync(path.join(root, "src", "shell", "shell.css"), path.join(out, "shell", "shell.css"));
const icon = path.join(root, "assets", "icon.png");
const withIcon = fs.existsSync(icon);
if (withIcon) fs.copyFileSync(icon, path.join(out, "icon.png"));
else console.warn("assets/icon.png is missing: the window and the Dock keep Electron's own icon (run `npm run icons`).");
console.log(`Built build/main.js, build/cli.js, build/preload.cjs, build/board-preload.cjs, build/shell, build/page (the Pinboard package's page, as built)${withIcon ? " and build/icon.png" : ""}.`);
