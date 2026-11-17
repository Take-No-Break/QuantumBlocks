// License and register check (docs/SPEC.md §12).
//
// 1. Every installed npm package must have a license on the allowlist.
// 2. Every direct dependency in package.json / pyproject.toml files must be
//    listed (as `name`) in docs/THIRD_PARTY.md.
//
// Python transitive licenses are checked separately with pip-licenses in CI.

import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import checker from "license-checker";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

// Licenses accepted for npm packages (SPDX identifiers).
const ALLOWED = new Set([
  "MIT",
  "ISC",
  "Apache-2.0",
  "BSD-2-Clause",
  "BSD-3-Clause",
  "0BSD",
  "CC0-1.0",
  "CC-BY-3.0",
  "CC-BY-4.0",
  "MPL-2.0", // file-level copyleft; allowed for unmodified use only
  "BlueOak-1.0.0",
  "Python-2.0",
  "Unlicense",
]);

function licenseAllowed(expression) {
  const tokens = String(expression)
    .replace(/[()*]/g, " ")
    .split(/\s+/)
    .filter((t) => t && t !== "AND" && t !== "OR");
  if (tokens.length === 0) return false;
  return / OR /.test(String(expression))
    ? tokens.some((t) => ALLOWED.has(t))
    : tokens.every((t) => ALLOWED.has(t));
}

function npmManifests() {
  const files = [join(root, "package.json")];
  // services/mcp is an npm workspace; services/compute has no package.json and is skipped.
  for (const group of ["apps", "packages", "services"]) {
    const dir = join(root, group);
    if (!existsSync(dir)) continue;
    for (const name of readdirSync(dir)) {
      const file = join(dir, name, "package.json");
      if (existsSync(file)) files.push(file);
    }
  }
  return files;
}

function directNpmDependencies() {
  const names = new Set();
  for (const file of npmManifests()) {
    const manifest = JSON.parse(readFileSync(file, "utf8"));
    for (const field of ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"]) {
      for (const name of Object.keys(manifest[field] ?? {})) {
        if (!name.startsWith("@quantumblocks/")) names.add(name);
      }
    }
  }
  return names;
}

function directPythonDependencies() {
  const names = new Set();
  for (const group of ["services", "tools"]) {
    const dir = join(root, group);
    if (!existsSync(dir)) continue;
    for (const project of readdirSync(dir)) {
      const file = join(dir, project, "pyproject.toml");
      if (!existsSync(file)) continue;
      const text = readFileSync(file, "utf8");
      // Quoted requirement strings such as "pyscf==2.15.0" or "tblite==0.8.0; sys_platform != 'win32'"
      for (const match of text.matchAll(/"([A-Za-z0-9][A-Za-z0-9._-]*)\s*(?:\[[^\]]*\])?\s*(?:[=<>!~][^"]*)?"/g)) {
        const name = match[1];
        if (/[=<>]/.test(match[0])) names.add(name.toLowerCase());
      }
    }
  }
  return names;
}

function registerNames() {
  const text = readFileSync(join(root, "docs", "THIRD_PARTY.md"), "utf8");
  return new Set([...text.matchAll(/`([^`\s]+)`/g)].map((m) => m[1].toLowerCase()));
}

const failures = [];

const packages = await new Promise((resolve, reject) => {
  checker.init({ start: root, excludePrivatePackages: true }, (err, result) =>
    err ? reject(err) : resolve(result),
  );
});

for (const [id, info] of Object.entries(packages)) {
  const license = Array.isArray(info.licenses) ? info.licenses.join(" OR ") : info.licenses;
  if (!licenseAllowed(license)) failures.push(`npm license not allowed: ${id} => ${license}`);
}

const listed = registerNames();
for (const name of [...directNpmDependencies(), ...directPythonDependencies()]) {
  if (!listed.has(name.toLowerCase())) failures.push(`missing from docs/THIRD_PARTY.md: \`${name}\``);
}

if (failures.length > 0) {
  console.error(failures.join("\n"));
  process.exit(1);
}
console.log(`License check passed: ${Object.keys(packages).length} npm packages, register complete.`);
