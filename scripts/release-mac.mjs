// `npm run release:mac`: the macOS download, in out/release/.
//
//   1. one app for Apple silicon and Intel (a universal app), packed as `npm run pack` packs it;
//   2. signed with the "Developer ID Application" certificate of this Mac's keychain, with the hardened runtime;
//   3. checked by Apple (notarized) and its ticket attached (stapled), so it opens with no warning and with no network;
//   4. a .dmg (drag the app to Applications), signed, checked and stapled too, and a .zip of the app;
//   5. checked the way macOS checks a download (codesign, spctl), and the checksums written beside them.
//
// What it needs on this Mac, and never stores:
//   - a "Developer ID Application" identity in the keychain (the Apple Developer account's Account Holder makes it);
//   - a notary profile in the keychain, made once with `xcrun notarytool store-credentials "<name>" …`; its name is
//     given as `--notary-profile <name>` (or PINBOARD_NOTARY_PROFILE). Without one the script stops after signing and
//     says that the download would still be refused by macOS: use `--sign-only` to see a signed build before the check.
//
// Nothing is published: the files are left in out/release/ for a person to attach to a release.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const manifest = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
const args = process.argv.slice(2);
const flag = (name) => {
  const at = args.indexOf(name);
  return at >= 0 ? args[at + 1] : undefined;
};
const signOnly = args.includes("--sign-only");
const profile = flag("--notary-profile") ?? process.env.PINBOARD_NOTARY_PROFILE;

const fail = (words) => {
  console.error(`Stopped: ${words}`);
  process.exit(1);
};
const run = (command, commandArgs, options = {}) => {
  const result = spawnSync(command, commandArgs, { encoding: "utf8", ...options });
  if (result.status !== 0 && !options.allowFailure) fail(`${command} ${commandArgs[0] ?? ""} failed.\n${(result.stderr || result.stdout || "").trim()}`);
  return result;
};

if (process.platform !== "darwin") fail("the macOS download is made on a Mac.");
if (!signOnly && !profile) fail("no notary profile was named. Give --notary-profile <name> (made with `xcrun notarytool store-credentials`), or --sign-only to stop after signing.");

// The identity, by its kind: its name is read from the keychain here and is never printed.
const identities = run("security", ["find-identity", "-v", "-p", "codesigning"]).stdout.split("\n").map((line) => /"(Developer ID Application: [^"]+)"/.exec(line)?.[1]).filter(Boolean);
if (identities.length === 0) fail('this Mac\'s keychain has no "Developer ID Application" identity. The Apple Developer account\'s Account Holder makes one (developer.apple.com → Certificates → + → Developer ID Application).');
if (identities.length > 1) fail(`this Mac's keychain has ${identities.length} "Developer ID Application" identities: keep the one to sign with.`);
const identity = identities[0];

const out = path.join(root, "out", "release");
const work = path.join(out, "work");
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(work, { recursive: true });

console.log(`Packing ${manifest.productName} ${manifest.version} for Apple silicon and Intel, signed${signOnly ? "" : ", then Apple's check (a few minutes)"}…`);
const packed = spawnSync(process.execPath, [path.join(root, "scripts", "pack.mjs")], {
  stdio: "inherit",
  env: { ...process.env, PINBOARD_PACK_ARCH: "universal", PINBOARD_PACK_OUT: work, PINBOARD_PACK_SIGN: identity, ...(signOnly ? {} : { PINBOARD_PACK_NOTARY_PROFILE: profile }) }
});
if (packed.status !== 0) fail("the app could not be packed, signed or checked: the lines above say why.");

const app = path.join(work, `${manifest.productName}-darwin-universal`, `${manifest.productName}.app`);
if (!fs.existsSync(app)) fail(`the packed app is not where it was expected: ${path.relative(root, app)}.`);

// What macOS will check.
run("codesign", ["--verify", "--deep", "--strict", app]);
const archs = run("lipo", ["-archs", path.join(app, "Contents", "MacOS", manifest.productName)]).stdout.trim();
if (!(archs.includes("arm64") && archs.includes("x86_64"))) fail(`the app is not for both processors: ${archs}.`);
// The `pinboard` command runs with the app's own executable as Node: it must still start under the hardened runtime.
const cli = run(path.join(app, "Contents", "MacOS", manifest.productName), [path.join(app, "Contents", "Resources", "pinboard-cli", "cli.js"), "--help"], { env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" }, allowFailure: true });
if (cli.status !== 0 || !/pinboard/i.test(cli.stdout)) fail(`the signed app does not run its own command: ${(cli.stderr || cli.stdout).trim().split("\n")[0] ?? "no output"}.`);

const base = `${manifest.productName}-${manifest.version}-mac-universal`;
const zip = path.join(out, `${base}.zip`);
const dmg = path.join(out, `${base}.dmg`);

if (!signOnly) run("xcrun", ["stapler", "validate", app]);

// The .zip of the app (ditto keeps the signature's extended attributes and symlinks).
run("ditto", ["-c", "-k", "--keepParent", app, zip]);

// The .dmg: the app and a link to Applications.
const stage = path.join(work, "dmg");
fs.mkdirSync(stage, { recursive: true });
run("ditto", [app, path.join(stage, `${manifest.productName}.app`)]);
fs.symlinkSync("/Applications", path.join(stage, "Applications"));
run("hdiutil", ["create", "-volname", manifest.productName, "-srcfolder", stage, "-ov", "-format", "UDZO", dmg]);
run("codesign", ["--sign", identity, "--timestamp", dmg]);
if (!signOnly) {
  console.log("Sending the .dmg to Apple's check…");
  run("xcrun", ["notarytool", "submit", dmg, "--keychain-profile", profile, "--wait"], { stdio: "inherit" });
  run("xcrun", ["stapler", "staple", dmg]);
}

// macOS's own verdict on a download.
const verdict = (target, kind) => {
  const result = run("spctl", ["--assess", "--type", kind, ...(kind === "open" ? ["--context", "context:primary-signature"] : []), "-vv", target], { allowFailure: true });
  return `${result.status === 0 ? "accepted" : "REFUSED"} (${(result.stderr || result.stdout).trim().split("\n").filter((line) => /source=|rejected|accepted/.test(line)).map((line) => line.replace(/^.*?: /, "")).join("; ") || "no words"})`;
};
const appVerdict = verdict(app, "execute");
const dmgVerdict = verdict(dmg, "open");

fs.rmSync(work, { recursive: true, force: true });
const sums = [zip, dmg].map((file) => `${createHash("sha256").update(fs.readFileSync(file)).digest("hex")}  ${path.basename(file)}`);
fs.writeFileSync(path.join(out, "SHA256SUMS.txt"), `${sums.join("\n")}\n`);

console.log("");
for (const file of [dmg, zip]) console.log(`${path.relative(root, file)}  ${(fs.statSync(file).size / 1024 / 1024).toFixed(1)} MB`);
console.log(`Processors: ${archs}.`);
console.log(`macOS on the app: ${appVerdict}.`);
console.log(`macOS on the .dmg: ${dmgVerdict}.`);
if (signOnly) console.log("Signed only: Apple has not checked this build, so macOS refuses it as a download. Run again with --notary-profile <name>.");
else if (!appVerdict.startsWith("accepted") || !dmgVerdict.startsWith("accepted")) fail("macOS does not accept the release: do not publish it.");
console.log(`Checksums: ${path.relative(root, path.join(out, "SHA256SUMS.txt"))}. Nothing was published.`);
