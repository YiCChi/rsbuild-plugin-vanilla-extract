// Copies the generated sections of tests/conformance/README.md (results and deviations)
// into the partials the "Differences" pages import. tests/site.test.ts fails when the
// copies are out of date; run `pnpm --filter @rsbuild-plugin-vanilla-extract/website sync`.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const WEBSITE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const CONFORMANCE_README = path.join(WEBSITE, '../tests/conformance/README.md');

/** Partial file (relative to website/) -> marker name in the conformance README. */
export const PARTIALS = {
  'docs/_conformance-results.md': 'results',
  'docs/_conformance-deviations.md': 'deviations',
};

/** The text between `<!-- <name>:start -->` and `<!-- <name>:end -->`, trimmed, with a final newline. */
export function section(readme, name) {
  const start = `<!-- ${name}:start -->`;
  const end = `<!-- ${name}:end -->`;
  const from = readme.indexOf(start);
  const to = readme.indexOf(end);
  if (from < 0 || to < from) throw new Error(`section "${name}" not found in ${CONFORMANCE_README}`);
  return `${readme.slice(from + start.length, to).trim()}\n`;
}

/** What each partial must hold: { [file relative to website/]: content }. */
export function expectedPartials() {
  const readme = fs.readFileSync(CONFORMANCE_README, 'utf8');
  return Object.fromEntries(Object.entries(PARTIALS).map(([file, name]) => [file, section(readme, name)]));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  for (const [file, content] of Object.entries(expectedPartials())) {
    fs.writeFileSync(path.join(WEBSITE, file), content);
    console.log(`[sync-conformance] wrote ${file}`);
  }
}
