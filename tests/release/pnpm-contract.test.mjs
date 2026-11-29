// The pnpm output that scripts/release.mjs reads (`pnpm ls -r --json`, `pnpm version -r
// --json`, the changelog it writes, the tarball of `pnpm pack`), from the real pnpm in a
// temporary workspace, against a local registry stub.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';

import { changelogSection, createContext, pack, publicPackages, releasePlan } from '../../scripts/release.mjs';

const NAME = 'release-contract-pub';
let dir;
let server;
let ctx;

const GIT_ENV = {
  GIT_AUTHOR_NAME: 'test',
  GIT_AUTHOR_EMAIL: 'test@example.com',
  GIT_COMMITTER_NAME: 'test',
  GIT_COMMITTER_EMAIL: 'test@example.com',
};
const git = (...args) => {
  const r = spawnSync('git', args, { cwd: dir, encoding: 'utf8', env: { ...process.env, ...GIT_ENV } });
  assert.equal(r.status, 0, r.stderr);
};
const write = (file, content) => {
  fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
  fs.writeFileSync(path.join(dir, file), content);
};

// The registry runs in a child process: the script's pnpm calls block this one. It serves
// a packument with the versions in REGISTRY_FILE for NAME, and 404 for anything else.
const REGISTRY = `
const fs = require('node:fs');
const http = require('node:http');
const server = http.createServer((req, res) => {
  const name = decodeURIComponent(req.url.slice(1).split('?')[0]);
  const list = JSON.parse(fs.readFileSync(process.env.REGISTRY_FILE, 'utf8'));
  if (name !== process.env.NAME || !list.length) {
    res.writeHead(404, { 'content-type': 'application/json' });
    return res.end('{"error":"Not found"}');
  }
  const versions = Object.fromEntries(list.map((v) => [v, { name, version: v, dist: { tarball: 'http://localhost/' + v + '.tgz' } }]));
  res.writeHead(200, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ name, 'dist-tags': { latest: list.at(-1) }, versions }));
});
server.listen(0, '127.0.0.1', () => console.log(server.address().port));
`;

const setRegistry = (versions) => fs.writeFileSync(path.join(registryDir, 'versions.json'), JSON.stringify(versions));
let registryDir;

before(async () => {
  registryDir = fs.mkdtempSync(path.join(os.tmpdir(), 'release-contract-registry-'));
  setRegistry([]);
  server = spawn(process.execPath, ['-e', REGISTRY], {
    env: { ...process.env, NAME, REGISTRY_FILE: path.join(registryDir, 'versions.json') },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const port = await new Promise((resolve, reject) => {
    server.stdout.once('data', (d) => resolve(Number(String(d).trim())));
    server.once('exit', (code) => reject(new Error(`registry exited with ${code}`)));
  });

  dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'release-contract-')));
  write('package.json', JSON.stringify({ name: 'root', private: true }));
  write(
    'pnpm-workspace.yaml',
    'packages:\n  - packages/*\n  - tests/*\nversioning:\n  changelog:\n    storage: repository\n',
  );
  write('packages/pub/package.json', JSON.stringify({ name: NAME, version: '1.0.0', files: ['index.js'] }, null, 2));
  write('packages/pub/index.js', 'export default 1;\n');
  write('packages/pub/CHANGELOG.md', '# Changelog\n\n## 1.0.0\n\nFirst release.\n');
  write('tests/priv/package.json', JSON.stringify({ name: 'release-contract-priv', private: true }));
  git('init', '-q', '-b', 'main');
  git('add', '-A');
  git('commit', '-qm', 'init');

  const env = { ...process.env, ...GIT_ENV, PNPM_CONFIG_REGISTRY: `http://127.0.0.1:${port}/` };
  ctx = createContext({ cwd: dir, env });
});

after(() => {
  server?.kill();
  for (const d of [dir, registryDir]) if (d) fs.rmSync(d, { recursive: true, force: true });
});

describe('pnpm 12 output', () => {
  // The pnpm that runs the script (`npm_execpath`, set by `pnpm test`) is the repository's.
  // Without `packageManager` in the temporary workspace, it does not switch versions.
  test('runs with the pnpm of `packageManager`', () => {
    const { packageManager } = JSON.parse(fs.readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
    const version = ctx.run('pnpm', ['--version']).trim();
    assert.equal(`pnpm@${version}`, packageManager, 'run the tests with `pnpm test`');
  });

  test('`pnpm ls -r --json`: the public packages, with their directory', () => {
    assert.deepEqual(publicPackages(ctx), [{ name: NAME, version: '1.0.0', dir: 'packages/pub' }]);
  });

  test('the registry: versions, or null when the package is not there', async () => {
    setRegistry([]);
    assert.equal(await ctx.fetchVersions(NAME), null);
    setRegistry(['0.9.0', '1.0.0']);
    assert.deepEqual(await ctx.fetchVersions(NAME), ['0.9.0', '1.0.0']);
  });

  test('`pnpm pack`: one tarball per package, listed in packed.json', async () => {
    setRegistry(['0.9.0']);
    const out = path.join(dir, '.out');
    const packed = await pack(ctx, { out });
    assert.deepEqual(packed, [{ name: NAME, version: '1.0.0', file: `0/${NAME}-1.0.0.tgz` }]);
    assert.ok(fs.existsSync(path.join(out, packed[0].file)));
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(out, 'packed.json'), 'utf8')), packed);
    fs.rmSync(out, { recursive: true });
  });

  test('`pnpm version -r --json`: the plan, then the bump and its changelog section', () => {
    setRegistry(['1.0.0']);
    write('.changeset/contract-intent.md', `---\n"${NAME}": minor\n---\n\nAdd a thing.\n`);
    git('add', '-A');
    git('commit', '-qm', 'intent');
    const packages = publicPackages(ctx);
    const expected = [{ name: NAME, currentVersion: '1.0.0', newVersion: '1.1.0' }];
    assert.deepEqual(releasePlan(ctx, packages), expected);
    assert.deepEqual(releasePlan(ctx, packages, { dryRun: false }), expected);
    const changelog = fs.readFileSync(path.join(dir, 'packages/pub/CHANGELOG.md'), 'utf8');
    assert.equal(changelogSection(changelog, '1.1.0'), '### Minor Changes\n\n- Add a thing.');
    assert.equal(changelogSection(changelog, '1.0.0'), 'First release.');
    assert.ok(changelog.indexOf('## 1.1.0') < changelog.indexOf('## 1.0.0'));
  });
});
