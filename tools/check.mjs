// Pre-release checks (`npm run check`): every script parses, JSON is valid, every key used is in
// lang/en.json and every key there is used, nothing from before Foundry V13 is left, and the older
// vehicle module's names stay in the one file that reads its data.
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { stoppableArrows } from "./stoppable.mjs";

const root = path.resolve(import.meta.dirname, "..");
let failed = 0;
const fail = (msg) => {
  failed++;
  console.error(`x ${msg}`);
};
async function files(dir, ext) {
  const list = await readdir(path.join(root, dir), { withFileTypes: true, recursive: true });
  return list.filter((e) => e.isFile() && e.name.endsWith(ext)).map((e) => path.join(e.parentPath, e.name));
}
const rel = (f) => path.relative(root, f);

const scripts = await files("scripts", ".js");
const templates = await files("templates", ".hbs");
const source = new Map();
for (const f of [...scripts, ...templates]) source.set(f, await readFile(f, "utf8"));

for (const f of scripts) {
  try {
    execFileSync(process.execPath, ["--check", f], { stdio: "pipe" });
  } catch (err) {
    fail(`${rel(f)}: ${err.stderr}`);
  }
  // Every file imported exists.
  for (const [, to] of source.get(f).matchAll(/from "(\.[^"]+)"/g)) if (!existsSync(path.resolve(path.dirname(f), to))) fail(`${rel(f)}: imports ${to}, which isn't there`);
}

const manifest = JSON.parse(await readFile(path.join(root, "module.json"), "utf8"));
for (const f of [...manifest.esmodules, ...manifest.styles, ...manifest.languages.map((l) => l.path), manifest.readme, manifest.changelog, "LICENSE"]) {
  if (!existsSync(path.join(root, f))) fail(`module.json names ${f}, which isn't there`);
}
if (manifest.version !== "1.0.0" && !(await readFile(path.join(root, "CHANGELOG.md"), "utf8")).includes(manifest.version)) fail("CHANGELOG.md doesn't mention this version");

const flat = (o, p = "") => Object.entries(o).flatMap(([k, v]) => (v && typeof v === "object" ? flat(v, `${p}${k}.`) : [`${p}${k}`]));
const defined = new Set(flat(JSON.parse(await readFile(path.join(root, "lang/en.json"), "utf8"))));
const used = new Set();
const families = new Set();
for (const [f, text] of source) {
  for (const m of text.replaceAll("${LANG}.", "NEONVEHICLES.").matchAll(/NEONVEHICLES\.[A-Za-z0-9_.]*[A-Za-z0-9_]/g)) used.add(m[0]);
  if (!f.endsWith(".js")) continue;
  // L("Key") and L(cond ? "A" : "B"); L(`Kind.${x}`) uses a family of keys.
  for (const call of text.matchAll(/\bL\(((?:[^()`]|\([^()]*\))*?)(?:,\s*\{|\))/g)) for (const s of call[1].matchAll(/"([A-Z][A-Za-z]*(?:\.[A-Za-z0-9]+)*)"/g)) used.add(`NEONVEHICLES.${s[1]}`);
  for (const m of text.matchAll(/\bL\([^;]*?`([A-Z][A-Za-z]+(?:\.[A-Za-z]+)*)\.\$\{/g)) families.add(`NEONVEHICLES.${m[1]}.`);
}
families.add("NEONVEHICLES.Settings.");
for (const k of used) if (!defined.has(k) && ![...defined].some((d) => d.startsWith(`${k}.`))) fail(`lang/en.json is missing ${k}`);
for (const k of families) if (![...defined].some((d) => d.startsWith(k))) fail(`lang/en.json has nothing under ${k}`);
for (const k of defined) if (!used.has(k) && ![...families].some((f) => k.startsWith(f))) fail(`lang/en.json: ${k} isn't used`);

const GONE = [
  [/\bjQuery\b|\$\(|\.find\("\./, "no jQuery"],
  [/["'`]renderChatMessage["'`]/, "use renderChatMessageHTML"],
  [/\bnew Dialog\(|\bDialog\.(confirm|prompt)|extends (FormApplication|Application|ActorSheet)\b/, "ApplicationV2 and DialogV2 only"],
  [/(?<![.\w])(mergeObject|duplicate|randomID|setProperty|getProperty|renderTemplate|loadTemplates|TextEditor)\(/, "deprecated global: use its foundry.* path"],
  [/\.(getFlag|setFlag|unsetFlag)\(/, "these throw for modules that are off: read flags, write with update"]
];
for (const f of scripts) {
  // Method definitions of ours may share a name with an old global.
  const text = source.get(f).replace(/^\s+(renderTemplate|get TextEditor)\(.*\{$/gm, "");
  for (const [re, why] of GONE) if (re.test(text)) fail(`${rel(f)}: ${re.source}: ${why}`);
  for (const { line, hook } of stoppableArrows(source.get(f))) fail(`${rel(f)}:${line}: a ${hook} handler without braces can stop the hook for everyone: add braces`);
  if (!f.endsWith(path.join("rules", "legacy.js")) && /mmuton/i.test(source.get(f))) fail(`${rel(f)}: names the older module: only rules/legacy.js may`);
}

console.log(`${scripts.length} scripts, ${templates.length} templates, ${defined.size} strings checked`);
if (failed) {
  console.error(`${failed} problem(s)`);
  process.exit(1);
}
