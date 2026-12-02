// `npm run pack`: the app for this computer's system and processor, as an application folder in out/
// (macOS: out/Pinboard-darwin-<arch>/Pinboard.app; Windows: out/Pinboard-win32-<arch>/Pinboard.exe).
// No signing, no installer, nothing published. The app holds build/main.js, build/icon.png and the
// package's built page, nothing else; Electron itself is the one npm installed for this repository
// (its download cache). The application's icon is assets/icon.icns (macOS) or assets/icon.ico
// (Windows), made by `npm run icons` from assets/icon.svg.
import { packager } from "@electron/packager";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const manifest = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
const electronVersion = createRequire(import.meta.url)("electron/package.json").version;

if (!fs.existsSync(path.join(root, "build", "main.js")) || !fs.existsSync(path.join(root, "build", "page", "index.html"))) {
  console.error("The app is not built: run `npm run build` here first (npm run pack does it).");
  process.exit(1);
}

// The packager adds the extension this system's icon takes (.icns on macOS, .ico on Windows). On macOS
// it also looks for an Icon Composer file (.icon) and warns that there is none: expected, the .icns is the icon.
const iconFile = { darwin: "icon.icns", win32: "icon.ico" }[process.platform];
const withIcon = iconFile !== undefined && fs.existsSync(path.join(root, "assets", iconFile));
if (iconFile !== undefined && !withIcon) console.warn(`assets/${iconFile} is missing: the app gets Electron's own icon (run \`npm run icons\`).`);

// What goes into the app's archive: its package.json, the bundled main process and the window's icon. The page goes beside it, as a resource.
const KEEP = new Set(["", "/package.json", "/build", "/build/main.js", "/build/icon.png"]);

const made = await packager({
  dir: root,
  out: path.join(root, "out"),
  platform: process.platform,
  arch: process.arch,
  electronVersion,
  name: manifest.productName,
  appVersion: manifest.version,
  appBundleId: "ai.codelead.pinboard",
  appCategoryType: "public.app-category.developer-tools",
  win32metadata: { ProductName: manifest.productName, FileDescription: manifest.productName },
  ...(withIcon ? { icon: path.join(root, "assets", "icon") } : {}),
  asar: true,
  prune: false,
  overwrite: true,
  ignore: (file) => !KEEP.has(file.replace(/\\/g, "/")),
  extraResource: [path.join(root, "build", "page")]
});

function sizeOf(target) {
  const stat = fs.lstatSync(target);
  if (stat.isSymbolicLink() || !stat.isDirectory()) return stat.size;
  return fs.readdirSync(target).reduce((total, name) => total + sizeOf(path.join(target, name)), 0);
}

for (const folder of made) console.log(`Packed ${path.relative(root, folder)} (${(sizeOf(folder) / 1024 / 1024).toFixed(1)} MB).`);
