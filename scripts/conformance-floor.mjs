// `node scripts/conformance-floor.mjs`: sets the workspace catalog to the versions of
// tests/conformance/floor.json, the floor of the compatibility claim in the plugin README:
// the oldest @vanilla-extract/webpack-plugin covered, the oldest @vanilla-extract/integration
// it installs, and @vanilla-extract/css at the floor of the plugin's peer range. Then:
//
//   pnpm install --no-frozen-lockfile
//   CONFORMANCE_FLOOR=1 pnpm test:conformance
//
// CI runs this in the `conformance-floor` job. Locally, restore with
// `git checkout pnpm-workspace.yaml pnpm-lock.yaml && pnpm install`.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const workspace = path.join(ROOT, 'pnpm-workspace.yaml');
const floor = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests/conformance/floor.json'), 'utf8'));

const text = fs.readFileSync(workspace, 'utf8');
// The `catalog:` block: from its key to the next top-level key.
const block = /^catalog:\n(?:(?: .*)?\n)*/m.exec(text);
if (!block) throw new Error('pnpm-workspace.yaml: no `catalog:` block');
let catalog = block[0];
for (const [name, version] of Object.entries(floor)) {
  const entry = new RegExp(`^( {2}'${name.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}': )\\S+$`, 'm');
  if (!entry.test(catalog)) throw new Error(`pnpm-workspace.yaml: no catalog entry for ${name}`);
  catalog = catalog.replace(entry, `$1${version}`);
  console.log(`conformance-floor: ${name} ${version}`);
}
fs.writeFileSync(workspace, text.slice(0, block.index) + catalog + text.slice(block.index + block[0].length));
