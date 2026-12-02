import fs from "node:fs";
import path from "node:path";

/**
 * The app's own small files (the recent boards, the window's place, the port), in its user-data
 * folder and nowhere else. A file that is missing or does not read as JSON reads as nothing: the app
 * starts as on the first day rather than refusing to start.
 */
export function readJsonFile(file: string): unknown {
  try {
    const text = fs.readFileSync(file, "utf8");
    return JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text) as unknown;
  } catch {
    return undefined;
  }
}

/** Writes the whole file at once (a temporary file beside it, then a rename), so that a crash leaves the old one. */
export function writeJsonFile(file: string, value: unknown): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temporary = path.join(path.dirname(file), `.${path.basename(file)}.${process.pid}.tmp`);
  fs.writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`, "utf8");
  fs.renameSync(temporary, file);
}
