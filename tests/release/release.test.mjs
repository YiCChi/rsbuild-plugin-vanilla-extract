// scripts/release.mjs against a fake context: pnpm, npm, git and gh are canned answers,
// and every command the script runs is recorded.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import {
  changedReleaseFields,
  changelogSection,
  changelogVersions,
  checkIntents,
  packagesNeedingIntent,
  parseIntent,
  prepare,
  publish,
  releasePullRequest,
  status,
  tag,
  versionCommit,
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
 * A context whose commands answer from `options`:
 * - version: the plugin's manifest version; npm: its versions on npm (null: not published)
 * - releases: tags with a GitHub Release; tags: git tags
 * - plan: `pnpm version -r` output; openPrs: open release pull requests
 * - files: working tree files; show: `git show <rev>:<file>` contents
 * - log: first-parent commits of the plugin manifest; diff / intentFiles: `git diff` output
 */
function fakeContext(options = {}) {
  const {
    version = '0.1.0',
    npm = ['0.1.0'],
    releases = [],
    tags = [],
    plan = [],
    openPrs = [],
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
  const shown = { [`HEAD:${DIR}/package.json`]: manifest(version), ...show };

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
    if (line.startsWith('gh pr list')) return JSON.stringify(openPrs.map((number) => ({ number })));
    if (line.startsWith('git tag --list ')) return tags.includes(args[2]) ? `${args[2]}\n` : '';
    if (line.startsWith('git rev-parse ')) return `${args[1] === 'HEAD' ? 'headsha' : `sha-of-${args[1]}`}\n`;
    if (line.startsWith('git log --first-parent')) return log.join('\n');
    if (line.startsWith('git merge-base ')) return 'mergebase\n';
    if (line.startsWith('git diff ')) return (args.includes('--diff-filter=AM') ? intentFiles : diff).join('\n');
    return '';
  };

  const ctx = {
    calls,
    messages,
    outputs,
    temp,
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
      return npm;
    },
    readFile: (file) => files[file] ?? null,
    writeTemp(name, content) {
      temp[name] = content;
      return `/tmp/${name}`;
    },
    log: (m) => messages.log.push(m),
    notice: (m) => messages.notice.push(m),
    warn: (m) => messages.warn.push(m),
    error: (m) => messages.error.push(m),
    setOutput: (k, v) => (outputs[k] = v),
  };
  return ctx;
}

const ran = (ctx, prefix) => ctx.calls.filter((c) => c.startsWith(prefix));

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

  test('reports a field that is added or removed', () => {
    assert.deepEqual(changedReleaseFields({}, { optionalDependencies: { a: '1' } }), ['optionalDependencies']);
    assert.deepEqual(changedReleaseFields({ engines: { node: '>=22' } }, {}), ['engines']);
  });
});

describe('packagesNeedingIntent', () => {
  const packages = [{ name: PLUGIN, version: '0.1.0', dir: DIR }];
  const same = () => ({ before: { dependencies: { a: '1' } }, after: { dependencies: { a: '1' } } });

  test('a change in src/ needs an intent', () => {
    const r = packagesNeedingIntent(packages, [`${DIR}/src/index.ts`], same);
    assert.deepEqual(
      r.map((p) => p.reasons),
      [[`${DIR}/src/`]],
    );
  });

  test('tests, docs and other packages do not', () => {
    const changed = [`${DIR}/tests/a.test.ts`, `${DIR}/README.md`, 'tests/e2e/src/app.ts', 'packages/other/src/x.ts'];
    assert.deepEqual(packagesNeedingIntent(packages, changed, same), []);
  });

  test('a manifest change counts only in the release fields', () => {
    const dev = () => ({ before: { devDependencies: { a: '1' } }, after: { devDependencies: { a: '2' } } });
    assert.deepEqual(packagesNeedingIntent(packages, [`${DIR}/package.json`], dev), []);
    const peer = () => ({ before: { peerDependencies: { a: '^1' } }, after: { peerDependencies: { a: '^2' } } });
    assert.deepEqual(packagesNeedingIntent(packages, [`${DIR}/package.json`], peer)[0].reasons, [
      `"peerDependencies" in ${DIR}/package.json`,
    ]);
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
  test('before the first release: a notice, nothing to do', async () => {
    const ctx = fakeContext({ npm: null, plan: [{ name: PLUGIN, currentVersion: '0.1.0', newVersion: '0.1.0' }] });
    const out = await status(ctx);
    assert.deepEqual(out, { bootstrap: true, publish: false, tag: false, prepare: false, stale: false });
    assert.deepEqual(ctx.outputs, {
      bootstrap: 'true',
      publish: 'false',
      tag: 'false',
      prepare: 'false',
      stale: 'false',
    });
    assert.match(ctx.messages.notice[0], /not on npm yet/);
    assert.deepEqual(ran(ctx, 'pnpm version'), []);
  });

  test('after the first release by hand: tag it', async () => {
    const ctx = fakeContext({ files: { [`${DIR}/CHANGELOG.md`]: CHANGELOG_010 } });
    assert.deepEqual(await status(ctx), { bootstrap: false, publish: false, tag: true, prepare: false, stale: false });
  });

  test('pending intents: prepare', async () => {
    const ctx = fakeContext({
      releases: ['v0.1.0'],
      files: { [`${DIR}/CHANGELOG.md`]: CHANGELOG_010 },
      plan: [{ name: PLUGIN, currentVersion: '0.1.0', newVersion: '0.2.0' }],
    });
    assert.deepEqual(await status(ctx), { bootstrap: false, publish: false, tag: false, prepare: true, stale: false });
    assert.deepEqual(ran(ctx, 'pnpm version'), ['pnpm version -r --json --dry-run']);
  });

  test('release pull request merged: publish (and then tag)', async () => {
    const ctx = fakeContext({
      version: '0.2.0',
      releases: ['v0.1.0'],
      files: { [`${DIR}/CHANGELOG.md`]: CHANGELOG_020 },
    });
    assert.deepEqual(await status(ctx), { bootstrap: false, publish: true, tag: false, prepare: false, stale: false });
  });

  test('no pending intents but an open release pull request: stale', async () => {
    const ctx = fakeContext({ releases: ['v0.1.0'], openPrs: [7], files: { [`${DIR}/CHANGELOG.md`]: CHANGELOG_010 } });
    assert.deepEqual(await status(ctx), { bootstrap: false, publish: false, tag: false, prepare: false, stale: true });
  });

  test('everything released: nothing to do', async () => {
    const ctx = fakeContext({ releases: ['v0.1.0'], files: { [`${DIR}/CHANGELOG.md`]: CHANGELOG_010 } });
    assert.deepEqual(await status(ctx), { bootstrap: false, publish: false, tag: false, prepare: false, stale: false });
  });
});

describe('publish', () => {
  test('before the first release: skips with a notice', async () => {
    const ctx = fakeContext({ npm: null });
    await publish(ctx);
    assert.deepEqual(ran(ctx, 'pnpm publish'), []);
    assert.match(ctx.messages.notice[0], /not on npm yet/);
  });

  test('publishes the versions not on npm', async () => {
    const ctx = fakeContext({ version: '0.2.0' });
    await publish(ctx);
    assert.deepEqual(ran(ctx, 'pnpm publish'), [
      'pnpm publish -r --no-git-checks --report-summary --publish-wait-timeout 300000',
    ]);
  });

  test('does nothing when every version is on npm', async () => {
    const ctx = fakeContext({ version: '0.2.0', npm: ['0.1.0', '0.2.0'] });
    await publish(ctx);
    assert.deepEqual(ran(ctx, 'pnpm publish'), []);
  });
});

describe('tag', () => {
  test('creates the tag and release of a published version at HEAD, notes from the changelog', async () => {
    const ctx = fakeContext({ files: { [`${DIR}/CHANGELOG.md`]: CHANGELOG_010 } });
    await tag(ctx);
    assert.deepEqual(ran(ctx, 'gh release create'), [
      'gh release create v0.1.0 --title v0.1.0 --notes-file /tmp/v0.1.0.md --target headsha',
    ]);
    assert.equal(ctx.temp['v0.1.0.md'], 'First release.\n\n- One.');
  });

  test('only versions on npm, and not again once released', async () => {
    const ctx = fakeContext({
      version: '0.2.0',
      releases: ['v0.1.0'],
      files: { [`${DIR}/CHANGELOG.md`]: CHANGELOG_020 },
    });
    await tag(ctx);
    assert.deepEqual(ran(ctx, 'gh release create'), []);
    const after = fakeContext({
      version: '0.2.0',
      npm: ['0.1.0', '0.2.0'],
      releases: ['v0.1.0', 'v0.2.0'],
      files: { [`${DIR}/CHANGELOG.md`]: CHANGELOG_020 },
    });
    await tag(after);
    assert.deepEqual(ran(after, 'gh release create'), []);
  });

  test('a tag without a release: the release uses the tag', async () => {
    const ctx = fakeContext({ tags: ['v0.1.0'], files: { [`${DIR}/CHANGELOG.md`]: CHANGELOG_010 } });
    await tag(ctx);
    assert.deepEqual(ran(ctx, 'gh release create'), [
      'gh release create v0.1.0 --title v0.1.0 --notes-file /tmp/v0.1.0.md --verify-tag',
    ]);
  });

  test('several missing releases: oldest first', async () => {
    const ctx = fakeContext({
      version: '0.2.0',
      npm: ['0.1.0', '0.2.0'],
      files: { [`${DIR}/CHANGELOG.md`]: CHANGELOG_020 },
      log: ['c2'],
      show: { [`c2:${DIR}/package.json`]: manifest('0.2.0'), [`c2^:${DIR}/package.json`]: manifest('0.1.0') },
    });
    await tag(ctx);
    assert.deepEqual(
      ran(ctx, 'gh release create').map((c) => c.split(' ')[3]),
      ['v0.1.0', 'v0.2.0'],
    );
  });

  test('an older version goes on the last commit that had it', async () => {
    const ctx = fakeContext({
      version: '0.3.0',
      npm: ['0.1.0', '0.2.0', '0.3.0'],
      releases: ['v0.1.0', 'v0.3.0'],
      files: { [`${DIR}/CHANGELOG.md`]: `## 0.3.0\n\nC\n\n${CHANGELOG_020}` },
      log: ['c3', 'c2', 'c1'],
      show: {
        [`c3:${DIR}/package.json`]: manifest('0.3.0'),
        [`c3^:${DIR}/package.json`]: manifest('0.2.0'),
        [`c2:${DIR}/package.json`]: manifest('0.2.0'),
        [`c2^:${DIR}/package.json`]: manifest('0.1.0'),
      },
    });
    await tag(ctx);
    assert.deepEqual(ran(ctx, 'gh release create'), [
      'gh release create v0.2.0 --title v0.2.0 --notes-file /tmp/v0.2.0.md --target sha-of-c3^',
    ]);
  });

  test('warns when no commit has the version', async () => {
    const ctx = fakeContext({
      version: '0.2.0',
      npm: ['0.1.0', '0.2.0'],
      releases: ['v0.2.0'],
      files: { [`${DIR}/CHANGELOG.md`]: CHANGELOG_020 },
    });
    await tag(ctx);
    assert.deepEqual(ran(ctx, 'gh release create'), []);
    assert.match(ctx.messages.warn[0], /0\.1\.0: no commit/);
  });

  test('prereleases are marked', async () => {
    const ctx = fakeContext({
      version: '1.0.0-rc.1',
      npm: ['1.0.0-rc.1'],
      files: { [`${DIR}/CHANGELOG.md`]: '## 1.0.0-rc.1\n\nRC\n' },
    });
    await tag(ctx);
    assert.match(ran(ctx, 'gh release create')[0], /^gh release create v1\.0\.0-rc\.1 .* --prerelease$/);
  });
});

describe('versionCommit', () => {
  test('null when the version never was in the manifest', () => {
    const ctx = fakeContext({ version: '0.2.0', log: ['c1'], show: { [`c1:${DIR}/package.json`]: manifest('0.2.0') } });
    assert.equal(versionCommit(ctx, DIR, '0.1.0'), null);
  });
});

describe('prepare', () => {
  const bumped = { name: PLUGIN, currentVersion: '0.1.0', newVersion: '0.2.0' };

  test('before the first release: skips with a notice', async () => {
    const ctx = fakeContext({ npm: null, plan: [{ ...bumped, newVersion: '0.1.0' }] });
    await prepare(ctx);
    assert.deepEqual(ran(ctx, 'pnpm version'), []);
    assert.deepEqual(ran(ctx, 'git push'), []);
  });

  test('opens the release pull request and starts CI on it', async () => {
    const ctx = fakeContext({ plan: [bumped], files: { [`${DIR}/CHANGELOG.md`]: CHANGELOG_020 } });
    await prepare(ctx);
    const steps = ctx.calls.filter((c) => !/^(git rev-parse|pnpm ls)/.test(c));
    assert.deepEqual(steps, [
      'pnpm version -r --json --dry-run',
      'git switch -C release',
      'pnpm version -r --json',
      'pnpm run fmt',
      'git add -A',
      'git -c user.name=github-actions[bot] -c user.email=41898282+github-actions[bot]@users.noreply.github.com commit -m chore: release v0.2.0',
      'git push --force origin HEAD:refs/heads/release',
      'gh pr list --head release --base main --state open --json number',
      'gh pr create --base main --head release --title chore: release v0.2.0 --body-file /tmp/release-pr.md',
      'gh workflow run ci.yml --ref release',
    ]);
    assert.match(
      ctx.temp['release-pr.md'],
      /## rsbuild-plugin-vanilla-extract 0\.2\.0\n\n### Minor Changes\n\n- Add the `foo` option\./,
    );
  });

  test('updates the open release pull request', async () => {
    const ctx = fakeContext({ plan: [bumped], openPrs: [7], files: { [`${DIR}/CHANGELOG.md`]: CHANGELOG_020 } });
    await prepare(ctx);
    assert.deepEqual(ran(ctx, 'gh pr '), [
      'gh pr list --head release --base main --state open --json number',
      'gh pr edit 7 --title chore: release v0.2.0 --body-file /tmp/release-pr.md',
    ]);
  });

  test('no pending intents (or only `none` ones): nothing pushed', async () => {
    const ctx = fakeContext({ plan: [] });
    await prepare(ctx);
    assert.deepEqual(
      ctx.calls.filter((c) => /^git (push|switch|commit)/.test(c)),
      [],
    );
    assert.deepEqual(ran(ctx, 'gh '), ['gh pr list --head release --base main --state open --json number']);
  });

  test('no pending intents: closes the stale release pull request and deletes its branch', async () => {
    const ctx = fakeContext({ plan: [], openPrs: [7] });
    await prepare(ctx);
    assert.deepEqual(
      ctx.calls.filter((c) => /^(gh|git (push|switch|commit))/.test(c)),
      [
        'gh pr list --head release --base main --state open --json number',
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
  const check = (options) => {
    const ctx = fakeContext(options);
    return { ok: checkIntents(ctx, { base: 'base', head: 'head' }), ctx };
  };

  test('needs --base and --head', () => {
    assert.throws(() => checkIntents(fakeContext(), {}), /--base/);
  });

  test('a src/ change without an intent fails, naming the package and the fix', () => {
    const { ok, ctx } = check({ diff: [`${DIR}/src/index.ts`] });
    assert.equal(ok, false);
    assert.match(ctx.messages.error[0], /rsbuild-plugin-vanilla-extract changed \(packages\/.*\/src\/\)/);
    assert.match(ctx.messages.error[0], /pnpm change --bump none/);
    assert.ok(ctx.calls.includes(`git diff --no-renames --name-only mergebase head --`));
  });

  test('an intent naming the package passes, `none` included', () => {
    for (const bump of ['patch', 'none']) {
      const { ok } = check({
        diff: [`${DIR}/src/index.ts`, '.changeset/calm-cats.md'],
        intentFiles: ['.changeset/calm-cats.md'],
        show: { 'head:.changeset/calm-cats.md': intent(PLUGIN, bump) },
      });
      assert.equal(ok, true, bump);
    }
  });

  test('an intent by directory passes', () => {
    const { ok } = check({
      diff: [`${DIR}/src/index.ts`],
      intentFiles: ['.changeset/calm-cats.md'],
      show: { 'head:.changeset/calm-cats.md': intent(`./${DIR}`, 'minor') },
    });
    assert.equal(ok, true);
  });

  test('an intent for another package does not count', () => {
    const { ok } = check({
      diff: [`${DIR}/src/index.ts`],
      intentFiles: ['.changeset/calm-cats.md'],
      show: { 'head:.changeset/calm-cats.md': intent('other', 'minor') },
    });
    assert.equal(ok, false);
  });

  test('a dependency change needs an intent, a devDependency change (Dependabot) does not', () => {
    const show = (before, after) => ({
      [`mergebase:${DIR}/package.json`]: manifest('0.1.0', before),
      [`head:${DIR}/package.json`]: manifest('0.1.0', after),
    });
    const dev = check({
      diff: [`${DIR}/package.json`, 'pnpm-lock.yaml', 'pnpm-workspace.yaml'],
      show: show({ devDependencies: { a: '1.0.0' } }, { devDependencies: { a: '1.1.0' } }),
    });
    assert.equal(dev.ok, true);
    const prod = check({
      diff: [`${DIR}/package.json`, 'pnpm-lock.yaml'],
      show: show({ dependencies: { a: '^1.0.0' } }, { dependencies: { a: '^1.1.0' } }),
    });
    assert.equal(prod.ok, false);
    assert.match(prod.ctx.messages.error[0], /"dependencies" in packages\/.*\/package\.json/);
  });

  test('the release pull request (version, changelog, consumed intents) passes', () => {
    const { ok } = check({
      diff: [`${DIR}/package.json`, `${DIR}/CHANGELOG.md`, '.changeset/calm-cats.md', '.changeset/ledger.yaml'],
      show: { [`mergebase:${DIR}/package.json`]: manifest('0.1.0'), [`head:${DIR}/package.json`]: manifest('0.2.0') },
    });
    assert.equal(ok, true);
  });

  test('a new public package needs an intent', () => {
    const { ok } = check({
      diff: [`${DIR}/package.json`],
      show: { [`head:${DIR}/package.json`]: manifest('0.1.0', { dependencies: { a: '1.0.0' } }) },
    });
    assert.equal(ok, false);
  });
});
