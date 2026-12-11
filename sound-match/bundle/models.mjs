#!/usr/bin/env node
// Every model the studio's registry names, each with its pin. A registry row's `model` directory says which pin:
// `model/` is bundle.pin, `models/<modelId>/` is models/<modelId>.pin. A row without a pin, or a pin without a row,
// is an error: the registry and the pins name the same models.
//   node models.mjs list                      the models as JSON: modelId, modelName, directory, release or source,
//                                             manifestSha256
//   node models.mjs install <sound-match>     fetch and verify every model but the default into <sound-match>/models/<modelId>,
//                                             replacing that folder, each with a PROVENANCE.json
//   node models.mjs version <version.json>    write the list into that file as `models`, keeping what it holds
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { fetchBundle, readPin } from "./fetch.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const registry = join(here, "../../packages/app/studio/public/sound-match/synths.json");
const DefaultDirectory = "model/";
const digest = (file) => createHash("sha256").update(readFileSync(file)).digest("hex");

export function models() {
  const rows = JSON.parse(readFileSync(registry, "utf8"));
  const byDirectory = new Map();
  for (const { modelId, modelName, model } of rows) {
    if (typeof modelId !== "string" || typeof modelName !== "string") throw new Error(`a row of synths.json has no modelId and modelName`);
    const extra = model === `models/${modelId}/`;
    if (model !== DefaultDirectory && !extra) throw new Error(`${modelId}: its directory ${model} is neither ${DefaultDirectory} nor models/${modelId}/`);
    const file = extra ? join(here, "models", `${modelId}.pin`) : join(here, "bundle.pin");
    if (!existsSync(file)) throw new Error(`${modelId} has no pin: ${file}`);
    const known = byDirectory.get(model);
    if (known && known.modelId !== modelId) throw new Error(`${model} is named by ${known.modelId} and ${modelId}`);
    byDirectory.set(model, { modelId, modelName, directory: model, default: !extra, pin: readPin(file) });
  }
  const named = new Set([...byDirectory.values()].filter((model) => !model.default).map(({ modelId }) => `${modelId}.pin`));
  const unnamed = readdirSync(join(here, "models")).filter((file) => file.endsWith(".pin") && !named.has(file));
  if (unnamed.length > 0) throw new Error(`no row of synths.json names ${unnamed.join(", ")}`);
  return [...byDirectory.values()];
}

// what version.json and PROVENANCE.json say of a model: where its bytes come from, and its manifest's digest
export const described = ({ modelId, modelName, directory, pin }) => ({
  modelId, modelName, directory,
  ...(pin.tag ? { release: pin.tag } : { source: pin.source ?? "unpublished" }),
  manifestSha256: pin.manifestSha256,
  from: "sound-match/bundle/fetch.mjs",
});

export function install(site) {
  rmSync(join(site, "models"), { recursive: true, force: true });
  for (const model of models().filter((each) => !each.default)) {
    const to = join(site, model.directory);
    mkdirSync(dirname(to), { recursive: true });
    cpSync(fetchBundle(model.pin), to, { recursive: true });
    // the release's check record is not part of what the studio loads
    rmSync(join(to, "smoke.json"), { force: true });
    const files = Object.fromEntries(readdirSync(to).filter((file) => file !== "manifest.json").map((file) => [file, digest(join(to, file))]));
    writeFileSync(join(to, "PROVENANCE.json"), `${JSON.stringify({ ...described(model), files }, null, 2)}\n`);
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [command, target] = process.argv.slice(2);
  if (command === "list") console.log(JSON.stringify(models().map(described), null, 2));
  else if (command === "install" && target) { install(target); console.log(JSON.stringify(models().filter((each) => !each.default).map(described), null, 2)); }
  else if (command === "version" && target) {
    const kept = existsSync(target) ? JSON.parse(readFileSync(target, "utf8")) : {};
    writeFileSync(target, `${JSON.stringify({ ...kept, models: models().map(described) }, null, 2)}\n`);
  } else { console.error("usage: models.mjs list | install <sound-match directory> | version <version.json>"); process.exit(2); }
}
