#!/usr/bin/env node
// The published model bundle, by the tag and manifest digest in bundle.pin: downloaded from this repository's
// release with gh (GH_TOKEN in CI), every file checked against the manifest and smoke.json against the pin, kept
// under its manifest digest.
//   node fetch.mjs [--pin <file>] [--to <directory>]   prints the bundle's directory; --to also copies it there,
//                                                      replacing it; --pin names another model's pin (models/)
// SOUND_MATCH_CACHE names the cache (default ~/.cache/sound-match).
// A pin without a tag names a bundle that is published nowhere: `source` says what made it and its files are read
// from $SOUND_MATCH_LOCAL_MODELS/<the pin file's name without .pin>, checked the same way; it has no smoke.json.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
export const readPin = (file) => ({ ...Object.fromEntries(
  readFileSync(file, "utf8").split("\n").filter((line) => /^\w+=/.test(line)).map((line) => line.split(/=(.*)/s).slice(0, 2))), file });
// the default model's
export const pin = readPin(join(here, "bundle.pin"));
const defaultPin = pin;
const digest = (file) => createHash("sha256").update(readFileSync(file)).digest("hex");

// throws unless the directory holds the pinned manifest and every file it names
export function verify(directory, pin = defaultPin) {
  const file = join(directory, "manifest.json");
  if (digest(file) !== pin.manifestSha256) throw new Error(`${file} is not the pinned manifest ${pin.manifestSha256}`);
  const manifest = JSON.parse(readFileSync(file, "utf8"));
  for (const entry of [...manifest.graphs, manifest.state]) {
    const path = join(directory, entry.file);
    if (statSync(path).size !== entry.bytes || digest(path) !== entry.sha256) throw new Error(`${path} is not the file the manifest names`);
  }
  const smoke = join(directory, "smoke.json");
  if (pin.smokeSha256 && digest(smoke) !== pin.smokeSha256) throw new Error(`${smoke} is not the pinned record ${pin.smokeSha256}`);
  return manifest;
}

// a bundle that is published nowhere, from the directory the exporter left it in
function localBundle(pin) {
  const root = process.env.SOUND_MATCH_LOCAL_MODELS;
  if (!root) throw new Error(`${pin.file} names no release: SOUND_MATCH_LOCAL_MODELS must name the directory that holds ${basename(pin.file, ".pin")}/`);
  const directory = join(root, basename(pin.file, ".pin"));
  verify(directory, pin);
  return directory;
}

export function fetchBundle(pin = defaultPin) {
  if (!pin.manifestSha256) throw new Error(`${pin.file} names no manifest`);
  if (!pin.tag) return localBundle(pin);
  if (!pin.smokeSha256) throw new Error(`${pin.file} names no smoke record`);
  const cache = join(process.env.SOUND_MATCH_CACHE ?? join(homedir(), ".cache", "sound-match"), "bundle");
  const directory = join(cache, pin.manifestSha256);
  if (existsSync(directory)) {
    try {
      verify(directory, pin);
      return directory;
    } catch {
      // another release of the same manifest, or a damaged copy
      rmSync(directory, { recursive: true, force: true });
    }
  }
  const partial = `${directory}.partial-${process.pid}`;
  rmSync(partial, { recursive: true, force: true });
  mkdirSync(partial, { recursive: true });
  try {
    const download = (...patterns) => execFileSync("gh", ["release", "download", pin.tag, "--repo", pin.repo, "--dir", partial,
      ...patterns.flatMap((name) => ["--pattern", name])], { stdio: ["ignore", "inherit", "inherit"] });
    // the manifest first: nothing large is downloaded for a wrong pin
    download("manifest.json");
    if (digest(join(partial, "manifest.json")) !== pin.manifestSha256) throw new Error(`release ${pin.tag} does not hold the pinned manifest`);
    const manifest = JSON.parse(readFileSync(join(partial, "manifest.json"), "utf8"));
    download(...[...manifest.graphs, manifest.state].map((entry) => entry.file), "smoke.json");
    verify(partial, pin);
    renameSync(partial, directory);
  } finally {
    rmSync(partial, { recursive: true, force: true });
  }
  return directory;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const option = (name) => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : undefined);
  const directory = fetchBundle(option("--pin") ? readPin(option("--pin")) : pin);
  const to = option("--to");
  if (to) {
    rmSync(to, { recursive: true, force: true });
    cpSync(directory, to, { recursive: true });
  }
  console.log(to ?? directory);
}
