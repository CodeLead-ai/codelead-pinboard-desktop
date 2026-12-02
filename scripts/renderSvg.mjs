// Electron's main process for `npm run icons` (scripts/icons.mjs starts it; it is not part of the app):
// draws SVG files into PNG files of given sizes with Chromium's own renderer, in a window that is never
// shown. The jobs come in a JSON file, the last argument: [{ "svg": <file>, "size": <pixels>, "out": <file> }].
// Each SVG is drawn at its size (its width and height set to the size first), so every PNG is drawn
// from the vector at that size, not scaled down from a larger picture.
import fs from "node:fs";
import { app, BrowserWindow } from "electron";

const jobs = JSON.parse(fs.readFileSync(process.argv[process.argv.length - 1], "utf8"));

app.disableHardwareAcceleration();
app.dock?.hide();

/** Runs in the window: the SVG's text drawn into a canvas of `size` × `size`, as a PNG data URL. */
async function draw(svgText, size) {
  const svg = new DOMParser().parseFromString(svgText, "image/svg+xml").documentElement;
  if (svg.nodeName !== "svg") throw new Error("not an SVG file");
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  const image = new Image(size, size);
  image.src = `data:image/svg+xml;base64,${btoa(unescape(encodeURIComponent(new XMLSerializer().serializeToString(svg))))}`;
  await image.decode();
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext("2d");
  context.clearRect(0, 0, size, size);
  context.drawImage(image, 0, 0, size, size);
  return canvas.toDataURL("image/png");
}

app
  .whenReady()
  .then(async () => {
    const window = new BrowserWindow({ show: false, width: 64, height: 64, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } });
    await window.loadURL("data:text/html,<!doctype html><meta charset=utf-8><title>icons</title>");
    for (const job of jobs) {
      const svgText = fs.readFileSync(job.svg, "utf8");
      const url = await window.webContents.executeJavaScript(`(${draw.toString()})(${JSON.stringify(svgText)}, ${Number(job.size)})`);
      fs.writeFileSync(job.out, Buffer.from(String(url).slice(String(url).indexOf(",") + 1), "base64"));
    }
    window.destroy();
    app.exit(0);
  })
  .catch((error) => {
    console.error(`Drawing the icons failed: ${error instanceof Error ? error.message : String(error)}`);
    app.exit(1);
  });
