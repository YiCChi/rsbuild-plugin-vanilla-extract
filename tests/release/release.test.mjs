// scripts/release.mjs against a fake context: pnpm, npm, git and gh are canned answers,
// and every command the script runs is recorded. pnpm-contract.test.mjs checks the pnpm
// output the script reads against the real pnpm.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import {
  changedReleaseFields,
  changelogSection,
  changelogVersions,
  checkIntents,
  compareVersions,
  introducedAt,
  pack,
  packagesNeedingIntent,
  parseIntent,
  prepare,
  publish,
  releasePullRequest,
  status,
  tag,
} from '../../scripts/release.mjs';

const ROOT = '/repo';
const PLUGIN = 'rsbuild-plugin-vanilla-extract';
const DIR = 'packages/rsbuild-plugin-vanilla-extract';

const CHANGELOG_010 = `# Changelog

## 0.1.0

First release.

- One.
`;
const CHANGELOG_020 = `# Changelog

## 0.2.0

### Minor Changes

- Add the \`foo\` option.

## 0.1.0

First release.

- One.
`;

const manifest = (version, extra = {}) => JSON.stringify({ name: PLUGIN, version, ...extra });

/**
 * The first-parent history of the plugin manifest, newest first: `[sha, version]` pairs.
 * Returns the `log` and `show` options of fakeContext.
 */
function history(...commits) {
  const show = {};
  commits.forEach(([sha, version], i) => {
    show[`${sha}:${DIR}/package.json`] = manifest(version);
    if (commits[i + 1]) show[`${sha}^:${DIR}/package.json`] = manifest(commits[i + 1][1]);
  });
  return { log: commits.map(([sha]) => sha), show };
}

/**
 * A context whose commands answer from `options`:
 * - version: the plugin's manifest version; head: the HEAD commit
 * - npm: its versions on npm (null: not published), or a function of the call count
 * - releases: tags with a GitHub Release; tags: git tags
 * - plan: `pnpm version -r` output
 * - openPrs: open pull requests from a `release` branch (numbers, or `{ number, isCrossRepository }`)
 * - remote: the commit of the pushed release branch; trees: `rev^{tree}` answers
 * - files: working tree files; show: `git show <rev>:<file>` contents
 * - log: first-parent commits of the plugin manifest; diff / intentFiles: `git diff` output
 */
function fakeContext(options = {}) {
  const {
    version = '0.1.0',
    head = 'headsha',
    npm = ['0.1.0'],
    releases = [],
    tags = [],
    plan = [],
    openPrs = [],
    remote = '',
    trees = {},
    files = {},
    show = {},
    log = [],
    diff = [],
    intentFiles = [],
  } = options;
  const calls = [];
  const messages = { log: [], notice: [], warn: [], error: [] };
  const outputs = {};
  const temp = {};
  const written = {};
  const sleeps = [];
  const shown = { [`HEAD:${DIR}/package.json`]: manifest(version), ...show };
  let fetches = 0;

  const answer = (cmd, args) => {
    const line = [cmd, ...args].join(' ');
    if (line === 'git rev-parse --show-toplevel') return `${ROOT}\n`;
    if (line === 'pnpm ls -r --depth -1 --json') {
      return JSON.stringify([
        { name: 'monorepo', path: ROOT, private: true },
        { name: PLUGIN, version, path: `${ROOT}/${DIR}`, private: false },
        { name: '@scope/e2e', path: `${ROOT}/tests/e2e`, private: true },
      ]);
    }
    if (line.startsWith('pnpm version -r --json')) return JSON.stringify(plan);
    if (line.startsWith('gh release list')) return JSON.stringify(releases.map((tagName) => ({ tagName })));
    if (line.startsWith('gh pr list')) {
      const prs = openPrs.map((pr) => (typeof pr === 'number' ? { number: pr, isCrossRepository: false } : pr));
      return JSON.stringify(prs);
    }
    if (line.startsWith('git tag --list ')) return tags.includes(args[2]) ? `${args[2]}\n` : '';
    if (line === 'git rev-parse HEAD') return `${head}\n`;
    if (line.startsWith('git rev-parse ')) {
      const rev = args[1].replace(/\^\{tree\}$/, '');
      return `${trees[rev] ?? `tree-of-${rev}`}\n`;
    }
    if (line.startsWith('git ls-remote origin')) return remote ? `${remote}\trefs/heads/release\n` : '';
    if (line.startsWith('git log --first-parent')) return log.join('\n');
    if (line.startsWith('git merge-base ')) return 'mergebase\n';
    if (line.startsWith('git diff ')) return (args.includes('--diff-filter=AM') ? intentFiles : diff).join('\n');
    return '';
  };

  return {
    calls,
    messages,
    outputs,
    temp,
    written,
    sleeps,
    run(cmd, args, { allowFailure = false } = {}) {
      calls.push([cmd, ...args].join(' '));
      if (cmd === 'git' && args[0] === 'show') {
        const content = shown[args[1]];
        if (allowFailure) return { status: content === undefined ? 128 : 0, stdout: content ?? '' };
        if (content === undefined) throw new Error(`git show ${args[1]} failed`);
        return content;
      }
      const out = answer(cmd, args);
      return allowFailure ? { status: 0, stdout: out } : out;
    },
    async fetchVersions(name) {
      assert.equal(name, PLUGIN);
      return typeof npm === 'function' ? npm(fetches++) : npm;
    },
    readFile: (file) => written[file] ?? files[file] ?? null,
    writeFile: (file, content) => (written[file] = content),
    listDir: () => [`${PLUGIN}-${version}.tgz`],
    writeTemp(name, content) {
      temp[name] = content;
      return `/tmp/${name}`;
    },
    async sleep(ms) {
      sleeps.push(ms);
    },
    log: (m) => messages.log.push(m),
    notice: (m) => messages.notice.push(m),
    warn: (m) => messages.warn.push(m),
    error: (m) => messages.error.push(m),
    setOutput: (k, v) => (outputs[k] = v),
  };
}

const ran = (ctx, prefix) => ctx.calls.filter((c) => c.startsWith(prefix));
const changes = (ctx) =>
  ctx.calls.filter((c) => /^(git (push|switch|commit|fetch)|gh (pr (create|edit|close)|workflow))/.test(c));

describe('parseIntent', () => {
  test('reads the packages and bumps of the front matter', () => {
    const text = `---\n'${PLUGIN}': minor\n"@scope/a": patch\nplain: none\n---\n\nSummary: with a colon.\n`;
    assert.deepEqual(parseIntent(text), { [PLUGIN]: 'minor', '@scope/a': 'patch', plain: 'none' });
  });

  test('handles CRLF and directory references', () => {
    assert.deepEqual(parseIntent(`---\r\n"./${DIR}": major\r\n---\r\n\r\nx\r\n`), { [`./${DIR}`]: 'major' });
  });

  test('is empty without front matter', () => {
    assert.deepEqual(parseIntent('# Not an intent\n'), {});
    assert.deepEqual(parseIntent('---\nunterminated: patch\n'), {});
  });
});

describe('changelog', () => {
  test('returns the section of a version, without its heading', () => {
    assert.equal(changelogSection(CHANGELOG_020, '0.2.0'), '### Minor Changes\n\n- Add the `foo` option.');
    assert.equal(changelogSection(CHANGELOG_020, '0.1.0'), 'First release.\n\n- One.');
    assert.equal(changelogSection(CHANGELOG_020, '0.3.0'), null);
    assert.equal(changelogSection('## v1.0.0 (2026-01-01)\n\nText\n', '1.0.0'), 'Text');
    // A heading of 0.1.0-beta.1 is not one of 0.1.0.
    assert.equal(changelogSection('## 0.1.0-beta.1\n\nBeta\n', '0.1.0'), null);
  });

  test('lists the versions with a section', () => {
    assert.deepEqual(changelogVersions(CHANGELOG_020), ['0.2.0', '0.1.0']);
    assert.deepEqual(changelogVersions('## 1.0.0-rc.1\n\n### Patch Changes\n'), ['1.0.0-rc.1']);
  });
});

test('compareVersions', () => {
  const sorted = ['0.1.0', '0.1.1', '0.2.0-rc.1', '0.2.0', '0.10.0', '1.0.0'];
  assert.deepEqual([...sorted].reverse().sort(compareVersions), sorted);
  assert.equal(compareVersions('1.0.0', '1.0.0'), 0);
});

describe('changedReleaseFields', () => {
  test('ignores devDependencies, scripts, version and key order', () => {
    const before = { version: '0.1.0', dependencies: { a: '1', b: '2' }, devDependencies: { x: '1' } };
    const after = { version: '0.2.0', dependencies: { b: '2', a: '1' }, devDependencies: { x: '2' }, scripts: {} };
    assert.deepEqual(changedReleaseFields(before, after), []);
  });

  test('reports dependencies, peer dependencies and engines', () => {
    const before = { dependencies: { a: '1' }, peerDependencies: { p: '^1' }, engines: { node: '>=22' } };
    const after = { dependencies: { a: '2' }, peerDependencies: { p: '^2' }, engines: { node: '>=24' } };
    assert.deepEqual(changedReleaseFields(before, after), ['dependencies', 'peerDependencies', 'engines']);
  });

  test('reports bin, imports, sideEffects and publishConfig', () => {
    const after = { bin: { x: './x.js' }, imports: { '#a': './a.js' }, sideEffects: false, publishConfig: {} };
    assert.deepEqual(changedReleaseFields({}, after), ['imports', 'bin', 'sideEffects', 'publishConfig']);
  });

  test('reports a field that is added or removed', () => {
    assert.deepEqual(changedReleaseFields({}, { optionalDependencies: { a: '1' } }), ['optionalDependencies']);
    assert.deepEqual(changedReleaseFields({ engines: { node: '>=22' } }, {}), ['engines']);
  });
});

describe('packagesNeedingIntent', () => {
  const packages = [{ name: PLUGIN, version: '0.1.0', dir: DIR }];
  const same = () => ({ before: { dependencies: { a: '1' } }, after: { dependencies: { a: '1' } } });
  const reasons = (changed, manifests = same) =>
    packagesNeedingIntent(packages, changed, manifests).map((p) => p.reasons);

  test('a change in src/ or the build configuration needs an intent', () => {
    assert.deepEqual(reasons([`${DIR}/src/index.ts`, `${DIR}/src/a/b.ts`]), [[`${DIR}/src/`]]);
    assert.deepEqual(reasons([`${DIR}/rslib.config.ts`]), [[`${DIR}/rslib.config.ts`]]);
    assert.deepEqual(reasons([`${DIR}/tsconfig.build.json`]), [[`${DIR}/tsconfig.build.json`]]);
  });

  test('tests, docs, the dev tsconfig and other packages do not', () => {
    const changed = [
      `${DIR}/tests/a.test.ts`,
      `${DIR}/README.md`,
      `${DIR}/tsconfig.json`,
      `${DIR}/rstest.config.ts`,
      'tests/e2e/src/app.ts',
      'packages/other/src/x.ts',
    ];
    assert.deepEqual(reasons(changed), []);
  });

  test('a manifest change counts only in the release fields', () => {
    const dev = () => ({ before: { devDependencies: { a: '1' } }, after: { devDependencies: { a: '2' } } });
    assert.deepEqual(reasons([`${DIR}/package.json`], dev), []);
    const peer = () => ({ before: { peerDependencies: { a: '^1' } }, after: { peerDependencies: { a: '^2' } } });
    assert.deepEqual(reasons([`${DIR}/package.json`], peer), [[`"peerDependencies" in ${DIR}/package.json`]]);
  });
});

describe('releasePullRequest', () => {
  test('one package: v<version> title, its changelog section as body', () => {
    const bumps = [{ name: PLUGIN, currentVersion: '0.1.0', newVersion: '0.2.0', notes: '### Minor Changes\n\n- X.' }];
    const { title, body } = releasePullRequest(bumps, [{ name: PLUGIN }]);
    assert.equal(title, 'chore: release v0.2.0');
    assert.match(body, /## rsbuild-plugin-vanilla-extract 0\.2\.0\n\n### Minor Changes\n\n- X\./);
  });

  test('several packages: name@version', () => {
    const bumps = [
      { name: 'a', newVersion: '1.0.0', notes: 'A' },
      { name: 'b', newVersion: '2.0.0', notes: 'B' },
    ];
    assert.equal(releasePullRequest(bumps, [{ name: 'a' }, { name: 'b' }]).title, 'chore: release a@1.0.0, b@2.0.0');
  });
});

describe('status', () => {
  const nothing = { bootstrap: false, publish: false, tag: false, prepare: false, stale: false };

  test('before the first release: a notice, nothing to do', async () => {
    const ctx = fakeContext({ npm: null, plan: [{ name: PLUGIN, currentVersion: '0.1.0', newVersion: '0.1.0' }] });
    assert.deepEqual(await status(ctx), { ...nothing, bootstrap: true });
    assert.equal(ctx.outputs.bootstrap, 'true');
    assert.equal(ctx.outputs.publish, 'false');
    assert.match(ctx.messages.notice[0], /not on npm yet/);
    assert.deepEqual(ran(ctx, 'pnpm version'), []);
  });

  test('after the first release by hand: create its release', async () => {
    const ctx = fakeContext({ files: { [`${DIR}/CHANGELOG.md`]: CHANGELOG_010 } });
    assert.deepEqual(await status(ctx), { ...nothing, tag: true });
  });

  test('pending intents: prepare', async () => {
    const ctx = fakeContext({
      releases: ['v0.1.0'],
      files: { [`${DIR}/CHANGELOG.md`]: CHANGELOG_010 },
      plan: [{ name: PLUGIN, currentVersion: '0.1.0', newVersion: '0.2.0' }],
    });
    assert.deepEqual(await status(ctx), { ...nothing, prepare: true });
    assert.deepEqual(ran(ctx, 'pnpm version'), ['pnpm version -r --json --dry-run']);
  });

  test('release pull request merged: publish (and then tag)', async () => {
    const ctx = fakeContext({
      version: '0.2.0',
      releases: ['v0.1.0'],
      files: { [`${DIR}/CHANGELOG.md`]: CHANGELOG_020 },
    });
    assert.deepEqual(await status(ctx), { ...nothing, publish: true });
  });

  test('no pending intents but an open release pull request: stale', async () => {
    const ctx = fakeContext({ releases: ['v0.1.0'], openPrs: [7], files: { [`${DIR}/CHANGELOG.md`]: CHANGELOG_010 } });
    assert.deepEqual(await status(ctx), { ...nothing, stale: true });
    assert.deepEqual(ran(ctx, 'gh pr list'), [
      'gh pr list --head release --base main --state open --json number,isCrossRepository',
    ]);
  });

  test('a fork pull request from a `release` branch is not the release pull request', async () => {
    const ctx = fakeContext({
      releases: ['v0.1.0'],
      openPrs: [{ number: 9, isCrossRepository: true }],
      files: { [`${DIR}/CHANGELOG.md`]: CHANGELOG_010 },
    });
    assert.deepEqual(await status(ctx), nothing);
  });

  test('everything released: nothing to do', async () => {
    const ctx = fakeContext({ releases: ['v0.1.0'], files: { [`${DIR}/CHANGELOG.md`]: CHANGELOG_010 } });
    assert.deepEqual(await status(ctx), nothing);
  });
});

describe('introducedAt', () => {
  test('the first-parent commit where the version changed to it, also after later commits', () => {
    const h = history(['later', '0.2.0'], ['merge', '0.2.0'], ['older', '0.1.0'], ['first', '0.0.0']);
    assert.equal(introducedAt(fakeContext({ version: '0.2.0', ...h }), DIR, '0.2.0'), 'merge');
    assert.equal(introducedAt(fakeContext({ version: '0.2.0', ...h }), DIR, '0.1.0'), 'older');
  });

  test('null when no commit has the version', () => {
    const h = history(['c1', '0.2.0']);
    assert.equal(introducedAt(fakeContext({ version: '0.2.0', ...h }), DIR, '0.1.0'), null);
  });
});

describe('pack', () => {
  const merged = history(['merge', '0.2.0'], ['older', '0.1.0']);

  test('before the first release: packs nothing, with a notice', async () => {
    const ctx = fakeContext({ npm: null });
    assert.deepEqual(await pack(ctx, { out: '/out' }), []);
    assert.deepEqual(ran(ctx, 'pnpm --filter'), []);
    assert.equal(ctx.written['/out/packed.json'], '[]\n');
  });

  test('on the commit that introduced the version: packs it', async () => {
    const ctx = fakeContext({ version: '0.2.0', head: 'merge', ...merged });
    await pack(ctx, { out: '/out' });
    assert.deepEqual(ran(ctx, 'pnpm --filter'), [`pnpm --filter ${PLUGIN} pack --pack-destination /out/0`]);
    assert.deepEqual(JSON.parse(ctx.written['/out/packed.json']), [
      { name: PLUGIN, version: '0.2.0', file: `0/${PLUGIN}-0.2.0.tgz` },
    ]);
  });

  test('a retry from a later commit refuses: it would publish that code as 0.2.0', async () => {
    const h = history(['later', '0.2.0'], ['merge', '0.2.0'], ['older', '0.1.0']);
    const ctx = fakeContext({ version: '0.2.0', head: 'later', ...h });
    await assert.rejects(pack(ctx, { out: '/out' }), /0\.2\.0 was introduced by merge, not by later/);
    assert.deepEqual(ran(ctx, 'pnpm --filter'), []);
    assert.equal(ctx.written['/out/packed.json'], undefined);
  });

  test('every version on npm: packs nothing', async () => {
    const ctx = fakeContext({ version: '0.2.0', npm: ['0.1.0', '0.2.0'], ...merged });
    assert.deepEqual(await pack(ctx, { out: '/out' }), []);
  });
});

describe('publish', () => {
  const packed = JSON.stringify([{ name: PLUGIN, version: '0.2.0', file: `0/${PLUGIN}-0.2.0.tgz` }]);

  test('publishes the tarballs without scripts, with provenance', async () => {
    const ctx = fakeContext({ version: '0.2.0', files: { '/out/packed.json': packed } });
    await publish(ctx, { dir: '/out' });
    assert.deepEqual(ran(ctx, 'pnpm publish'), [
      `pnpm publish /out/0/${PLUGIN}-0.2.0.tgz --ignore-scripts --no-git-checks --provenance --access public`,
    ]);
  });

  test('a re-run skips what is on npm already', async () => {
    const ctx = fakeContext({ version: '0.2.0', npm: ['0.1.0', '0.2.0'], files: { '/out/packed.json': packed } });
    await publish(ctx, { dir: '/out' });
    assert.deepEqual(ran(ctx, 'pnpm publish'), []);
  });

  test('refuses a package that is not on npm', async () => {
    const ctx = fakeContext({ npm: null, files: { '/out/packed.json': packed } });
    await assert.rejects(publish(ctx, { dir: '/out' }), /published by hand/);
    assert.deepEqual(ran(ctx, 'pnpm publish'), []);
  });

  test('nothing packed: nothing published', async () => {
    const ctx = fakeContext({ files: { '/out/packed.json': '[]' } });
    await publish(ctx, { dir: '/out' });
    assert.deepEqual(ran(ctx, 'pnpm publish'), []);
  });
});

describe('tag', () => {
  const create = (ctx) => ran(ctx, 'gh release create');

  test('the first release: its release on the tag pushed by hand', async () => {
    const ctx = fakeContext({ tags: ['v0.1.0'], files: { [`${DIR}/CHANGELOG.md`]: CHANGELOG_010 } });
    await tag(ctx);
    assert.deepEqual(create(ctx), ['gh release create v0.1.0 --title v0.1.0 --notes-file /tmp/v0.1.0.md --verify-tag']);
    assert.equal(ctx.temp['v0.1.0.md'], 'First release.\n\n- One.');
  });

  test('the first release without its tag: a warning, nothing created', async () => {
    const ctx = fakeContext({
      files: { [`${DIR}/CHANGELOG.md`]: CHANGELOG_010 },
      ...history(['c1', '0.1.0'], ['c0', '0.0.0']),
    });
    await tag(ctx);
    assert.deepEqual(create(ctx), []);
    assert.match(ctx.messages.warn[0], /0\.1\.0: the first release; push the tag v0\.1\.0/);
  });

  test('a later version: on the commit that introduced it, also when re-run after more commits', async () => {
    const ctx = fakeContext({
      version: '0.2.0',
      head: 'later',
      npm: ['0.1.0', '0.2.0'],
      releases: ['v0.1.0'],
      files: { [`${DIR}/CHANGELOG.md`]: CHANGELOG_020 },
      ...history(['later', '0.2.0'], ['merge', '0.2.0'], ['older', '0.1.0']),
    });
    await tag(ctx);
    assert.deepEqual(create(ctx), [
      'gh release create v0.2.0 --title v0.2.0 --notes-file /tmp/v0.2.0.md --target merge',
    ]);
  });

  test('several missing releases: oldest first', async () => {
    const ctx = fakeContext({
      version: '0.2.0',
      npm: ['0.1.0', '0.2.0'],
      tags: ['v0.1.0'],
      files: { [`${DIR}/CHANGELOG.md`]: CHANGELOG_020 },
      ...history(['merge', '0.2.0'], ['older', '0.1.0']),
    });
    await tag(ctx);
    assert.deepEqual(
      create(ctx).map((c) => c.split(' ')[3]),
      ['v0.1.0', 'v0.2.0'],
    );
  });

  test('only versions on npm, and not again once released', async () => {
    const ctx = fakeContext({
      version: '0.2.0',
      releases: ['v0.1.0'],
      files: { [`${DIR}/CHANGELOG.md`]: CHANGELOG_020 },
    });
    await tag(ctx);
    assert.deepEqual(create(ctx), []);
    const after = fakeContext({
      version: '0.2.0',
      npm: ['0.1.0', '0.2.0'],
      releases: ['v0.1.0', 'v0.2.0'],
      files: { [`${DIR}/CHANGELOG.md`]: CHANGELOG_020 },
    });
    await tag(after);
    assert.deepEqual(create(after), []);
  });

  test('warns when no commit introduced the version', async () => {
    const ctx = fakeContext({
      version: '0.3.0',
      npm: ['0.1.0', '0.2.0', '0.3.0'],
      releases: ['v0.1.0', 'v0.3.0'],
      files: { [`${DIR}/CHANGELOG.md`]: `## 0.3.0\n\nC\n\n${CHANGELOG_020}` },
      ...history(['c3', '0.3.0'], ['c1', '0.1.0']),
    });
    await tag(ctx);
    assert.deepEqual(create(ctx), []);
    assert.match(ctx.messages.warn[0], /0\.2\.0: no commit introduced this version/);
  });

  test('prereleases are marked', async () => {
    const ctx = fakeContext({
      version: '1.0.0-rc.1',
      npm: ['0.1.0', '1.0.0-rc.1'],
      releases: ['v0.1.0'],
      files: { [`${DIR}/CHANGELOG.md`]: `## 1.0.0-rc.1\n\nRC\n\n${CHANGELOG_010}` },
      ...history(['rc', '1.0.0-rc.1'], ['older', '0.1.0']),
    });
    await tag(ctx);
    assert.match(create(ctx)[0], /^gh release create v1\.0\.0-rc\.1 .* --target rc --prerelease$/);
  });

  test('--wait: waits until npm lists the version just published', async () => {
    const ctx = fakeContext({
      version: '0.2.0',
      npm: (n) => (n < 2 ? ['0.1.0'] : ['0.1.0', '0.2.0']),
      releases: ['v0.1.0'],
      files: { [`${DIR}/CHANGELOG.md`]: CHANGELOG_020 },
      ...history(['merge', '0.2.0'], ['older', '0.1.0']),
    });
    await tag(ctx, { wait: true });
    assert.equal(ctx.sleeps.length, 2);
    assert.deepEqual(create(ctx), [
      'gh release create v0.2.0 --title v0.2.0 --notes-file /tmp/v0.2.0.md --target merge',
    ]);
  });

  test('--wait: gives up with a warning, and the job stays green', async () => {
    const ctx = fakeContext({
      version: '0.2.0',
      releases: ['v0.1.0'],
      files: { [`${DIR}/CHANGELOG.md`]: CHANGELOG_020 },
    });
    await tag(ctx, { wait: true });
    assert.equal(ctx.sleeps.length, 40);
    assert.match(ctx.messages.warn[0], /Not on npm after 10 minutes: rsbuild-plugin-vanilla-extract@0\.2\.0/);
    assert.deepEqual(create(ctx), []);
  });
});

describe('prepare', () => {
  const bumped = { name: PLUGIN, currentVersion: '0.1.0', newVersion: '0.2.0' };
  const changelog = { [`${DIR}/CHANGELOG.md`]: CHANGELOG_020 };
  const list = 'gh pr list --head release --base main --state open --json number,isCrossRepository';

  test('before the first release: skips with a notice', async () => {
    const ctx = fakeContext({ npm: null, plan: [{ ...bumped, newVersion: '0.1.0' }] });
    await prepare(ctx);
    assert.deepEqual(ran(ctx, 'pnpm version'), []);
    assert.deepEqual(changes(ctx), []);
  });

  test('opens the release pull request and starts CI on it', async () => {
    const ctx = fakeContext({ plan: [bumped], files: changelog });
    await prepare(ctx);
    const steps = ctx.calls.filter((c) => !/^(git rev-parse --show-toplevel|pnpm ls)/.test(c));
    assert.deepEqual(steps, [
      'pnpm version -r --json --dry-run',
      'git switch -C release',
      'pnpm version -r --json',
      'pnpm run fmt',
      'git add -A',
      'git -c user.name=github-actions[bot] -c user.email=41898282+github-actions[bot]@users.noreply.github.com commit -m chore: release v0.2.0',
      'git ls-remote origin refs/heads/release',
      list,
      // An empty lease: the branch must not exist yet.
      'git push --force-with-lease=refs/heads/release: origin HEAD:refs/heads/release',
      'gh pr create --base main --head release --title chore: release v0.2.0 --body-file /tmp/release-pr.md',
      'gh workflow run ci.yml --ref release',
    ]);
    assert.match(
      ctx.temp['release-pr.md'],
      /## rsbuild-plugin-vanilla-extract 0\.2\.0\n\n### Minor Changes\n\n- Add the `foo` option\./,
    );
  });

  test('updates the open release pull request over the branch it saw', async () => {
    const ctx = fakeContext({ plan: [bumped], openPrs: [7], remote: 'old', files: changelog });
    await prepare(ctx);
    assert.deepEqual(changes(ctx), [
      'git switch -C release',
      'git fetch --depth=1 origin old',
      'git push --force-with-lease=refs/heads/release:old origin HEAD:refs/heads/release',
      'gh pr edit 7 --title chore: release v0.2.0 --body-file /tmp/release-pr.md',
      'gh workflow run ci.yml --ref release',
    ]);
  });

  test('the same content as the pushed branch: no push, no CI run', async () => {
    const ctx = fakeContext({
      plan: [bumped],
      openPrs: [7],
      remote: 'old',
      trees: { old: 't', HEAD: 't' },
      files: changelog,
    });
    await prepare(ctx);
    assert.deepEqual(ran(ctx, 'git push'), []);
    assert.deepEqual(ran(ctx, 'gh pr edit'), []);
    assert.deepEqual(ran(ctx, 'gh workflow'), []);
    assert.match(ctx.messages.log.at(-1), /#7 is up to date/);
  });

  test('the same content but no pull request: opens it without pushing', async () => {
    const ctx = fakeContext({ plan: [bumped], remote: 'old', trees: { old: 't', HEAD: 't' }, files: changelog });
    await prepare(ctx);
    assert.deepEqual(ran(ctx, 'git push'), []);
    assert.equal(ran(ctx, 'gh pr create').length, 1);
    assert.equal(ran(ctx, 'gh workflow run').length, 1);
  });

  test('a fork pull request from a `release` branch is left alone', async () => {
    const ctx = fakeContext({ plan: [bumped], openPrs: [{ number: 9, isCrossRepository: true }], files: changelog });
    await prepare(ctx);
    assert.deepEqual(ran(ctx, 'gh pr edit'), []);
    assert.equal(ran(ctx, 'gh pr create').length, 1);
  });

  test('no pending intents (or only `none` ones): nothing pushed', async () => {
    const ctx = fakeContext({ plan: [] });
    await prepare(ctx);
    assert.deepEqual(changes(ctx), []);
    assert.deepEqual(ran(ctx, 'gh '), [list]);
  });

  test('no pending intents: closes the stale release pull request and deletes its branch', async () => {
    const ctx = fakeContext({ plan: [], openPrs: [7, { number: 9, isCrossRepository: true }] });
    await prepare(ctx);
    assert.deepEqual(
      ctx.calls.filter((c) => /^(gh|git (push|switch|commit))/.test(c)),
      [
        list,
        'gh pr close 7 --comment No pending change intents on main: nothing to release.',
        'git push origin --delete release',
      ],
    );
    assert.deepEqual(ran(ctx, 'pnpm version -r --json'), ['pnpm version -r --json --dry-run']);
  });

  test('refuses while the manifest version is not on npm', async () => {
    const ctx = fakeContext({ version: '0.2.0', plan: [{ ...bumped, currentVersion: '0.2.0', newVersion: '0.2.0' }] });
    await assert.rejects(prepare(ctx), /rsbuild-plugin-vanilla-extract@0\.2\.0 not on npm/);
    assert.deepEqual(ran(ctx, 'git push'), []);
  });
});

describe('checkIntents', () => {
  const intent = (key, bump) => `---\n"${key}": ${bump}\n---\n\nSummary.\n`;
  const withIntent = (key, bump) => ({
    intentFiles: ['.changeset/calm-cats.md'],
    show: { 'head:.changeset/calm-cats.md': intent(key, bump) },
  });
  const check = async (options) => {
    const ctx = fakeContext(options);
    return { ok: await checkIntents(ctx, { base: 'base', head: 'head' }), ctx };
  };

  test('needs --base and --head', async () => {
    await assert.rejects(checkIntents(fakeContext(), {}), /--base/);
  });

  test('a src/ change without an intent fails, naming the package and the fix', async () => {
    const { ok, ctx } = await check({ diff: [`${DIR}/src/index.ts`] });
    assert.equal(ok, false);
    assert.match(ctx.messages.error[0], /rsbuild-plugin-vanilla-extract changed \(packages\/.*\/src\/\)/);
    assert.match(ctx.messages.error[0], /pnpm change --bump none/);
    assert.ok(ctx.calls.includes(`git diff --no-renames --name-only mergebase head --`));
  });

  test('a build configuration change without an intent fails', async () => {
    const { ok, ctx } = await check({ diff: [`${DIR}/rslib.config.ts`] });
    assert.equal(ok, false);
    assert.match(ctx.messages.error[0], /rslib\.config\.ts/);
  });

  test('an intent naming the package passes, `none` included', async () => {
    for (const bump of ['patch', 'none']) {
      const { ok } = await check({
        diff: [`${DIR}/src/index.ts`, '.changeset/calm-cats.md'],
        ...withIntent(PLUGIN, bump),
      });
      assert.equal(ok, true, bump);
    }
  });

  test('an intent by directory passes', async () => {
    const { ok } = await check({ diff: [`${DIR}/src/index.ts`], ...withIntent(`./${DIR}`, 'minor') });
    assert.equal(ok, true);
  });

  test('an intent for another package does not count', async () => {
    const { ok } = await check({ diff: [`${DIR}/src/index.ts`], ...withIntent('other', 'minor') });
    assert.equal(ok, false);
  });

  test('before the first release, only `none` intents', async () => {
    const none = await check({ npm: null, diff: [`${DIR}/src/index.ts`], ...withIntent(PLUGIN, 'none') });
    assert.equal(none.ok, true);
    const patch = await check({ npm: null, diff: [`${DIR}/src/index.ts`], ...withIntent(PLUGIN, 'patch') });
    assert.equal(patch.ok, false);
    assert.match(
      patch.ctx.messages.error[0],
      /calm-cats\.md: rsbuild-plugin-vanilla-extract is not on npm yet.*`patch`/,
    );
    // Also an intent that no change needs.
    const alone = await check({ npm: null, diff: ['.changeset/calm-cats.md'], ...withIntent(PLUGIN, 'minor') });
    assert.equal(alone.ok, false);
  });

  test('a dependency change needs an intent, a devDependency change (Dependabot) does not', async () => {
    const show = (before, after) => ({
      [`mergebase:${DIR}/package.json`]: manifest('0.1.0', before),
      [`head:${DIR}/package.json`]: manifest('0.1.0', after),
    });
    const dev = await check({
      diff: [`${DIR}/package.json`, 'pnpm-lock.yaml', 'pnpm-workspace.yaml'],
      show: show({ devDependencies: { a: '1.0.0' } }, { devDependencies: { a: '1.1.0' } }),
    });
    assert.equal(dev.ok, true);
    const prod = await check({
      diff: [`${DIR}/package.json`, 'pnpm-lock.yaml'],
      show: show({ dependencies: { a: '^1.0.0' } }, { dependencies: { a: '^1.1.0' } }),
    });
    assert.equal(prod.ok, false);
    assert.match(prod.ctx.messages.error[0], /"dependencies" in packages\/.*\/package\.json/);
    const publishConfig = await check({
      diff: [`${DIR}/package.json`],
      show: show({}, { publishConfig: { tag: 'next' } }),
    });
    assert.equal(publishConfig.ok, false);
  });

  test('the release pull request (version, changelog, consumed intents) passes', async () => {
    const { ok } = await check({
      diff: [`${DIR}/package.json`, `${DIR}/CHANGELOG.md`, '.changeset/calm-cats.md', '.changeset/ledger.yaml'],
      show: { [`mergebase:${DIR}/package.json`]: manifest('0.1.0'), [`head:${DIR}/package.json`]: manifest('0.2.0') },
    });
    assert.equal(ok, true);
  });

  test('a new public package needs an intent', async () => {
    const { ok } = await check({
      diff: [`${DIR}/package.json`],
      show: { [`head:${DIR}/package.json`]: manifest('0.1.0', { dependencies: { a: '1.0.0' } }) },
    });
    assert.equal(ok, false);
  });
});
