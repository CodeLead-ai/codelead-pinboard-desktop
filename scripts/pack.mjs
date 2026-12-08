// `npm run pack`: the app for this computer's system and processor, as an application folder in out/
// (macOS: out/Pinboard-darwin-<arch>/Pinboard.app; Windows: out/Pinboard-win32-<arch>/Pinboard.exe).
// No signing, no installer, nothing published. The app holds build/main.js, build/icon.png and the
// package's built page, nothing else; Electron itself is the one npm installed for this repository
// (its download cache). The application's icon is assets/icon.icns (macOS) or assets/icon.ico
// (Windows), made by `npm run icons` from assets/icon.svg.
//
// Beside the app's archive, as resources: the package's page (Resources/page) and the `pinboard`
// command (Resources/pinboard-cli: build/cli.js, with a package.json that makes it a module), which the
// launcher runs with the app's own executable as Node (ELECTRON_RUN_AS_NODE=1).
import { packager } from "@electron/packager";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const manifest = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
const electronVersion = createRequire(import.meta.url)("electron/package.json").version;

if (!["main.js", "cli.js", "preload.cjs", "board-preload.cjs", path.join("shell", "index.html"), path.join("page", "index.html")].every((file) => fs.existsSync(path.join(root, "build", file)))) {
  console.error("The app is not built: run `npm run build` here first (npm run pack does it).");
  process.exit(1);
}

// The packager adds the extension this system's icon takes (.icns on macOS, .ico on Windows). On macOS
// it also looks for an Icon Composer file (.icon) and warns that there is none: expected, the .icns is the icon.
const iconFile = { darwin: "icon.icns", win32: "icon.ico" }[process.platform];
const withIcon = iconFile !== undefined && fs.existsSync(path.join(root, "assets", iconFile));
if (iconFile !== undefined && !withIcon) console.warn(`assets/${iconFile} is missing: the app gets Electron's own icon (run \`npm run icons\`).`);

// What goes into the app's archive: its package.json, the bundled main process, the app's own page and its preload, the board page's attachment bridge, and the window's icon. The board's page and the command go beside it, as resources.
const KEEP = new Set(["", "/package.json", "/build", "/build/main.js", "/build/preload.cjs", "/build/board-preload.cjs", "/build/icon.png", "/build/shell", ...fs.readdirSync(path.join(root, "build", "shell")).map((name) => `/build/shell/${name}`)]);

// The command, as a module of its own: Resources has no package.json to say so.
const cliFolder = path.join(root, "build", "pinboard-cli");
fs.rmSync(cliFolder, { recursive: true, force: true });
fs.mkdirSync(cliFolder, { recursive: true });
fs.copyFileSync(path.join(root, "build", "cli.js"), path.join(cliFolder, "cli.js"));
fs.writeFileSync(path.join(cliFolder, "package.json"), `${JSON.stringify({ name: "pinboard-cli", private: true, type: "module" }, null, 2)}\n`);

// The release script (scripts/release-mac.mjs) asks for more through the environment; `npm run pack` sets none of it:
// PINBOARD_PACK_ARCH (macOS: "universal" makes one app for Apple silicon and Intel), PINBOARD_PACK_OUT (another folder than out/),
// PINBOARD_PACK_SIGN (the name of a "Developer ID Application" identity in the keychain: the app is signed with the hardened runtime)
// and PINBOARD_PACK_NOTARY_PROFILE (a keychain profile of `xcrun notarytool store-credentials`: the signed app is sent to Apple's
// check and its ticket is attached). No identity and no profile is ever written in this repository.
const arch = process.env.PINBOARD_PACK_ARCH || process.arch;
const signIdentity = process.env.PINBOARD_PACK_SIGN;
const notaryProfile = process.env.PINBOARD_PACK_NOTARY_PROFILE;

const made = await packager({
  dir: root,
  out: process.env.PINBOARD_PACK_OUT || path.join(root, "out"),
  platform: process.platform,
  arch,
  // The entitlements are the app's own short list (assets/entitlements.mac.plist), not the signing tool's default one, which
  // also asks for the camera, the microphone, the location and more: the app uses none of them.
  ...(process.platform === "darwin" && signIdentity ? { osxSign: { identity: signIdentity, optionsForFile: () => ({ hardenedRuntime: true, entitlements: path.join(root, "assets", "entitlements.mac.plist") }) } } : {}),
  ...(process.platform === "darwin" && signIdentity && notaryProfile ? { osxNotarize: { keychainProfile: notaryProfile } } : {}),
  electronVersion,
  name: manifest.productName,
  appVersion: manifest.version,
  appBundleId: "ai.codelead.pinboard",
  appCategoryType: "public.app-category.developer-tools",
  // On Windows the packager fills the .exe's CompanyName from an `author` in package.json and stops when there is none:
  // it is given here (found by the first pack on a Windows machine, 2026-12-08).
  win32metadata: { ProductName: manifest.productName, FileDescription: manifest.productName, CompanyName: manifest.productName },
  ...(withIcon ? { icon: path.join(root, "assets", "icon") } : {}),
  asar: true,
  prune: false,
  overwrite: true,
  ignore: (file) => !KEEP.has(file.replace(/\\/g, "/")),
  extraResource: [path.join(root, "build", "page"), cliFolder]
});

function sizeOf(target) {
  const stat = fs.lstatSync(target);
  if (stat.isSymbolicLink() || !stat.isDirectory()) return stat.size;
  return fs.readdirSync(target).reduce((total, name) => total + sizeOf(path.join(target, name)), 0);
}

for (const folder of made) console.log(`Packed ${path.relative(root, folder)} (${(sizeOf(folder) / 1024 / 1024).toFixed(1)} MB).`);
