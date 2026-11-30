// Path helpers that behave the same on POSIX and Windows. Each takes the `path`
// implementation as its last argument (default: the platform's), so tests can run
// the Windows branches with `path.win32` on any OS.
import fs from 'node:fs';
import path from 'node:path';

export type PathApi = Pick<typeof path, 'sep' | 'relative' | 'isAbsolute'>;
export type ResolveApi = Pick<typeof path, 'sep' | 'resolve'>;

/** `s` as a literal in a pattern. */
export const escapeRegExp = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** `p` with `/` separators. File scopes and class name hashes use posix paths on every OS. */
export const toPosix = (p: string, api: Pick<PathApi, 'sep'> = path): string =>
  api.sep === '\\' ? p.replace(/\\/g, '/') : p;

/**
 * `p` as a key of a map of files: resolved, and on Windows case-folded (drive letters and
 * file names are case-insensitive there; `c:\x` and `C:/x` are one file). A map keyed by
 * paths uses this on insert and on lookup alike.
 */
export function pathKey(p: string, api: ResolveApi = path): string {
  const abs = api.resolve(p);
  return api.sep === '\\' ? abs.toLowerCase() : abs;
}

/**
 * Posix path of `to` relative to `from`. Where none exists (Windows: another drive),
 * the absolute path of `to`, with posix separators.
 */
export const relativePosix = (from: string, to: string, api: PathApi = path): string =>
  toPosix(api.relative(from, to), api);

/**
 * The `url()` of the file `abs` in CSS that lives in `dir`: `./x.png`, `../x.png`, or,
 * on Windows when `abs` is on another drive, `D:/x.png`, which css-loader resolves as
 * an absolute path (a `./` in front would make it a relative one).
 */
export function cssUrl(dir: string, abs: string, api: PathApi = path): string {
  const rel = relativePosix(dir, abs, api);
  if (api.isAbsolute(rel)) return rel;
  return rel.startsWith('../') || rel.startsWith('./') ? rel : `./${rel}`;
}

export interface PathPatternOptions {
  /** Also match the paths under `p`. */
  prefix?: boolean;
  /** Match `p` inside a longer string (a request, a module identifier), not a whole path. */
  embedded?: boolean;
}

/**
 * Pattern matching the absolute path `p` (and, with `prefix`, everything under it) as
 * Rspack reports it. On Windows: either separator, any case (drive letters and
 * directory names are case-insensitive, and a path built from `process.cwd()` may use
 * `c:` where the resolver reports `C:`), with or without the `\\?\` prefix.
 */
export function pathPattern(
  p: string,
  { prefix = false, embedded = false }: PathPatternOptions = {},
  api: Pick<PathApi, 'sep'> = path,
): RegExp {
  const win = api.sep === '\\';
  const sep = win ? '[\\\\/]' : '/';
  let body = p;
  if (win) body = body.replace(/^[\\/]{2}[?.][\\/](?!UNC[\\/])/i, '');
  const parts = body.split(win ? /[\\/]/ : '/');
  while (parts.length > 1 && parts[parts.length - 1] === '') parts.pop();
  const re = parts.map(escapeRegExp).join(sep);
  const verbatim = win ? '(?:[\\\\/]{2}[?.][\\\\/])?' : '';
  const start = embedded ? verbatim : `^${verbatim}`;
  const end = prefix ? `(?:${sep}|$)` : embedded ? '' : '$';
  return new RegExp(`${start}${re}${end}`, win ? 'i' : '');
}

/**
 * `p` with symlinks resolved. JavaScript's realpath, not the native one: on Windows
 * the native one also expands 8.3 short names, which Rspack's resolver keeps.
 */
export function realPath(p: string): string {
  try {
    return fs.realpathSync(p);
  } catch {
    return p;
  }
}

/**
 * The package name file scopes carry, as @vanilla-extract/integration's `getPackageInfo`
 * (which the official plugins call with the project root) finds it: the closest
 * `package.json` at or above `root` that has a `name`. File paths stay relative to the
 * root, as there. Where upstream throws (no named package.json), this is '' (file scopes
 * without a package name).
 */
export const findPackageName = (root: string): string => findPackage(root)?.name ?? '';

/** The closest `package.json` at or above `dir` that has a `name`: that name and its directory. */
export function findPackage(dir: string): { name: string; dir: string } | undefined {
  for (let d = dir; ;) {
    try {
      const { name } = JSON.parse(fs.readFileSync(path.join(d, 'package.json'), 'utf8')) as { name?: unknown };
      if (typeof name === 'string' && name) return { name, dir: d };
    } catch {
      // no (readable) package.json here: keep looking
    }
    const parent = path.dirname(d);
    if (parent === d) return undefined;
    d = parent;
  }
}
