#!/usr/bin/env node
// The published model bundle, by the tag and manifest digest in bundle.pin: downloaded from this repository's
// release with gh (GH_TOKEN in CI), every file checked against the manifest and smoke.json against the pin, kept
// under its manifest digest.
//   node fetch.mjs [--to <directory>]   prints the bundle's directory; --to also copies it there, replacing it
// SOUND_MATCH_CACHE names the cache (default ~/.cache/sound-match).
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
export const pin = Object.fromEntries(
  readFileSync(join(here, "bundle.pin"), "utf8").split("\n").filter((line) => /^\w+=/.test(line)).map((line) => line.split(/=(.*)/s).slice(0, 2)));
const digest = (file) => createHash("sha256").update(readFileSync(file)).digest("hex");

// throws unless the directory holds the pinned manifest and every file it names
export function verify(directory) {
  const file = join(directory, "manifest.json");
  if (digest(file) !== pin.manifestSha256) throw new Error(`${file} is not the pinned manifest ${pin.manifestSha256}`);
  const manifest = JSON.parse(readFileSync(file, "utf8"));
  for (const entry of [...manifest.graphs, manifest.state]) {
    const path = join(directory, entry.file);
    if (statSync(path).size !== entry.bytes || digest(path) !== entry.sha256) throw new Error(`${path} is not the file the manifest names`);
  }
  const smoke = join(directory, "smoke.json");
  if (digest(smoke) !== pin.smokeSha256) throw new Error(`${smoke} is not the pinned record ${pin.smokeSha256}`);
  return manifest;
}

export function fetchBundle() {
  if (!pin.tag || !pin.manifestSha256 || !pin.smokeSha256) throw new Error("bundle.pin names no release");
  const cache = join(process.env.SOUND_MATCH_CACHE ?? join(homedir(), ".cache", "sound-match"), "bundle");
  const directory = join(cache, pin.manifestSha256);
  if (existsSync(directory)) {
    try {
      verify(directory);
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
    verify(partial);
    renameSync(partial, directory);
  } finally {
    rmSync(partial, { recursive: true, force: true });
  }
  return directory;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const directory = fetchBundle();
  const to = process.argv[2] === "--to" ? process.argv[3] : undefined;
  if (to) {
    rmSync(to, { recursive: true, force: true });
    cpSync(directory, to, { recursive: true });
  }
  console.log(to ?? directory);
}
