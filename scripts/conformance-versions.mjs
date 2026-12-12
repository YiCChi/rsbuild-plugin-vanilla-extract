// `node scripts/conformance-versions.mjs <spec>...`: sets the versions of vanilla-extract that
// the conformance suite installs, for a run without the lockfile. A spec is
//
//   floor              the versions of tests/conformance/floor.json, the floor of the
//                      compatibility claim in the plugin README (webpack plugin,
//                      integration, css)
//   latest             the latest release of each package of LATEST that is older than
//                      `minimumReleaseAge` (pnpm-workspace.yaml)
//   <name>@<version>   one package
//
// Later specs win: `floor @vanilla-extract/css@1.18.0` is the floor webpack plugin and
// integration with css 1.18.0. Then, from the repository root:
//
//   pnpm install --no-frozen-lockfile
//   CONFORMANCE_VERSIONS='<spec>...' pnpm test:conformance
//
// The versions go to the workspace catalog, or to tests/conformance/package.json for the
// packages the catalog does not have. Locally, restore with
// `git checkout pnpm-workspace.yaml pnpm-lock.yaml tests/conformance/package.json && pnpm install`.
//
// `--matrix` prints the sets of the weekly run (.github/workflows/conformance-versions.yml)
// as JSON instead: `latest`, and the floor with the last release of each
// @vanilla-extract/css minor from the floor on.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WORKSPACE = path.join(ROOT, 'pnpm-workspace.yaml');
const MANIFEST = path.join(ROOT, 'tests/conformance/package.json');
const CSS = '@vanilla-extract/css';
const LATEST = [
  '@vanilla-extract/webpack-plugin',
  '@vanilla-extract/integration',
  CSS,
  '@vanilla-extract/recipes',
  '@vanilla-extract/sprinkles',
  '@vanilla-extract/dynamic',
];

const floor = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests/conformance/floor.json'), 'utf8'));
const workspace = fs.readFileSync(WORKSPACE, 'utf8');

const parse = (v) => v.split('.').map(Number);
const compare = (a, b) => {
  const [x, y] = [parse(a), parse(b)];
  return x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
};

/** The releases of `name` (no prereleases) older than `minimumReleaseAge`, oldest first. */
async function releases(name) {
  const minutes = Number(/^minimumReleaseAge: (\d+)$/m.exec(workspace)?.[1] ?? 0);
  const res = await fetch(`https://registry.npmjs.org/${name.replace('/', '%2f')}`);
  if (!res.ok) throw new Error(`${name}: registry answered ${res.status}`);
  const { time } = await res.json();
  const before = Date.now() - minutes * 60_000;
  return Object.keys(time)
    .filter((v) => /^\d+\.\d+\.\d+$/.test(v) && Date.parse(time[v]) <= before)
    .toSorted(compare);
}

if (process.argv[2] === '--matrix') {
  const minors = new Map();
  for (const v of await releases(CSS)) {
    if (compare(v, floor[CSS]) >= 0) minors.set(v.split('.').slice(0, 2).join('.'), v);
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
for (const spec of specs) {
  if (spec === 'floor') Object.assign(versions, floor);
  else if (spec === 'latest') for (const name of LATEST) versions[name] = (await releases(name)).at(-1);
  else {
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
for (const [name, version] of Object.entries(versions)) {
  const entry = new RegExp(`^( {2}'${name.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}': )\\S+$`, 'm');
  if (entry.test(catalog)) catalog = catalog.replace(entry, `$1${version}`);
  else if (manifest.devDependencies[name] && !manifest.devDependencies[name].startsWith('catalog:'))
    manifest.devDependencies[name] = version;
  else throw new Error(`${name}: in neither the catalog nor tests/conformance/package.json`);
  console.log(`conformance-versions: ${name} ${version}`);
}
fs.writeFileSync(WORKSPACE, workspace.slice(0, block.index) + catalog + workspace.slice(block.index + block[0].length));
fs.writeFileSync(MANIFEST, `${JSON.stringify(manifest, null, 2)}\n`);
