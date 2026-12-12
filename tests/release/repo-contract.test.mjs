// Facts that the repository states in more than one place, checked against their source:
// the version floors of the plugin's manifest against the CI matrices and the docs, the
// release workflow against scripts/release.mjs, the action pins against the convention of
// .github/dependabot.yml, the suites that the test workflows run, and the pinned
// @vanilla-extract/integration against the packages that depend on it. The workflows are
// read with line scans, not a YAML parser: they only need to keep the layout they have.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { COMMANDS, RELEASE_FIELDS, STATUS_OUTPUTS } from '../../scripts/release.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const WORKFLOWS = '.github/workflows';
const ACTIONS = '.github/actions';

const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8').replace(/\r\n/g, '\n');
const readJson = (file) => JSON.parse(read(file));

const PLUGIN = readJson('packages/rsbuild-plugin-vanilla-extract/package.json');
const CI = read(`${WORKFLOWS}/ci.yml`);
const workflows = fs
  .readdirSync(path.join(ROOT, WORKFLOWS))
  .filter((f) => /\.ya?ml$/.test(f))
  .map((f) => ({ file: `${WORKFLOWS}/${f}`, text: read(`${WORKFLOWS}/${f}`) }));
const localActions = fs.existsSync(path.join(ROOT, ACTIONS))
  ? fs
      .readdirSync(path.join(ROOT, ACTIONS), { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .flatMap((d) => {
        const manifest = ['action.yml', 'action.yaml'].find((f) => fs.existsSync(path.join(ROOT, ACTIONS, d.name, f)));
        return manifest
          ? [{ file: `${ACTIONS}/${d.name}/${manifest}`, text: read(`${ACTIONS}/${d.name}/${manifest}`) }]
          : [];
      })
  : [];

/** The lowest version a range allows: `>=1.2.3`, `^1.2.3`, `~1.2.3` or `1.2.3`. */
function floor(range) {
  const m = /^(?:>=|\^|~)?\s*(\d+\.\d+\.\d+)$/.exec(range.trim());
  assert.ok(m, `unsupported range ${JSON.stringify(range)}: this test reads >=x.y.z, ^x.y.z, ~x.y.z or x.y.z`);
  return m[1];
}

const major = (version) => version.split('.')[0];

/** A one-line flow list `key: [a, 'b', 3]` of a YAML file, as strings. */
function flowList(text, key, file) {
  const m = new RegExp(`^\\s*${key}:\\s*\\[(.*)\\]\\s*$`, 'm').exec(text);
  assert.ok(m, `${file}: no one-line list \`${key}: [...]\``);
  return m[1].split(',').map((v) => v.trim().replace(/^(['"])(.*)\1$/, '$2'));
}

/** The jobs of a workflow: id -> the lines of its block (keys at two spaces under `jobs:`). */
function jobs(text) {
  const lines = text.split('\n');
  const start = lines.indexOf('jobs:');
  assert.notEqual(start, -1, 'no top-level `jobs:`');
  const result = new Map();
  let current;
  for (const line of lines.slice(start + 1)) {
    if (/^\S/.test(line)) break;
    const m = /^ {2}([\w-]+):\s*$/.exec(line);
    if (m) result.set((current = m[1]), []);
    else if (current) result.get(current).push(line);
  }
  return result;
}

/** The workspace packages (the `packages:` globs of pnpm-workspace.yaml), with their manifest. */
function workspacePackages() {
  const text = read('pnpm-workspace.yaml');
  const block = /^packages:\n((?: {2}- .*\n)+)/m.exec(text);
  assert.ok(block, 'pnpm-workspace.yaml: no `packages:` list');
  const globs = block[1].split('\n').filter(Boolean);
  return globs.flatMap((line) => {
    const glob = line.replace(/^ {2}- /, '').replace(/^(['"])(.*)\1$/, '$2');
    assert.match(glob, /^[\w.-]+(?:\/[\w.-]+)*(?:\/\*)?$/, `pnpm-workspace.yaml: unsupported glob ${glob}`);
    const dirs = glob.endsWith('/*')
      ? fs
          .readdirSync(path.join(ROOT, glob.slice(0, -2)), { withFileTypes: true })
          .filter((d) => d.isDirectory())
          .map((d) => `${glob.slice(0, -2)}/${d.name}`)
      : [glob];
    return dirs
      .filter((dir) => fs.existsSync(path.join(ROOT, dir, 'package.json')))
      .map((dir) => ({ dir, manifest: readJson(`${dir}/package.json`) }));
  });
}

describe('version floors', () => {
  const engines = PLUGIN.engines.node;
  const nodeFloor = floor(engines);

  test('the Node matrix of CI starts at the floor of `engines`, and @types/node is its major', () => {
    const matrix = flowList(CI, 'node-version', 'ci.yml');
    assert.equal(matrix[0], nodeFloor, `ci.yml: the first node-version is ${matrix[0]}, engines.node is ${engines}`);
    // Every job's Node list is the same (core and conformance).
    const lists = [...CI.matchAll(/^\s*node-version:\s*(\[.*\])\s*$/gm)].map((m) => m[1]);
    assert.ok(lists.length > 1, 'ci.yml: fewer than two `node-version: [...]` lists');
    assert.deepEqual(new Set(lists).size, 1, `ci.yml: the node-version lists differ: ${lists.join(' / ')}`);
    const types = /^\s*'@types\/node':\s*['"]?([\d.]+)/m.exec(read('pnpm-workspace.yaml'));
    assert.ok(types, 'pnpm-workspace.yaml: no `@types/node` catalog entry');
    assert.equal(
      major(types[1]),
      major(nodeFloor),
      `pnpm-workspace.yaml: @types/node ${types[1]} is not the major of engines.node (${engines})`,
    );
  });

  test('the compat matrix of CI starts at the floors of the peer ranges', () => {
    const peers = PLUGIN.peerDependencies;
    for (const [key, peer] of [
      ['rsbuild', '@rsbuild/core'],
      ['vanilla-extract', '@vanilla-extract/css'],
    ]) {
      const low = flowList(CI, key, 'ci.yml')[0];
      assert.equal(low, floor(peers[peer]), `ci.yml: compat ${key} starts at ${low}, the peer range is ${peers[peer]}`);
    }
  });

  test('the `check:compat` examples use the floors of the peer ranges', () => {
    const lows = [
      floor(PLUGIN.peerDependencies['@rsbuild/core']),
      floor(PLUGIN.peerDependencies['@vanilla-extract/css']),
    ];
    for (const file of ['CONTRIBUTING.md', 'scripts/check-compat.mjs']) {
      const examples = [...read(file).matchAll(/pnpm check:compat (\d[\w.-]*) (\d[\w.-]*)/g)];
      assert.ok(examples.length, `${file}: no \`pnpm check:compat <rsbuild> <vanilla-extract>\` example`);
      for (const m of examples) {
        assert.deepEqual(
          [m[1], m[2]],
          lows,
          `${file}: \`${m[0]}\`, the floors of the peer ranges are ${lows.join(' ')}`,
        );
      }
    }
  });

  test('the conformance floor (tests/conformance/floor.json) is the claim of the README and the peer floor', () => {
    const floorVersions = readJson('tests/conformance/floor.json');
    assert.deepEqual(
      Object.keys(floorVersions).toSorted(),
      ['@vanilla-extract/css', '@vanilla-extract/integration', '@vanilla-extract/webpack-plugin'],
      'floor.json: names the webpack plugin, integration and css, nothing else',
    );
    assert.equal(
      floorVersions['@vanilla-extract/css'],
      floor(PLUGIN.peerDependencies['@vanilla-extract/css']),
      'floor.json: @vanilla-extract/css is not the floor of the peer range',
    );
    const claim = /`@vanilla-extract\/webpack-plugin` (\d+\.\d+\.\d+) or later/.exec(
      read('packages/rsbuild-plugin-vanilla-extract/README.md'),
    );
    assert.ok(claim, 'plugin README: no "`@vanilla-extract/webpack-plugin` x.y.z or later"');
    assert.equal(
      floorVersions['@vanilla-extract/webpack-plugin'],
      claim[1],
      'floor.json: @vanilla-extract/webpack-plugin is not the version the README claims',
    );
  });

  test('CONTRIBUTING.md and the package README state `engines` and the peer ranges, and root README.md is a symlink', () => {
    const contrib = /The plugin itself supports Node\.js `([^`]+)`\./.exec(read('CONTRIBUTING.md'));
    assert.ok(contrib, 'CONTRIBUTING.md: no sentence "The plugin itself supports Node.js `<range>`."');
    assert.equal(contrib[1], engines, `CONTRIBUTING.md: Node.js ${contrib[1]}, engines.node is ${engines}`);

    const file = 'packages/rsbuild-plugin-vanilla-extract/README.md';
    const pkg = /Requires `@rsbuild\/core` `([^`]+)`, `@vanilla-extract\/css` `([^`]+)` and Node\.js `([^`]+)`\./.exec(
      read(file),
    );
    assert.ok(
      pkg,
      `${file}: no sentence "Requires \`@rsbuild/core\` ..., \`@vanilla-extract/css\` ... and Node.js ..."`,
    );
    assert.deepEqual(
      pkg.slice(1),
      [PLUGIN.peerDependencies['@rsbuild/core'], PLUGIN.peerDependencies['@vanilla-extract/css'], engines],
      `${file}: the requirements differ from package.json`,
    );

    const ls = spawnSync('git', ['ls-files', '-s', 'README.md'], { cwd: ROOT, encoding: 'utf8' });
    assert.equal(ls.status, 0, ls.stderr);
    assert.match(
      ls.stdout,
      /^120000 /,
      `README.md: expected git mode 120000 (symlink to ${file}), got ${ls.stdout.trim()}`,
    );
  });
});

describe('workflows', () => {
  test('release.yml reads only the outputs that `release.mjs status` sets', () => {
    const text = read(`${WORKFLOWS}/release.yml`);
    const job = jobs(text).get('status');
    assert.ok(job, 'release.yml: no `status` job');
    // The job's `outputs:` map: `key: ${{ steps.status.outputs.<key> }}`, one per line.
    const start = job.indexOf('    outputs:');
    assert.notEqual(start, -1, 'release.yml: the `status` job has no `outputs:`');
    const outputs = new Map();
    for (const line of job.slice(start + 1)) {
      if (!/^ {6}\S/.test(line)) break;
      const m = /^ {6}([\w-]+):\s*\$\{\{\s*steps\.status\.outputs\.([\w-]+)\s*\}\}\s*$/.exec(line);
      assert.ok(
        m,
        `release.yml, status job outputs: expected \`<key>: \${{ steps.status.outputs.<key> }}\`, got ${line.trim()}`,
      );
      assert.equal(m[2], m[1], `release.yml: status output ${m[1]} maps to steps.status.outputs.${m[2]}`);
      outputs.set(m[1], m[2]);
    }
    assert.ok(outputs.size, 'release.yml: the `status` job declares no outputs');

    const fromStep = [...text.matchAll(/\bsteps\.status\.outputs\.([\w-]+)/g)].map((m) => m[1]);
    const unknown = [...new Set(fromStep)].filter((k) => !STATUS_OUTPUTS.includes(k));
    assert.deepEqual(
      unknown,
      [],
      `release.yml reads outputs that status() does not set (${STATUS_OUTPUTS.join(', ')})`,
    );

    const fromJob = [...text.matchAll(/\bneeds\.status\.outputs\.([\w-]+)/g)].map((m) => m[1]);
    assert.ok(fromJob.length, 'release.yml: no `needs.status.outputs.<key>` found');
    const undeclared = [...new Set(fromJob)].filter((k) => !outputs.has(k));
    assert.deepEqual(undeclared, [], 'release.yml reads `needs.status.outputs` that the status job does not declare');
  });

  test('the workflows run only commands that release.mjs has', () => {
    const calls = workflows.flatMap(({ file, text }) =>
      [...text.matchAll(/node scripts\/release\.mjs ([\w-]+)/g)].map((m) => ({ file, command: m[1] })),
    );
    assert.ok(calls.length, 'no `node scripts/release.mjs <command>` in the workflows');
    const unknown = calls.filter((c) => !Object.hasOwn(COMMANDS, c.command)).map((c) => `${c.file}: ${c.command}`);
    assert.deepEqual(unknown, [], `unknown commands (release.mjs has ${Object.keys(COMMANDS).join(', ')})`);
  });

  test('the `CI` job needs every other job of ci.yml', () => {
    const all = jobs(CI);
    const ci = all.get('ci');
    assert.ok(ci, 'ci.yml: no `ci` job');
    assert.ok(ci.includes('    name: CI'), 'ci.yml: the `ci` job is not named `CI` (the required check)');
    assert.ok(ci.includes('    if: always()'), 'ci.yml: the `ci` job does not run with `if: always()`');
    const needs = flowList(ci.join('\n'), 'needs', 'ci.yml (ci job)');
    const others = [...all.keys()].filter((id) => id !== 'ci');
    assert.deepEqual(needs.toSorted(), others.toSorted(), 'ci.yml: `ci.needs` is not the list of the other jobs');
  });

  // The `CI` job lets only `intents` be skipped: a condition on another job would make it fail.
  test('in ci.yml only `intents` (and `ci`) has a job-level `if:`', () => {
    const conditional = [...jobs(CI)]
      .filter(([id, lines]) => id !== 'ci' && lines.some((l) => /^ {4}if:/.test(l)))
      .map(([id]) => id);
    assert.deepEqual(conditional, ['intents'], 'ci.yml: jobs with a job-level `if:`');
  });

  test('actions are pinned to a commit, with the version as a comment', () => {
    const pin = /^[\w.-]+\/[\w.-]+(?:\/[\w.-]+)*@[0-9a-f]{40} # v\d+(?:\.\d+){0,2}$/;
    const localAction = /^\.\/\.github\/actions\/[\w-]+$/;
    const uses = [...workflows, ...localActions].flatMap(({ file, text }) =>
      text
        .split('\n')
        .map((line, i) => ({ file, line: i + 1, uses: /^\s*(?:-\s+)?(['"]?)uses\1\s*:\s*(.*?)\s*$/.exec(line)?.[2] }))
        .filter((u) => u.uses !== undefined),
    );
    assert.ok(uses.length, 'no `uses:` lines found in the workflows');
    // Local composite actions and reusable workflows of this repository.
    const localWorkflow = /^\.\/\.github\/workflows\/[\w-]+\.ya?ml$/;
    const isValidLocal = (ref) =>
      (localAction.test(ref) &&
        ['action.yml', 'action.yaml'].some((f) => fs.existsSync(path.join(ROOT, ref.slice(2), f)))) ||
      (localWorkflow.test(ref) && fs.existsSync(path.join(ROOT, ref.slice(2))));
    const bad = uses
      .filter((u) => !pin.test(u.uses) && !isValidLocal(u.uses))
      .map((u) => `${u.file}:${u.line}: ${u.uses}`);
    assert.deepEqual(bad, [], 'expected `uses: owner/repo[/path]@<40 hex sha> # v<version>` (.github/dependabot.yml)');
  });

  // Suites that do not run on Windows, and why.
  const NOT_ON_WINDOWS = {
    '@rsbuild-plugin-vanilla-extract/release':
      'scripts/release.mjs runs only on Linux runners (release.yml, the `intents` job of ci.yml); the ' +
      'repository checks only read files',
  };
  // The workflows ci.yml calls for the test suites, by job of ci.yml.
  const TEST_WORKFLOWS = { core: 'test-core.yml', conformance: 'test-conformance.yml' };

  test('the test workflows run every test suite once, on Windows too unless listed here', () => {
    const all = jobs(CI);
    const steps = Object.entries(TEST_WORKFLOWS).flatMap(([job, file]) => {
      const lines = all.get(job);
      assert.ok(lines, `ci.yml: no \`${job}\` job`);
      assert.ok(lines.includes(`    uses: ./${WORKFLOWS}/${file}`), `ci.yml: the \`${job}\` job does not call ${file}`);
      assert.ok(
        lines.some((l) => /^\s+- os: windows-latest\s*$/.test(l)),
        `ci.yml: the \`${job}\` matrix has no Windows entry`,
      );
      // Steps: the lines from one `      - ` to the next, without comment lines.
      const text = read(`${WORKFLOWS}/${file}`)
        .split('\n')
        .filter((l) => !/^\s*#/.test(l))
        .join('\n');
      return text.split(/^(?= {6}- )/m).flatMap((block) => {
        const name = /^\s+(?:- )?run: pnpm --filter (\S+) test\s*$/m.exec(block)?.[1];
        if (!name) return [];
        const conditions = [...block.matchAll(/^\s+(?:- )?if:\s*(.*?)\s*$/gm)].map((m) => m[1]);
        assert.ok(
          conditions.every((c) => c === "runner.os == 'Linux'"),
          `${file}: the step of ${name} has a condition other than \`if: runner.os == 'Linux'\`: ${conditions.join(', ')}`,
        );
        return [{ name, file, linuxOnly: conditions.length > 0 }];
      });
    });
    const suites = workspacePackages()
      .filter((p) => p.manifest.scripts?.test)
      .map((p) => p.manifest.name);
    assert.deepEqual(
      steps.map((s) => s.name).toSorted(),
      suites.toSorted(),
      `${Object.values(TEST_WORKFLOWS).join(', ')}: not one \`pnpm --filter <name> test\` step per test suite`,
    );
    assert.deepEqual(
      steps
        .filter((s) => s.linuxOnly)
        .map((s) => s.name)
        .toSorted(),
      Object.keys(NOT_ON_WINDOWS).toSorted(),
      "suites with `if: runner.os == 'Linux'` differ from NOT_ON_WINDOWS",
    );
  });
});

describe('vanilla-extract integration', () => {
  /** `^x.y.z` (x > 0) allows `version`. */
  function caretAllows(range, version) {
    const m = /^\^([1-9]\d*)\.(\d+)\.(\d+)$/.exec(range);
    assert.ok(m, `unsupported range ${JSON.stringify(range)}: this test reads ^x.y.z with x > 0`);
    const [a, b, c] = m.slice(1).map(Number);
    const [x, y, z] = version.split('.').map(Number);
    return x === a && (y > b || (y === b && z >= c));
  }

  test('the integration version of the catalog is in the range of every installed package that depends on it', () => {
    const pinned = /^ {2}'@vanilla-extract\/integration': (\d+\.\d+\.\d+)$/m.exec(read('pnpm-workspace.yaml'))?.[1];
    assert.ok(pinned, "pnpm-workspace.yaml: no catalog entry `'@vanilla-extract/integration': x.y.z`");
    // From the workspace packages through the @vanilla-extract/* dependencies they install
    // (the store may hold packages of older installs).
    const roots = ['packages', 'tests'].flatMap((d) =>
      fs
        .readdirSync(path.join(ROOT, d))
        .map((p) => path.join(ROOT, d, p, 'node_modules', '@vanilla-extract'))
        .filter((p) => fs.existsSync(p))
        .flatMap((p) => fs.readdirSync(p).map((name) => path.join(p, name))),
    );
    const seen = new Set();
    const checked = [];
    const visit = (dir) => {
      const real = fs.realpathSync(dir);
      if (seen.has(real)) return;
      seen.add(real);
      const pkg = JSON.parse(fs.readFileSync(path.join(real, 'package.json'), 'utf8'));
      const deps = pkg.dependencies ?? {};
      const range = deps['@vanilla-extract/integration'];
      if (range) {
        checked.push(pkg.name);
        assert.ok(
          caretAllows(range, pinned),
          `${pkg.name}@${pkg.version} depends on @vanilla-extract/integration ${range}; the catalog pins ${pinned}`,
        );
      }
      const marker = `${path.sep}node_modules${path.sep}`;
      const modules = real.slice(0, real.lastIndexOf(marker) + marker.length);
      for (const dep of Object.keys(deps).filter((d) => d.startsWith('@vanilla-extract/'))) {
        const at = path.join(modules, dep);
        if (fs.existsSync(at)) visit(at);
      }
    };
    roots.forEach(visit);
    assert.ok(
      checked.includes('@vanilla-extract/webpack-plugin'),
      `no installed @vanilla-extract/webpack-plugin found (checked: ${checked.join(', ')})`,
    );
  });
});

describe('CONTRIBUTING.md', () => {
  const text = read('CONTRIBUTING.md');
  const headings = text
    .replace(/^```[\s\S]*?^```$/gm, '')
    .split('\n')
    .map((l) => /^#{1,6}\s+(.+?)\s*$/.exec(l)?.[1])
    .filter(Boolean);

  test('the sections release.mjs refers to exist', () => {
    const refs = [...read('scripts/release.mjs').matchAll(/CONTRIBUTING\.md, "([^"]+)"/g)].map((m) => m[1]);
    assert.ok(refs.length, 'scripts/release.mjs: no (CONTRIBUTING.md, "<section>") reference');
    const missing = [...new Set(refs)].filter((r) => !headings.includes(r));
    assert.deepEqual(missing, [], `no such heading in CONTRIBUTING.md (it has: ${headings.join(', ')})`);
  });

  test('it names every manifest field that needs a change intent (RELEASE_FIELDS)', () => {
    const section = /^## Change intents\n([\s\S]*?)(?=^## |(?![\s\S]))/m.exec(text)?.[1];
    assert.ok(section, 'CONTRIBUTING.md: no "## Change intents" section');
    const missing = RELEASE_FIELDS.filter((f) => !section.includes(`\`${f}\``));
    assert.deepEqual(missing, [], 'CONTRIBUTING.md, "Change intents": fields of RELEASE_FIELDS not listed');
  });
});

test('no tracked text file contains CJK characters', () => {
  const git = spawnSync('git', ['ls-files', '-z'], { cwd: ROOT, encoding: 'utf8' });
  assert.equal(git.status, 0, git.stderr);
  // Han, kana (with the marks they share, as U+30FC), Hangul, CJK punctuation (U+3000-303F)
  // and fullwidth forms (U+FF00-FFEF). The ranges are built from code points: the formatter
  // would write them out as characters.
  const [a, b, c, d] = [0x3000, 0x303f, 0xff00, 0xffef].map((x) => String.fromCodePoint(x));
  const cjk = new RegExp(
    `[\\p{Script=Han}\\p{scx=Hiragana}\\p{scx=Katakana}\\p{Script=Hangul}${a}-${b}${c}-${d}]`,
    'u',
  );
  const offending = [];
  for (const file of git.stdout.split('\0').filter(Boolean)) {
    if (file.startsWith('tests/conformance/upstream/')) continue;
    const abs = path.join(ROOT, file);
    if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) continue;
    const bytes = fs.readFileSync(abs);
    if (bytes.subarray(0, 8000).includes(0)) continue;
    const lines = bytes.toString('utf8').split('\n');
    const hit = lines.findIndex((l) => cjk.test(l));
    if (hit !== -1) offending.push(`${file}:${hit + 1}`);
  }
  assert.deepEqual(offending, [], 'CJK characters in tracked files (the repository is English only)');
});
