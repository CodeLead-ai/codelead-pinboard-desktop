// `npm run icons`: everything made from the app's icon, from ONE source, assets/icon.svg:
//
// - assets/icon.png   512 × 512: the window's icon on Windows and Linux, and the Dock's on macOS when
//                     the app runs from its sources (the build copies it to build/icon.png);
// - assets/icon.icns  macOS: the packed app's icon (16 to 1024 pixels), made with macOS's iconutil;
//                     on another system it is left as it is;
// - assets/icon.ico   Windows: the packed app's icon (16 to 256 pixels, PNG images in an ICO file
//                     written here);
//
// and the previews of the candidate icons: each assets/icon-candidates/<name>.svg drawn at 1024, 256,
// 64 and 32 pixels into assets/icon-candidates/preview/<name>-<size>.png.
//
// The drawing is Chromium's, in Electron's own renderer (scripts/renderSvg.mjs): no image library.
// To use another candidate: copy its SVG over assets/icon.svg and run `npm run icons`.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const assets = path.join(root, "assets");
const source = path.join(assets, "icon.svg");
const candidatesDir = path.join(assets, "icon-candidates");
const previewDir = path.join(candidatesDir, "preview");

const APP_SIZES = [16, 24, 32, 48, 64, 128, 256, 512, 1024];
const ICO_SIZES = [16, 24, 32, 48, 64, 128, 256];
const PREVIEW_SIZES = [1024, 256, 64, 32];
/** The files of a macOS .iconset, by the size of their picture. */
const ICONSET = [
  ["icon_16x16.png", 16],
  ["icon_16x16@2x.png", 32],
  ["icon_32x32.png", 32],
  ["icon_32x32@2x.png", 64],
  ["icon_128x128.png", 128],
  ["icon_128x128@2x.png", 256],
  ["icon_256x256.png", 256],
  ["icon_256x256@2x.png", 512],
  ["icon_512x512.png", 512],
  ["icon_512x512@2x.png", 1024]
];

if (!fs.existsSync(source)) {
  console.error("assets/icon.svg is missing: copy one of assets/icon-candidates/*.svg there, then run `npm run icons` again.");
  process.exit(1);
}

/** PNG images as one ICO file: the header, one entry per image (256 is written as 0), then the images. */
function icoOf(images) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);
  let offset = header.length + 16 * images.length;
  const entries = images.map(({ size, data }) => {
    const entry = Buffer.alloc(16);
    entry.writeUInt8(size >= 256 ? 0 : size, 0);
    entry.writeUInt8(size >= 256 ? 0 : size, 1);
    entry.writeUInt8(0, 2); // no palette
    entry.writeUInt8(0, 3);
    entry.writeUInt16LE(1, 4); // colour planes
    entry.writeUInt16LE(32, 6); // bits per pixel
    entry.writeUInt32LE(data.length, 8);
    entry.writeUInt32LE(offset, 12);
    offset += data.length;
    return entry;
  });
  return Buffer.concat([header, ...entries, ...images.map((image) => image.data)]);
}

const work = fs.mkdtempSync(path.join(os.tmpdir(), "pinboard-icons-"));
try {
  const drawnAt = (size) => path.join(work, `icon-${size}.png`);
  const jobs = APP_SIZES.map((size) => ({ svg: source, size, out: drawnAt(size) }));
  const candidates = fs.existsSync(candidatesDir) ? fs.readdirSync(candidatesDir).filter((name) => name.endsWith(".svg")).sort() : [];
  if (candidates.length > 0) fs.mkdirSync(previewDir, { recursive: true });
  for (const name of candidates) {
    for (const size of PREVIEW_SIZES) jobs.push({ svg: path.join(candidatesDir, name), size, out: path.join(previewDir, `${path.basename(name, ".svg")}-${size}.png`) });
  }
  const jobsFile = path.join(work, "jobs.json");
  fs.writeFileSync(jobsFile, JSON.stringify(jobs));

  // Electron's renderer draws them. ELECTRON_RUN_AS_NODE would make Electron plain Node (a terminal inside an editor built on Electron can carry it).
  const electron = createRequire(import.meta.url)("electron");
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const drawn = spawnSync(electron, [path.join(root, "scripts", "renderSvg.mjs"), jobsFile], { stdio: "inherit", env });
  if (drawn.status !== 0) {
    console.error(`Electron did not draw the icons (exit ${drawn.status ?? drawn.signal}).`);
    process.exit(1);
  }

  fs.copyFileSync(drawnAt(512), path.join(assets, "icon.png"));
  fs.writeFileSync(path.join(assets, "icon.ico"), icoOf(ICO_SIZES.map((size) => ({ size, data: fs.readFileSync(drawnAt(size)) }))));
  const made = ["assets/icon.png", "assets/icon.ico"];
  if (process.platform === "darwin") {
    const iconset = path.join(work, "icon.iconset");
    fs.mkdirSync(iconset);
    for (const [name, size] of ICONSET) fs.copyFileSync(drawnAt(size), path.join(iconset, name));
    const converted = spawnSync("iconutil", ["--convert", "icns", "--output", path.join(assets, "icon.icns"), iconset], { stdio: "inherit" });
    if (converted.status !== 0) {
      console.error(`iconutil did not make assets/icon.icns (exit ${converted.status ?? converted.signal}).`);
      process.exit(1);
    }
    made.push("assets/icon.icns");
  } else {
    console.log("assets/icon.icns is made with macOS's iconutil: on this system it is left as it is.");
  }
  console.log(`Made ${made.join(", ")} from assets/icon.svg${candidates.length > 0 ? `, and the previews of ${candidates.join(", ")} in assets/icon-candidates/preview` : ""}.`);
} finally {
  fs.rmSync(work, { recursive: true, force: true });
}
