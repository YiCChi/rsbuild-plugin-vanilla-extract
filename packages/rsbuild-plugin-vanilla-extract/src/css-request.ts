// The request of a file scope's virtual CSS module, written by the main loader and read by
// the CSS loader (css-loader.ts), the CSS store (css-store.ts) and the loader ahead of
// Rslib's extraction loader (lib-css.ts):
//
//   <scope file>.vanilla.css!=!css-loader.js?key=<env>&hash=<css hash>[&scope=..&pkg=..][&out=..]!<resource>
//
// - key: store key of the environment;
// - hash: content hash of the scope's CSS (`cssHash`), its key in the CSS store;
// - scope, pkg: the file scope, when the resource is not the scope's own file;
// - out: Rslib bundleless output only, where the CSS file goes, relative to Rslib's root.
//
// Depends only on constants.ts and paths.ts, so that every reader can import it.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import type { FileScope } from '@vanilla-extract/css';

import { CSS_LOADER } from './constants';
import { escapeRegExp, pathPattern } from './paths';

/** What the name of every virtual CSS module ends with. */
export const VIRTUAL_CSS_SUFFIX = '.vanilla.css';
/** `VIRTUAL_CSS_SUFFIX` as a pattern, for patterns that contain it. */
export const VIRTUAL_CSS_SUFFIX_SOURCE: string = escapeRegExp(VIRTUAL_CSS_SUFFIX);
export const VIRTUAL_CSS: RegExp = new RegExp(`${VIRTUAL_CSS_SUFFIX_SOURCE}$`);
/** What separates the name of a virtual CSS module (its match resource) from its loaders. */
export const VIRTUAL_CSS_SEPARATOR = '!=!';
/** What every virtual CSS request contains: the end of its name, then the separator. */
export const VIRTUAL_CSS_MARKER = `${VIRTUAL_CSS_SUFFIX}${VIRTUAL_CSS_SEPARATOR}`;

/** The name of the virtual CSS module of `file` (`<file>.vanilla.css`). */
export const virtualCssName = (file: string): string => `${file}${VIRTUAL_CSS_SUFFIX}`;

/** 96-bit content hash of a scope's CSS. */
export const cssHash = (css: string): string => createHash('sha256').update(css).digest('base64url').slice(0, 16);

/**
 * The resource of a scope's virtual CSS module: the scope's own source file when the
 * scope is one of the project's style files, so that every importer produces the same
 * request (dedupe), and chunking / cacheGroups / url() see that file, not a plugin file.
 * A scope set by hand (a library calling setFileScope) is evaluated
 * through the file that reached it.
 */
export function cssResource(fileScope: FileScope, file: string, root: string, packageName: string): string {
  const scopeFile = path.resolve(root, fileScope.filePath);
  const own = (fileScope.packageName ?? '') === packageName && fs.existsSync(scopeFile);
  return own ? scopeFile : file;
}

export interface CssRequestOptions {
  /** Store key of the environment. */
  key: string;
  root: string;
  /** Package name the plugin gives to the project's own style files. */
  packageName: string;
  /** The style file whose evaluation produced this scope. */
  file: string;
  hash: string;
}

/** The import request of a scope's virtual CSS module. */
export function cssRequest({
  key,
  root,
  packageName,
  fileScope,
  file,
  hash,
  resource = cssResource(fileScope, file, root, packageName),
  out,
}: CssRequestOptions & {
  /** Rslib bundleless output: where the CSS file goes, relative to Rslib's root (lib-css.ts). */
  out?: string;
  fileScope: FileScope;
  /**
   * The module's resource, when it must not be the default: Rslib bundleless output gives
   * every style file its own modules (a module shared by two entries goes into a chunk).
   */
  resource?: string;
}): string {
  const scopeFile = path.resolve(root, fileScope.filePath);
  const query = new URLSearchParams({ key, hash });
  if (resource !== scopeFile) {
    query.set('scope', fileScope.filePath);
    if (fileScope.packageName) query.set('pkg', fileScope.packageName);
  }
  if (out) query.set('out', out);
  return `${virtualCssName(scopeFile)}${VIRTUAL_CSS_SEPARATOR}${CSS_LOADER}?${query}!${resource}`;
}

export interface CssQuery {
  key: string;
  hash: string;
  /** The scope to return; absent when it is the resource file's own scope. */
  fileScope?: FileScope;
  /** Rslib bundleless output: where the CSS file goes, relative to Rslib's root. */
  out?: string;
}

/** The CSS loader's query (with or without the leading `?`). Throws without key or hash. */
export function parseCssQuery(query: string): CssQuery {
  const q = new URLSearchParams(query.startsWith('?') ? query.slice(1) : query);
  const key = q.get('key');
  const hash = q.get('hash');
  if (!key || !hash) throw new Error(`[vanilla-extract] malformed virtual CSS request: ${query}`);
  const parsed: CssQuery = { key, hash };
  const filePath = q.get('scope');
  if (filePath) parsed.fileScope = { filePath, packageName: q.get('pkg') ?? '' };
  const out = q.get('out');
  if (out) parsed.out = out;
  return parsed;
}

const CSS_LOADER_RE: RegExp = pathPattern(CSS_LOADER);

/** Whether `loaderPath` (a loader of a loader context) is the plugin's CSS loader. */
export const isCssLoader = (loaderPath: string): boolean => CSS_LOADER_RE.test(loaderPath);

/** The CSS loader in a request or module identifier, followed by its query. */
const CSS_LOADER_QUERY_RE: RegExp = new RegExp(
  `${pathPattern(CSS_LOADER, { embedded: true }).source}\\?([^!]*)`,
  CSS_LOADER_RE.flags,
);

/** The CSS loader's query (without `?`) in a request or module identifier, if it has one. */
export const cssQueryIn = (identifier: string): string | undefined => CSS_LOADER_QUERY_RE.exec(identifier)?.[1];

/** The CSS hash a request or module identifier names, when it is a virtual CSS module's. */
export function cssHashIn(identifier: string): string | undefined {
  const query = cssQueryIn(identifier);
  return query === undefined ? undefined : new URLSearchParams(query).get('hash') || undefined;
}
