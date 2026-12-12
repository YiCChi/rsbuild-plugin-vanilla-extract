// `node scripts/conformance-versions.mjs <spec>...`: sets the versions of vanilla-extract that
// the conformance suite installs, for a run without the lockfile. A spec is
//
//   floor              the versions of tests/conformance/floor.json, the floor of the
//                      compatibility claim in the plugin README (webpack plugin,
//                      integration, css)
//   latest             the latest releases older than `minimumReleaseAge`
//                      (pnpm-workspace.yaml) that install together: the webpack plugin,
//                      the highest integration its range allows, the highest css the
//                      integration allows; recipes, sprinkles, dynamic; and, through
//                      `overrides`, the packages of TRANSITIVE
//   <name>@<version>   one package
//
// Later specs win: `floor @vanilla-extract/css@1.18.0` is the floor webpack plugin and
// integration with css 1.18.0. Then, from the repository root:
//
//   pnpm install --no-frozen-lockfile
//   CONFORMANCE_VERSIONS='<spec>...' pnpm test:conformance
//
// The versions go to the workspace catalog, or to tests/conformance/package.json for the
// packages the catalog does not have, or to `overrides` for TRANSITIVE. Locally, restore with
// `git checkout pnpm-workspace.yaml pnpm-lock.yaml tests/conformance/package.json && pnpm install`.
//
// `--matrix` prints the sets of the weekly run (.github/workflows/conformance-versions.yml)
// as JSON instead: `latest`, and the floor with the last release of each
// @vanilla-extract/css minor that the floor integration allows.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WORKSPACE = path.join(ROOT, 'pnpm-workspace.yaml');
const MANIFEST = path.join(ROOT, 'tests/conformance/package.json');
const W = '@vanilla-extract/webpack-plugin';
const I = '@vanilla-extract/integration';
const CSS = '@vanilla-extract/css';
/** Installed for `latest` at their latest release. */
const LEAVES = ['@vanilla-extract/recipes', '@vanilla-extract/sprinkles', '@vanilla-extract/dynamic'];
/**
 * Dependencies of the packages above, which the lockfile would keep at its versions: for
 * `latest`, the highest release the package that depends on them allows.
 */
const TRANSITIVE = { '@vanilla-extract/babel-plugin-debug-ids': I, '@vanilla-extract/private': CSS };

const floor = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests/conformance/floor.json'), 'utf8'));
const workspace = fs.readFileSync(WORKSPACE, 'utf8');

const parse = (v) => v.split('.').map(Number);
const compare = (a, b) => {
  const [x, y] = [parse(a), parse(b)];
  return x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
};

/** `range` (`^x.y.z`, the form vanilla-extract's packages use) allows `version`. */
function allows(range, version) {
  const low = /^\^(\d+\.\d+\.\d+)$/.exec(range)?.[1];
  if (!low) throw new Error(`not a ^x.y.z range: ${range}`);
  const [l, v] = [parse(low), parse(version)];
  const same = l[0] > 0 ? l[0] === v[0] : l[1] > 0 ? v[0] === 0 && l[1] === v[1] : v[0] === 0 && v[1] === 0;
  return same && compare(version, low) >= 0;
}

const packuments = new Map();
/** The registry's document of `name`. */
async function packument(name) {
  if (!packuments.has(name)) {
    const res = await fetch(`https://registry.npmjs.org/${name.replace('/', '%2f')}`);
    if (!res.ok) throw new Error(`${name}: registry answered ${res.status}`);
    packuments.set(name, await res.json());
  }
  return packuments.get(name);
}

/** The releases of `name` (no prereleases) older than `minimumReleaseAge`, oldest first. */
async function releases(name) {
  const minutes = Number(/^minimumReleaseAge: (\d+)$/m.exec(workspace)?.[1] ?? 0);
  const { time } = await packument(name);
  const before = Date.now() - minutes * 60_000;
  return Object.keys(time)
    .filter((v) => /^\d+\.\d+\.\d+$/.test(v) && Date.parse(time[v]) <= before)
    .toSorted(compare);
}

/** The range release `version` of `name` declares for its dependency `dep`. */
async function rangeOf(name, version, dep) {
  const range = (await packument(name)).versions[version]?.dependencies?.[dep];
  if (!range) throw new Error(`${name}@${version} has no dependency on ${dep}`);
  return range;
}

/** The highest release of `name` that `range` allows. */
async function highest(name, range) {
  const found = (await releases(name)).filter((v) => allows(range, v)).at(-1);
  if (!found) throw new Error(`${name}: no release in ${range}`);
  return found;
}

if (process.argv[2] === '--matrix') {
  const range = await rangeOf(I, floor[I], CSS);
  const minors = new Map();
  for (const v of await releases(CSS)) {
    if (compare(v, floor[CSS]) >= 0 && allows(range, v)) minors.set(v.split('.').slice(0, 2).join('.'), v);
  }
  const sets = [{ name: 'latest', versions: 'latest' }];
  for (const v of minors.values()) {
    // The floor itself runs in CI.
    if (v !== floor[CSS]) sets.push({ name: `floor, css ${v}`, versions: `floor ${CSS}@${v}` });
  }
  console.log(JSON.stringify(sets));
  process.exit(0);
}

const specs = process.argv.slice(2);
if (!specs.length) throw new Error('usage: conformance-versions.mjs floor | latest | <name>@<version> ...');
const versions = {};
const overrides = {};
for (const spec of specs) {
  if (spec === 'floor') Object.assign(versions, floor);
  else if (spec === 'latest') {
    versions[W] = (await releases(W)).at(-1);
    versions[I] = await highest(I, await rangeOf(W, versions[W], I));
    versions[CSS] = await highest(CSS, await rangeOf(I, versions[I], CSS));
    for (const name of LEAVES) versions[name] = (await releases(name)).at(-1);
    for (const [name, parent] of Object.entries(TRANSITIVE))
      overrides[name] = await highest(name, await rangeOf(parent, versions[parent], name));
  } else {
    const at = spec.lastIndexOf('@');
    if (at <= 0 || !/^\d+\.\d+\.\d+$/.test(spec.slice(at + 1))) throw new Error(`not a spec: ${spec}`);
    versions[spec.slice(0, at)] = spec.slice(at + 1);
  }
}

// The `catalog:` block: from its key to the next top-level key.
const block = /^catalog:\n(?:(?: .*)?\n)*/m.exec(workspace);
if (!block) throw new Error('pnpm-workspace.yaml: no `catalog:` block');
let catalog = block[0];
const manifest = JSON.parse(fs.readFileSync(MANIFEST, 'utf8'));
/** The line of `name` in a YAML map indented by two spaces, its key quoted or not. */
const entry = (name) => new RegExp(`^( {2}'?${name.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}'?: )\\S+$`, 'm');
for (const [name, version] of Object.entries(versions)) {
  if (entry(name).test(catalog)) catalog = catalog.replace(entry(name), `$1${version}`);
  else if (manifest.devDependencies[name] && !manifest.devDependencies[name].startsWith('catalog:'))
    manifest.devDependencies[name] = version;
  else throw new Error(`${name}: in neither the catalog nor tests/conformance/package.json`);
  console.log(`conformance-versions: ${name} ${version}`);
}
let text = workspace.slice(0, block.index) + catalog + workspace.slice(block.index + block[0].length);
for (const [name, version] of Object.entries(overrides)) {
  if (entry(name).test(text)) throw new Error(`pnpm-workspace.yaml: ${name} is already pinned`);
  if (!/^overrides:\n/m.test(text)) throw new Error('pnpm-workspace.yaml: no `overrides:` block');
  text = text.replace(/^overrides:\n/m, `overrides:\n  '${name}': ${version}\n`);
  console.log(`conformance-versions: ${name} ${version} (overrides)`);
}
fs.writeFileSync(WORKSPACE, text);
fs.writeFileSync(MANIFEST, `${JSON.stringify(manifest, null, 2)}\n`);
