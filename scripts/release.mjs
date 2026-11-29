// The release pipeline (.github/workflows/release.yml) and the change intent check of
// pull requests (.github/workflows/ci.yml), with pnpm's release management: intents in
// `.changeset/*.md` (`pnpm change`), applied by `pnpm version -r`. CONTRIBUTING.md
// describes the flow.
//
//   node scripts/release.mjs status              what the release workflow has to do (job outputs)
//   node scripts/release.mjs pack --out <dir>    pack the versions that are not on npm yet (no OIDC token)
//   node scripts/release.mjs publish --dir <dir> publish those tarballs, with provenance
//   node scripts/release.mjs tag [--wait]        tag and create a GitHub Release for published versions
//   node scripts/release.mjs prepare             apply the intents on the release branch, open or update its PR
//   node scripts/release.mjs check-intents --base <rev> --head <rev>
//                                                fail when a public package changed without an intent
//
// Every command reads npm, git, pnpm and gh through a context object, so that the tests
// (tests/release) run them against fakes.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { pnpmCommand, quote } from './pnpm.mjs';

export const RELEASE_BRANCH = 'release';
export const BASE_BRANCH = 'main';
const BOT_NAME = 'github-actions[bot]';
const BOT_EMAIL = '41898282+github-actions[bot]@users.noreply.github.com';
// A GitHub pull request body is limited to 65536 characters.
const MAX_BODY = 60000;
// `tag --wait`: how long a version just published may take to show up on npm.
const WAIT_MS = 10 * 60_000;
const WAIT_STEP_MS = 15_000;
// The list of tarballs that `pack` writes and `publish` reads.
const PACKED = 'packed.json';

// Manifest fields that change what users of a package install or load. devDependencies
// and scripts are not among them.
export const RELEASE_FIELDS = [
  'dependencies',
  'optionalDependencies',
  'peerDependencies',
  'peerDependenciesMeta',
  'engines',
  'exports',
  'imports',
  'main',
  'types',
  'type',
  'bin',
  'files',
  'sideEffects',
  'publishConfig',
];

// Files of a package that its build reads: a change to them changes `dist/`.
export const BUILD_INPUTS = [/^src\//, /^rslib\.config\.[cm]?[jt]s$/, /^tsconfig\.build\.json$/];

// ---------------------------------------------------------------------------------------
// Pure helpers

/** The packages a change intent names, as `{ name or ./dir: bump }`, from its front matter. */
export function parseIntent(text) {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  if (lines[0].trim() !== '---') return {};
  const end = lines.indexOf('---', 1);
  if (end === -1) return {};
  const result = {};
  for (const line of lines.slice(1, end)) {
    const m = /^\s*(["']?)(.+?)\1\s*:\s*([a-z]+)\s*$/.exec(line);
    if (m) result[m[2]] = m[3];
  }
  return result;
}

/** The section of `version` in a changelog (without its heading), or null. */
export function changelogSection(changelog, version) {
  const lines = changelog.replace(/\r\n/g, '\n').split('\n');
  const escaped = version.replace(/[.+]/g, '\\$&');
  const heading = new RegExp(`^##\\s+\\[?v?${escaped}\\]?(?:\\s|$)`);
  const start = lines.findIndex((l) => heading.test(l));
  if (start === -1) return null;
  let end = lines.findIndex((l, i) => i > start && /^##\s/.test(l));
  if (end === -1) end = lines.length;
  return lines
    .slice(start + 1, end)
    .join('\n')
    .trim();
}

/** The versions that have a `## <version>` section in a changelog. */
export function changelogVersions(changelog) {
  return [...changelog.matchAll(/^##\s+\[?v?(\d+\.\d+\.\d+(?:-[\w.]+)?)\]?(?:\s|$)/gm)].map((m) => m[1]);
}

/** The release fields (RELEASE_FIELDS) whose value differs between two manifests. */
export function changedReleaseFields(before, after) {
  const canonical = (v) =>
    JSON.stringify(v, (_, x) =>
      x && typeof x === 'object' && !Array.isArray(x)
        ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1)))
        : x,
    );
  return RELEASE_FIELDS.filter((f) => canonical(before?.[f]) !== canonical(after?.[f]));
}

/** Tag of a release: `v<version>` with one public package, `<name>@<version>` with more. */
export const tagName = (pkg, packages) => (packages.length === 1 ? `v${pkg.version}` : `${pkg.name}@${pkg.version}`);

/**
 * The public packages that a diff changes in a way users see (a build input, BUILD_INPUTS,
 * or a field of RELEASE_FIELDS), each with the reasons. `manifests(file)` returns the
 * manifest before and after the change.
 */
export function packagesNeedingIntent(packages, changedFiles, manifests) {
  const result = [];
  for (const pkg of packages) {
    const reasons = [];
    const own = changedFiles.filter((f) => f.startsWith(`${pkg.dir}/`)).map((f) => f.slice(pkg.dir.length + 1));
    for (const input of BUILD_INPUTS) {
      const hit = own.find((f) => input.test(f));
      if (hit) reasons.push(`${pkg.dir}/${hit.startsWith('src/') ? 'src/' : hit}`);
    }
    const manifest = `${pkg.dir}/package.json`;
    if (changedFiles.includes(manifest)) {
      const { before, after } = manifests(manifest);
      reasons.push(...changedReleaseFields(before, after).map((f) => `"${f}" in ${manifest}`));
    }
    if (reasons.length) result.push({ ...pkg, reasons });
  }
  return result;
}

/** The pull request for a release: title and body (the new changelog sections). */
export function releasePullRequest(bumps, packages) {
  const title =
    bumps.length === 1
      ? `chore: release ${tagName({ name: bumps[0].name, version: bumps[0].newVersion }, packages)}`
      : `chore: release ${bumps.map((b) => `${b.name}@${b.newVersion}`).join(', ')}`;
  const sections = bumps.map((b) => `## ${b.name} ${b.newVersion}\n\n${b.notes ?? '_No changelog section._'}`);
  let body = [
    `This pull request was opened by the release workflow. Merging it publishes the versions below to npm.`,
    ...sections,
  ].join('\n\n');
  if (body.length > MAX_BODY) body = `${body.slice(0, MAX_BODY)}\n\n_Truncated: see the CHANGELOG.md files._`;
  return { title, body };
}

// ---------------------------------------------------------------------------------------
// Reading the workspace, npm, git and GitHub through the context

const json = (text) => JSON.parse(text);

/** The public packages of the workspace: `{ name, version, dir }`, `dir` relative to the root. */
export function publicPackages(ctx) {
  const root = ctx.run('git', ['rev-parse', '--show-toplevel']).trim();
  return json(ctx.run('pnpm', ['ls', '-r', '--depth', '-1', '--json']))
    .filter((p) => !p.private && p.name && p.version)
    .map((p) => ({
      name: p.name,
      version: p.version,
      dir: path.relative(root, p.path).split(path.sep).join('/'),
    }));
}

/** The pending release plan of the public packages (`pnpm version -r --dry-run`). */
export function releasePlan(ctx, packages, { dryRun = true } = {}) {
  const args = ['version', '-r', '--json', ...(dryRun ? ['--dry-run'] : [])];
  const names = new Set(packages.map((p) => p.name));
  return json(ctx.run('pnpm', args) || '[]').filter((b) => names.has(b.name));
}

/** The versions of each package on npm (`null`: never published). */
async function npmVersions(ctx, packages) {
  return Promise.all(packages.map(async (p) => ({ ...p, published: await ctx.fetchVersions(p.name) })));
}

const fileAt = (ctx, rev, file) => {
  const r = ctx.run('git', ['show', `${rev}:${file}`], { allowFailure: true });
  return r.status === 0 ? r.stdout : null;
};

const versionAt = (ctx, rev, dir) => {
  const text = fileAt(ctx, rev, `${dir}/package.json`);
  try {
    return text === null ? null : json(text).version;
  } catch {
    return null;
  }
};

const headCommit = (ctx) => ctx.run('git', ['rev-parse', 'HEAD']).trim();

/**
 * The commit that introduced `version` in `dir/package.json`: the newest first-parent
 * commit of HEAD where the manifest version changed to it (the merge of the release pull
 * request). null when no commit has the version.
 */
export function introducedAt(ctx, dir, version) {
  const log = ctx.run('git', ['log', '--first-parent', '--format=%H', 'HEAD', '--', `${dir}/package.json`]);
  for (const commit of log.split('\n').filter(Boolean)) {
    if (versionAt(ctx, commit, dir) === version && versionAt(ctx, `${commit}^`, dir) !== version) return commit;
  }
  return null;
}

/** Compare two versions `x.y.z[-pre]` (a prerelease sorts before its release). */
export function compareVersions(a, b) {
  const parse = (v) => {
    const [core, pre] = v.split('-', 2);
    return { core: core.split('.').map(Number), pre };
  };
  const x = parse(a);
  const y = parse(b);
  for (let i = 0; i < 3; i++) if (x.core[i] !== y.core[i]) return x.core[i] - y.core[i];
  if (x.pre === y.pre) return 0;
  if (x.pre === undefined) return 1;
  if (y.pre === undefined) return -1;
  return x.pre < y.pre ? -1 : 1;
}

const releaseTags = (ctx) =>
  new Set(json(ctx.run('gh', ['release', 'list', '--limit', '1000', '--json', 'tagName'])).map((r) => r.tagName));

/**
 * The published versions without a GitHub Release, oldest first: the versions on npm that
 * have a section in the package's CHANGELOG.md (older ones are not this repository's to tag).
 */
function untaggedVersions(ctx, packages) {
  const existing = releaseTags(ctx);
  const result = [];
  for (const pkg of packages) {
    const changelog = ctx.readFile(`${pkg.dir}/CHANGELOG.md`) ?? '';
    for (const version of changelogVersions(changelog).reverse()) {
      if (!pkg.published.includes(version)) continue;
      const tag = tagName({ ...pkg, version }, packages);
      if (!existing.has(tag)) result.push({ ...pkg, version, tag, notes: changelogSection(changelog, version) });
    }
  }
  return result;
}

/**
 * The numbers of the open release pull requests: from the release branch of this
 * repository. `--head` matches the branch name only, so a fork's `release` branch would
 * match too.
 */
const openReleasePullRequests = (ctx) =>
  json(
    ctx.run('gh', [
      'pr',
      'list',
      '--head',
      RELEASE_BRANCH,
      '--base',
      BASE_BRANCH,
      '--state',
      'open',
      '--json',
      'number,isCrossRepository',
    ]),
  )
    .filter((pr) => pr.isCrossRepository === false)
    .map((pr) => pr.number);

const bootstrapNotice = (ctx, unpublished) =>
  ctx.notice(
    `${unpublished.map((p) => p.name).join(', ')} not on npm yet: the first release is published by hand ` +
      `(CONTRIBUTING.md, "Publishing by hand"). Nothing to do.`,
  );

// ---------------------------------------------------------------------------------------
// Commands

/**
 * Job outputs of the release workflow (`status`): `bootstrap`, `publish`, `tag`, `prepare`,
 * and `stale` (no pending intents, but a release pull request is open).
 */
export const STATUS_OUTPUTS = ['bootstrap', 'publish', 'tag', 'prepare', 'stale'];

export async function status(ctx) {
  const packages = await npmVersions(ctx, publicPackages(ctx));
  const unpublished = packages.filter((p) => p.published === null);
  const out = Object.fromEntries(STATUS_OUTPUTS.map((k) => [k, false]));
  out.bootstrap = unpublished.length > 0;
  if (out.bootstrap) {
    bootstrapNotice(ctx, unpublished);
  } else {
    const toPublish = packages.filter((p) => !p.published.includes(p.version));
    const toTag = untaggedVersions(ctx, packages);
    const plan = releasePlan(ctx, packages);
    out.publish = toPublish.length > 0;
    out.tag = toTag.length > 0;
    out.prepare = plan.length > 0;
    out.stale = !out.prepare && openReleasePullRequests(ctx).length > 0;
    ctx.log(`To publish: ${toPublish.map((p) => `${p.name}@${p.version}`).join(', ') || 'none'}`);
    ctx.log(`To tag: ${toTag.map((t) => t.tag).join(', ') || 'none'}`);
    ctx.log(
      `Release plan: ${plan.map((b) => `${b.name} ${b.currentVersion} -> ${b.newVersion}`).join(', ') || 'none'}`,
    );
  }
  for (const [k, v] of Object.entries(out)) ctx.setOutput(k, String(v));
  return out;
}

/**
 * Pack the manifest versions that are not on npm into `out` (and list them in
 * `out/packed.json`), in a job without an OIDC token. Refuses when HEAD is not the commit
 * that introduced a version: a run for a later commit would publish that later code under
 * the version.
 */
export async function pack(ctx, { out }) {
  if (!out) throw new Error('pack needs --out <dir>');
  const packages = await npmVersions(ctx, publicPackages(ctx));
  const unpublished = packages.filter((p) => p.published === null);
  const packed = [];
  if (unpublished.length) {
    bootstrapNotice(ctx, unpublished);
  } else {
    const head = headCommit(ctx);
    const toPublish = packages.filter((p) => !p.published.includes(p.version));
    const wrong = toPublish
      .map((p) => ({ ...p, intro: introducedAt(ctx, p.dir, p.version) }))
      .filter((p) => p.intro !== head);
    if (wrong.length) {
      throw new Error(
        wrong
          .map(
            (p) =>
              `${p.name}@${p.version} was introduced by ${p.intro ?? 'no commit'}, not by ${head}: publishing ` +
              `here would release later commits under that version. Re-run the Release run of that commit, or ` +
              `publish it from that commit by hand (CONTRIBUTING.md, "When publishing fails").`,
          )
          .join('\n'),
      );
    }
    for (const [i, p] of toPublish.entries()) {
      const dir = path.join(out, String(i));
      ctx.run('pnpm', ['--filter', p.name, 'pack', '--pack-destination', dir], { stdio: 'inherit' });
      const tarballs = ctx.listDir(dir).filter((f) => f.endsWith('.tgz'));
      if (tarballs.length !== 1) throw new Error(`expected one tarball in ${dir}, found ${tarballs.length}`);
      packed.push({ name: p.name, version: p.version, file: `${i}/${tarballs[0]}` });
    }
  }
  ctx.writeFile(path.join(out, PACKED), `${JSON.stringify(packed, null, 2)}\n`);
  ctx.log(`Packed: ${packed.map((p) => `${p.name}@${p.version}`).join(', ') || 'none'}`);
  return packed;
}

/**
 * Publish the tarballs that `pack` wrote to `dir`: without lifecycle scripts (nothing is
 * built in the job that holds the OIDC token), with provenance (a publish that cannot
 * attest fails). A version that is on npm already is skipped, so a re-run is safe.
 */
export async function publish(ctx, { dir }) {
  if (!dir) throw new Error('publish needs --dir <dir>');
  const packed = json(ctx.readFile(path.join(dir, PACKED)) ?? '[]');
  for (const p of packed) {
    const published = await ctx.fetchVersions(p.name);
    if (published === null) throw new Error(`${p.name} is not on npm: the first release is published by hand.`);
    if (published.includes(p.version)) {
      ctx.log(`${p.name}@${p.version} is on npm already.`);
      continue;
    }
    ctx.run(
      'pnpm',
      ['publish', path.join(dir, p.file), '--ignore-scripts', '--no-git-checks', '--provenance', '--access', 'public'],
      { stdio: 'inherit' },
    );
  }
  if (!packed.length) ctx.log('Nothing to publish.');
}

/**
 * Tag and create a GitHub Release, with the changelog section, for every published version
 * without one. The tag goes on the commit that introduced the version; an existing tag is
 * used as it is, and the first release needs one. `wait`: first wait until npm lists the
 * manifest versions (just published).
 */
export async function tag(ctx, { wait = false } = {}) {
  let packages = await npmVersions(ctx, publicPackages(ctx));
  const unpublished = packages.filter((p) => p.published === null);
  if (unpublished.length) return bootstrapNotice(ctx, unpublished);
  for (let waited = 0; wait; waited += WAIT_STEP_MS) {
    const missing = packages.filter((p) => !p.published.includes(p.version));
    if (!missing.length) break;
    if (waited >= WAIT_MS) {
      const list = missing.map((p) => `${p.name}@${p.version}`).join(', ');
      ctx.warn(`Not on npm after ${WAIT_MS / 60_000} minutes: ${list}. The next run tags it.`);
      break;
    }
    await ctx.sleep(WAIT_STEP_MS);
    packages = await npmVersions(ctx, packages);
  }
  const todo = untaggedVersions(ctx, packages);
  if (!todo.length) return ctx.log('Every published version has a GitHub Release.');
  for (const t of todo) {
    const tagged = ctx.run('git', ['tag', '--list', t.tag]).trim() === t.tag;
    // The first version on npm was published by hand, from a commit only its tag records.
    const first = t.published.every((v) => compareVersions(t.version, v) <= 0);
    const target = tagged || first ? null : introducedAt(ctx, t.dir, t.version);
    if (!tagged && !target) {
      ctx.warn(
        `${t.name}@${t.version}: ${first ? 'the first release' : 'no commit introduced this version'}; push the ` +
          `tag ${t.tag} for the commit it was published from, the next run creates the release ` +
          `(CONTRIBUTING.md, "Publishing by hand").`,
      );
      continue;
    }
    const notes = ctx.writeTemp(`${t.tag}.md`, t.notes ?? `See ${t.dir}/CHANGELOG.md.`);
    const args = ['release', 'create', t.tag, '--title', t.tag, '--notes-file', notes];
    args.push(...(tagged ? ['--verify-tag'] : ['--target', target]));
    if (t.version.includes('-')) args.push('--prerelease');
    ctx.run('gh', args, { stdio: 'inherit' });
    ctx.log(`Created ${t.tag}${tagged ? '' : ` at ${target}`}`);
  }
}

/**
 * Apply the pending intents on the release branch (reset to the checked out commit of
 * `main`), push it, open or update its pull request, and start CI on it: pull requests
 * and pushes made with the workflow's token do not trigger workflows, a dispatch does.
 * When the pushed branch has the same content already, nothing is pushed or started.
 * Without pending intents, close the release pull request and delete the branch.
 */
export async function prepare(ctx) {
  const packages = await npmVersions(ctx, publicPackages(ctx));
  const unpublished = packages.filter((p) => p.published === null);
  if (unpublished.length) return bootstrapNotice(ctx, unpublished);

  if (!releasePlan(ctx, packages).length) return closeReleasePullRequest(ctx);
  ctx.run('git', ['switch', '-C', RELEASE_BRANCH]);
  const bumps = releasePlan(ctx, packages, { dryRun: false });
  // A version that is not on npm takes the intents in (pnpm releases it as it is): it
  // has to be published first, or its changelog gets a second section.
  const unreleased = bumps.filter((b) => b.newVersion === b.currentVersion);
  if (unreleased.length) {
    throw new Error(
      `${unreleased.map((b) => `${b.name}@${b.currentVersion}`).join(', ')} not on npm: publish it before preparing the next release.`,
    );
  }
  // The changelogs as pnpm writes them, in the repository's format.
  ctx.run('pnpm', ['run', 'fmt'], { stdio: 'inherit' });

  for (const b of bumps) {
    const pkg = packages.find((p) => p.name === b.name);
    b.notes = changelogSection(ctx.readFile(`${pkg.dir}/CHANGELOG.md`) ?? '', b.newVersion);
  }
  const { title, body } = releasePullRequest(bumps, packages);

  ctx.run('git', ['add', '-A']);
  ctx.run('git', ['-c', `user.name=${BOT_NAME}`, '-c', `user.email=${BOT_EMAIL}`, 'commit', '-m', title]);

  const remote = ctx.run('git', ['ls-remote', 'origin', `refs/heads/${RELEASE_BRANCH}`]).split(/\s/)[0] ?? '';
  let unchanged = false;
  if (remote) {
    ctx.run('git', ['fetch', '--depth=1', 'origin', remote]);
    const tree = (rev) => ctx.run('git', ['rev-parse', `${rev}^{tree}`]).trim();
    unchanged = tree(remote) === tree('HEAD');
  }
  const open = openReleasePullRequests(ctx);
  if (unchanged && open.length) return ctx.log(`#${open[0]} is up to date: ${title}`);
  if (!unchanged) {
    // Only over the branch as this run saw it.
    const lease = `--force-with-lease=refs/heads/${RELEASE_BRANCH}:${remote}`;
    ctx.run('git', ['push', lease, 'origin', `HEAD:refs/heads/${RELEASE_BRANCH}`], { stdio: 'inherit' });
  }

  const bodyFile = ctx.writeTemp('release-pr.md', body);
  if (open.length) {
    ctx.run('gh', ['pr', 'edit', String(open[0]), '--title', title, '--body-file', bodyFile], {
      stdio: 'inherit',
    });
  } else {
    ctx.run(
      'gh',
      ['pr', 'create', '--base', BASE_BRANCH, '--head', RELEASE_BRANCH, '--title', title, '--body-file', bodyFile],
      { stdio: 'inherit' },
    );
  }
  ctx.run('gh', ['workflow', 'run', 'ci.yml', '--ref', RELEASE_BRANCH], { stdio: 'inherit' });
  ctx.log(title);
}

/** Close the open release pull request (stale: its intents are gone) and delete its branch. */
function closeReleasePullRequest(ctx) {
  const open = openReleasePullRequests(ctx);
  if (!open.length) return ctx.log('No pending change intents.');
  for (const number of open) {
    ctx.run(
      'gh',
      ['pr', 'close', String(number), '--comment', 'No pending change intents on main: nothing to release.'],
      { stdio: 'inherit' },
    );
  }
  ctx.run('git', ['push', 'origin', '--delete', RELEASE_BRANCH], { allowFailure: true, stdio: 'inherit' });
  ctx.log(`Closed #${open.join(', #')}: no pending change intents.`);
}

/**
 * Fail when the diff from the merge base of `base` and `head` to `head` changes a public
 * package (a build input or a RELEASE_FIELDS field) without a change intent that names it.
 * An intent with `none` counts: it records that the change needs no release. While a
 * package is not on npm, only `none` intents may name it: pnpm would fold the others into
 * the first release, which is published by hand as it is.
 */
export async function checkIntents(ctx, { base, head }) {
  if (!base || !head) throw new Error('check-intents needs --base <rev> and --head <rev>');
  const mergeBase = ctx.run('git', ['merge-base', base, head]).trim();
  const diff = (options = [], paths = []) =>
    ctx
      .run('git', ['diff', '--no-renames', '--name-only', ...options, mergeBase, head, '--', ...paths])
      .split('\n')
      .filter(Boolean);
  const changed = diff();
  const packages = await npmVersions(ctx, publicPackages(ctx));
  const manifests = (file) => {
    const read = (rev) => {
      const text = fileAt(ctx, rev, file);
      return text === null ? undefined : json(text);
    };
    return { before: read(mergeBase), after: read(head) };
  };

  const named = new Map();
  const intents = diff(['--diff-filter=AM'], ['.changeset/*.md']).filter((f) => !/\/README\.md$/i.test(f));
  for (const file of intents) {
    for (const [key, bump] of Object.entries(parseIntent(fileAt(ctx, head, file) ?? ''))) {
      const name = key.startsWith('./') ? (packages.find((p) => `./${p.dir}` === key)?.name ?? key) : key;
      named.set(name, [...(named.get(name) ?? []), { file, bump }]);
    }
  }

  let ok = true;
  for (const p of packages.filter((x) => x.published === null)) {
    for (const { file, bump } of named.get(p.name) ?? []) {
      if (bump === 'none') continue;
      ok = false;
      ctx.error(
        `${file}: ${p.name} is not on npm yet, so its intents can only be \`none\` until the first release ` +
          `(CONTRIBUTING.md, "Change intents"); this one is \`${bump}\`.`,
      );
    }
  }

  const needing = packagesNeedingIntent(packages, changed, manifests);
  if (!needing.length) ctx.log('No public package changed in a way that needs a change intent.');
  for (const p of needing) {
    if (named.has(p.name)) {
      ctx.log(`${p.name}: change intent found.`);
      continue;
    }
    ok = false;
    ctx.error(
      `${p.name} changed (${p.reasons.join(', ')}) but no change intent in .changeset/ names it. ` +
        `Run \`pnpm change\` and commit the file it writes; for a change that needs no release, ` +
        `\`pnpm change --bump none --summary "<why>" ${p.name}\`.`,
    );
  }
  return ok;
}

// ---------------------------------------------------------------------------------------
// The real context

export function createContext({ cwd = process.cwd(), env = process.env } = {}) {
  const registry = (env.PNPM_CONFIG_REGISTRY || env.npm_config_registry || 'https://registry.npmjs.org/').replace(
    /\/?$/,
    '/',
  );
  let tmp;
  const github = (line) => (env.GITHUB_ACTIONS ? line : line.replace(/^::(\w+)::/, '$1: '));
  return {
    run(cmd, args, { allowFailure = false, stdio = 'pipe' } = {}) {
      let file = cmd;
      let argv = args;
      let shell = false;
      if (cmd === 'pnpm') {
        const c = pnpmCommand();
        file = c.file;
        argv = [...c.args, ...args];
        shell = c.shell ?? false;
      }
      const options = { cwd, encoding: 'utf8', stdio: stdio === 'inherit' ? 'inherit' : 'pipe', env };
      const r = shell
        ? spawnSync([file, ...argv].map(quote).join(' '), { ...options, shell: true })
        : spawnSync(file, argv, options);
      if (r.error) throw r.error;
      if (r.status !== 0 && !allowFailure) {
        throw new Error(`${cmd} ${args.join(' ')} failed with exit code ${r.status}\n${r.stderr ?? ''}`);
      }
      return allowFailure ? { status: r.status, stdout: r.stdout ?? '' } : (r.stdout ?? '');
    },
    async fetchVersions(name) {
      const res = await fetch(`${registry}${name.replace('/', '%2f')}`, {
        headers: { accept: 'application/json', 'cache-control': 'no-cache' },
      });
      if (res.status === 404) return null;
      if (!res.ok) throw new Error(`GET ${registry}${name}: ${res.status} ${res.statusText}`);
      return Object.keys((await res.json()).versions ?? {});
    },
    readFile(file) {
      const abs = path.resolve(cwd, file);
      return fs.existsSync(abs) ? fs.readFileSync(abs, 'utf8') : null;
    },
    writeFile(file, content) {
      const abs = path.resolve(cwd, file);
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, content);
    },
    listDir(dir) {
      const abs = path.resolve(cwd, dir);
      return fs.existsSync(abs) ? fs.readdirSync(abs) : [];
    },
    writeTemp(name, content) {
      tmp ??= fs.mkdtempSync(path.join(env.RUNNER_TEMP || os.tmpdir(), 'release-'));
      const file = path.join(tmp, name.replace(/[^\w.@-]/g, '_'));
      fs.writeFileSync(file, content);
      return file;
    },
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    log: (msg) => console.log(msg),
    notice: (msg) => console.log(github(`::notice::${msg}`)),
    warn: (msg) => console.log(github(`::warning::${msg}`)),
    error: (msg) => console.log(github(`::error::${msg}`)),
    setOutput(name, value) {
      if (env.GITHUB_OUTPUT) fs.appendFileSync(env.GITHUB_OUTPUT, `${name}=${value}\n`);
      else console.log(`${name}=${value}`);
    },
  };
}

function option(argv, name) {
  const i = argv.indexOf(name);
  return i === -1 ? undefined : argv[i + 1];
}

const absolute = (dir) => dir && path.resolve(dir);

/** The commands of `node scripts/release.mjs <command>`. */
export const COMMANDS = {
  status: async (ctx) => void (await status(ctx)),
  pack: async (ctx, argv) => void (await pack(ctx, { out: absolute(option(argv, '--out')) })),
  publish: (ctx, argv) => publish(ctx, { dir: absolute(option(argv, '--dir')) }),
  tag: (ctx, argv) => tag(ctx, { wait: argv.includes('--wait') }),
  prepare: (ctx) => prepare(ctx),
  'check-intents': async (ctx, argv) => {
    if (!(await checkIntents(ctx, { base: option(argv, '--base'), head: option(argv, '--head') }))) {
      process.exitCode = 1;
    }
  },
};

async function main(argv) {
  const [command] = argv;
  if (!Object.hasOwn(COMMANDS, command)) {
    throw new Error(`usage: node scripts/release.mjs <${Object.keys(COMMANDS).join('|')}>`);
  }
  const ctx = createContext({ cwd: path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..') });
  await COMMANDS[command](ctx, argv);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  await main(process.argv.slice(2));
}
