// Library output for Rslib's bundleless mode (`bundle: false`), design §5:
//
//   src/theme/theme.css.ts   -> dist/theme/theme_css.js    (import "./theme_css.css"; exports)
//                               dist/theme/theme_css.css   (the theme's CSS)
//   src/button/button.css.ts -> dist/button/button_css.js  (import "../theme/theme_css.css";
//                                                           import "./button_css.css"; exports)
//                               dist/button/button_css.css (the button's CSS only)
//   outside/base.css.ts      -> dist/_vanilla-extract/base-<hash>_css.css (no entry of its own)
//
// The JS of a style file is `<name>_css.js`, not `<name>.css.js`: every vanilla-extract
// integration (this plugin included) compiles files matching `.css.(js|ts|…)`, in
// node_modules too, so a consumer with one would compile the library's output again.
// Rslib's redirected imports of style files are rewritten to match (`redirectedStyleModule`);
// declaration files keep their names (`button.css.d.ts`), which is what TypeScript resolves
// `./button.css.js` to.
//
// The CSS of a file scope is emitted once, at a path that depends on the scope alone: the
// `_css.css` file of the style file that defines it when that file is an entry of the
// library, else `_vanilla-extract/<name>-<hash>_css.css`. A style file imports the CSS file
// of every scope its evaluation produced, in that order (the cascade of a bundle build).
// Scopes it emits itself (its own, and those without an entry) are virtual CSS modules of
// its own, so that no module is shared between entries (Rspack would put it in a chunk).
//
// Those modules go through Rsbuild's CSS pipeline (Lightning CSS, url() resolution, banner /
// footer, minification); Rslib's libCssExtractLoader emits them. The loader in this file
// runs ahead of the extraction loader: it gives the emitted file its name and empties the
// stub that would import it. In every Rslib build (bundle mode too) it also names the module
// the extraction loader builds after the virtual CSS module, so that url() assets in it are
// handled as those of a CSS file.
//
// Bundleless mode is Rslib's `rsbuild:lib-css` plugin in the environment; the root of the
// output tree (`outBase`) is the `rootDir` option of libCssExtractLoader in the CSS rules.
import fs from 'node:fs';
import path from 'node:path';

import hash from '@emotion/hash';
import type { Rspack } from '@rsbuild/core';
import type { FileScope } from '@vanilla-extract/css';

import { CSS_TS, SCRIPT_EXTS } from './constants';
import {
  compiledCssRequest,
  compiledCssText,
  cssHash,
  cssRequest,
  type CssQuery,
  isCssLoader,
  parseCssQuery,
  relativeCssImport,
  VIRTUAL_CSS_MARKER,
  VIRTUAL_CSS_SEPARATOR,
  VIRTUAL_CSS_SUFFIX_SOURCE,
  virtualCssName,
} from './css-request';
import type { ExternalData, ExternalsFunction, ExternalValue } from './externals';
import { hasDefaultExport } from './file-scope';
import { cssUrl, escapeRegExp, findPackage, pathKey, realPath, relativePosix, type ResolveApi } from './paths';
import { loadersOf } from './rules';

/** Name of the Rsbuild plugin Rslib adds to bundleless environments. */
export const RSLIB_LIB_CSS_PLUGIN = 'rsbuild:lib-css';
/** Name of the Rsbuild plugin Rslib adds to ESM / CJS environments. */
export const RSLIB_ASSET_PLUGIN = 'rsbuild:lib-asset';
/** Name of the declaration plugin (rsbuild-plugin-dts) Rslib adds when `dts` is on. */
export const RSLIB_DTS_PLUGIN = 'rsbuild:dts';

/** Files Rslib treats as CSS (its `CSS_EXTENSIONS_PATTERN`). */
const RSLIB_CSS = /\.(?:css|sass|scss|less|styl|stylus)$/;

const stemOf = (file: string): string => {
  const base = path.basename(file);
  const m = /^(.*)\.css\.[^.]+$/.exec(base);
  return m ? (m[1] as string) : base.replace(/\.[^.]+$/, '');
};

/**
 * The CSS file of a style file in the library output: `button.css.ts` -> `button_css.css`,
 * after Rslib's naming of CSS Modules (`button.module.css` -> `button_module.css`). Not
 * `button.css`: with `redirect.js.extension: false`, `import './button.css'` must resolve
 * to the JS. Not `*.vanilla.css`: the official Vite plugin takes every such import for one
 * of its virtual modules.
 */
export const libCssFile = (styleFile: string): string =>
  path.join(path.dirname(styleFile), `${stemOf(styleFile)}_css.css`);

/** The CSS file of a scope no entry emits: under `<rootDir>/_vanilla-extract/`, named by the scope. */
export const foreignCssFile = (fileScope: FileScope, rootDir: string): string =>
  path.join(
    rootDir,
    '_vanilla-extract',
    `${stemOf(fileScope.filePath)}-${hash(`${fileScope.packageName ?? ''}\0${fileScope.filePath}`)}_css.css`,
  );

/**
 * Where a CSS file of compiled output comes from, whatever its install location:
 * `<package name>/<path in the package>` (`ui-kit/dist/button.css.js.vanilla.css`), else
 * its path relative to the project root.
 */
export function compiledCssId(cssFile: string, root: string): string {
  const pkg = findPackage(path.dirname(cssFile));
  return pkg ? `${pkg.name}/${relativePosix(pkg.dir, cssFile)}` : relativePosix(root, cssFile);
}

/**
 * The copy of `cssFile`, a CSS file of compiled output (a dependency's `button.css.js.vanilla.css`),
 * in the library output: `<rootDir>/_vanilla-extract/<name>-<hash>_css.css`. The hash covers
 * `compiledCssId` and `css` (two versions of one package get two files), not where it was
 * installed or built.
 */
export function compiledCssFile(cssFile: string, css: string, rootDir: string, root: string): string {
  const name = path.basename(cssFile).split('.')[0] || 'compiled';
  return path.join(rootDir, '_vanilla-extract', `${name}-${hash(`${compiledCssId(cssFile, root)}\0${css}`)}_css.css`);
}

/** JS output names: an entry named `<x>.css` (a style file `<x>.css.ts`) is emitted as `<x>_css`. */
export const libJsName = (name: string): string => (name.endsWith('.css') ? `${name.slice(0, -4)}_css` : name);

/**
 * Rslib's redirected import of a module (`./button.css.js`, or `./button.css` without
 * extension redirects), rewritten for `libJsName`, when it names the JS of `resolved` (the
 * source file): `./button_css.js`. Anything else (CSS files, other modules) as it is.
 */
export function redirectedStyleModule(redirected: string, resolved: string | undefined): string {
  const m = /^(\.\.?\/(?:.*\/)?[^/]+)\.css(\.[cm]?js)?$/.exec(redirected);
  if (!m || !resolved || RSLIB_CSS.test(resolved)) return redirected;
  return `${m[1]}_css${m[2] ?? ''}`;
}

export { cssUrl as relativeImport };

const LIB_CSS_EXTRACT_LOADER = /[\\/]libCssExtractLoader\.[cm]?js$/;

/**
 * Rslib's bundleless root, when the CSS rules of `rules` extract CSS with Rslib's
 * libCssExtractLoader (bundleless mode with CSS output); otherwise undefined.
 */
export function libCssRootDir(rules: Rspack.RuleSetRules | undefined): string | undefined {
  for (const { loader, options } of loadersOf(rules)) {
    if (!LIB_CSS_EXTRACT_LOADER.test(loader)) continue;
    const rootDir = (options as { rootDir?: unknown } | undefined)?.rootDir;
    if (typeof rootDir === 'string') return rootDir;
  }
  return undefined;
}

/**
 * Entry modules: real path (as Rspack reports the module) -> path as the entry names it.
 * Keys are paths (`pathKey`), on insert and on lookup: on Windows, Rspack's resource path
 * and the entry's realpath may differ in case or separators.
 */
export class LibEntries {
  private readonly map = new Map<string, string>();

  constructor(
    entries: Iterable<readonly [string, string]> = [],
    private readonly api: ResolveApi = path,
  ) {
    for (const [real, named] of entries) this.set(real, named);
  }

  set(real: string, named: string): this {
    this.map.set(pathKey(real, this.api), named);
    return this;
  }

  /** The path the entry gives for the module at `segments` (resolved, as `path.resolve`). */
  get(...segments: string[]): string | undefined {
    return this.map.get(pathKey(this.api.resolve(...segments), this.api));
  }
}

type EntryValue = string | string[] | { import?: string | string[] } | undefined;
const entriesByCompilation = new WeakMap<object, Promise<LibEntries>>();

/**
 * The entry modules of the compilation: the files that are their own output in bundleless
 * mode. Read from the compiler's entry option, which Rslib gives as a function over its
 * globs (called once per compilation, so watch mode sees new files). Keyed by real path
 * (Rspack resolves symlinks), mapped to the path the entry gives, which is where the
 * output goes: a style file in a symlinked directory under the root is output there.
 */
export function libEntries(
  ctx: Pick<Rspack.LoaderContext<unknown>, '_compiler' | '_compilation'>,
): Promise<LibEntries> {
  const key = ctx._compilation ?? ctx._compiler;
  if (!key) return Promise.resolve(new LibEntries());
  let found = entriesByCompilation.get(key);
  if (!found) {
    found = (async () => {
      const compiler = ctx._compiler as unknown as { options: { entry: unknown; context?: string } };
      const option = compiler.options.entry;
      const entries = (typeof option === 'function' ? await option() : option) as Record<string, EntryValue>;
      const out = new LibEntries();
      const context = compiler.options.context ?? process.cwd();
      for (const value of Object.values(entries ?? {})) {
        const raw = typeof value === 'object' && value !== null && !Array.isArray(value) ? value.import : value;
        for (const r of ([] as string[]).concat(raw ?? [])) {
          if (!path.isAbsolute(r) && !r.startsWith('.')) continue;
          const abs = path.resolve(context, r);
          out.set(realPath(abs), abs);
        }
      }
      return out;
    })();
    entriesByCompilation.set(key, found);
  }
  return found;
}

export interface LibScopeContext {
  /** The style file being compiled. */
  file: string;
  root: string;
  packageName: string;
  /** Rslib's bundleless root. */
  rootDir: string;
  /** Entry modules of the compilation (`libEntries`). */
  entries: LibEntries;
}

/** Where a style file's output goes: the path its entry gives (a symlink), else its own. */
export const outputPathOf = (file: string, entries: LibEntries): string => entries.get(file) ?? file;

/**
 * The style file that emits `fileScope`'s CSS in the library output, when it is another
 * entry of the library than `file` (as the entry names it). Undefined for `file`'s own
 * scope and for scopes no entry emits (style files outside Rslib's root or left out of its
 * entries, file scopes set by hand).
 */
export function linkedStyleFile(
  fileScope: FileScope,
  { file, root, packageName, entries }: LibScopeContext,
): string | undefined {
  if ((fileScope.packageName ?? '') !== packageName) return undefined;
  if (fileScope.filePath === relativePosix(root, file)) return undefined;
  return CSS_TS.test(fileScope.filePath) ? entries.get(root, fileScope.filePath) : undefined;
}

export interface LibCssImport {
  /** The CSS file to import (absolute, in the source tree the output mirrors). */
  cssFile: string;
  /** Emitted by this style file (its own scope, or one without an entry): the scope and its CSS. */
  emit?: { fileScope: FileScope; css: string };
}

/**
 * The CSS files a style file imports, one per scope its evaluation produced, in that order.
 * Scopes without CSS are left out (nothing emits a file for them).
 */
export function libCssImports(
  scopes: Array<{ fileScope: FileScope; css: string }>,
  ctx: LibScopeContext,
): LibCssImport[] {
  const own = relativePosix(ctx.root, ctx.file);
  const out: LibCssImport[] = [];
  for (const { fileScope, css } of scopes) {
    if (!css.trim()) continue;
    const linked = linkedStyleFile(fileScope, ctx);
    if (linked) {
      out.push({ cssFile: libCssFile(linked) });
    } else if (fileScope.filePath === own && (fileScope.packageName ?? '') === ctx.packageName) {
      out.push({ cssFile: libCssFile(outputPathOf(ctx.file, ctx.entries)), emit: { fileScope, css } });
    } else {
      out.push({ cssFile: foreignCssFile(fileScope, ctx.rootDir), emit: { fileScope, css } });
    }
  }
  return out;
}

const CSS_EXTS = ['css', 'scss', 'sass', 'less', 'styl', 'stylus'] as const;

/** Source files that would get a style file's output names (`<name>_css.js` / `.css`), existing or not. */
export function collisionCandidates(styleFile: string): string[] {
  const dir = path.dirname(styleFile);
  const stem = `${stemOf(styleFile)}_css`;
  return [...CSS_EXTS, ...SCRIPT_EXTS].map((e) => path.join(dir, `${stem}.${e}`));
}

/** The `collisionCandidates` that exist. */
export const collidingFiles = (styleFile: string): string[] =>
  collisionCandidates(styleFile).filter((f) => fs.existsSync(f));

/**
 * Rslib bundleless output: the imports of `cssFile`, a CSS file of compiled output the
 * style file ran. One that is an entry of the library (compiled output in its own source)
 * is in the output already: imported where it goes. Any other one (a dependency's) is
 * copied to `_vanilla-extract/` (`compiledCssFile`): the style module imports the copy and
 * emits it, like the CSS of a scope no entry emits; the library's consumers then need no
 * access to the dependency's files.
 */
function libCompiledCssImports(
  ctx: Pick<Rspack.LoaderContext<unknown>, 'addDependency'>,
  cssFile: string,
  {
    key,
    dir,
    lib,
    stored,
  }: {
    key: string;
    /** Where the style module goes. */
    dir: string;
    lib: LibScopeContext;
    stored: Map<string, string>;
  },
): string[] {
  const { root, file, rootDir, entries } = lib;
  const entry = entries.get(cssFile);
  if (entry) return [`import ${JSON.stringify(cssUrl(dir, entry))};`];
  // A `.css` specifier that names a module, not a file (`./b.css` -> `b.css.js`): that
  // module noted its own CSS files when it ran.
  if (!fs.statSync(cssFile, { throwIfNoEntry: false })?.isFile()) return [];
  ctx.addDependency(cssFile);
  const css = compiledCssText(fs.readFileSync(cssFile, 'utf8'));
  if (!css.trim()) return [];
  const imported = relativeCssImport(css);
  if (imported !== undefined) {
    throw new Error(
      `[vanilla-extract] ${relativePosix(root, file)} runs compiled output that imports ${relativePosix(root, cssFile)}, whose \`@import ${JSON.stringify(imported)}\` does not resolve from its copy in the library output (\`_vanilla-extract/\`). Build the library in bundle mode, or keep this file out of what the style file runs.`,
    );
  }
  const copy = compiledCssFile(cssFile, css, rootDir, root);
  const hash = cssHash(css);
  stored.set(hash, css);
  const out = relativePosix(rootDir, copy);
  return [
    `import ${JSON.stringify(cssUrl(dir, copy))};`,
    `import ${JSON.stringify(compiledCssRequest({ key, root, file, resource: cssFile, name: copy, hash, out }))};`,
  ];
}

/**
 * Checks for output filename collisions and assembles the CSS import statements (and CSS
 * store entries) for a style module in Rslib bundleless mode.
 */
export function assembleLibCssImports(
  ctx: Pick<Rspack.LoaderContext<unknown>, 'addDependency' | 'addMissingDependency'>,
  ordered: Array<{ fileScope: FileScope; css: string } | string>,
  {
    key,
    lib,
    stored,
  }: {
    key: string;
    lib: LibScopeContext;
    stored: Map<string, string>;
  },
): string[] {
  const { file, root, packageName, rootDir, entries } = lib;
  // A file created later must rebuild this module (persistent cache too).
  const colliding: string[] = [];
  for (const f of collisionCandidates(file)) {
    if (fs.existsSync(f)) colliding.push(f);
    else ctx.addMissingDependency(f);
  }
  if (colliding.length) {
    throw new Error(
      `[vanilla-extract] ${relativePosix(root, file)} becomes ${path.basename(libCssFile(file)).replace(/\.css$/, '.{js,css}')} in the library output, and so would ${colliding.map((f) => relativePosix(root, f)).join(', ')}. Rename one of them.`,
    );
  }
  const cssImports: string[] = [];
  // Imports are relative to where the output goes (a symlinked entry's own path).
  const dir = path.dirname(outputPathOf(file, entries));
  for (const item of ordered) {
    if (typeof item === 'string') {
      cssImports.push(...libCompiledCssImports(ctx, item, { key, dir, lib, stored }));
      continue;
    }
    for (const { cssFile, emit } of libCssImports([item], lib)) {
      cssImports.push(`import ${JSON.stringify(cssUrl(dir, cssFile))};`);
      if (!emit) continue;
      // A CSS file this style file emits, through Rsbuild's CSS pipeline.
      const hash = cssHash(emit.css);
      stored.set(hash, emit.css);
      const out = relativePosix(rootDir, cssFile);
      const request = cssRequest({
        key,
        root,
        packageName,
        fileScope: emit.fileScope,
        file,
        hash,
        resource: file,
        out,
      });
      cssImports.push(`import ${JSON.stringify(request)};`);
    }
  }
  return cssImports;
}

// The loader that runs ahead of the CSS extraction loader (`enforce: 'post'`) on the virtual
// CSS modules of Rslib builds. Its pitch changes what the extraction loader does through the
// loader context they share; its normal phase gets the extraction loader's stub (a pitch that
// returns skips the loaders after it, not the normal phase of those before it).
//
// - Bundle and bundleless mode: both extraction loaders build the CSS as
//   `<resource>.rspack[javascript/auto]!=!!!<loaders>` (Rslib's: `.webpack[...]`). With a
//   `.css.ts` resource, the url() assets of that module have a JS issuer, and Rslib's rules
//   for those (`importMode: 'preserve'`) leave an import that cannot run at build time
//   ("__rspack_asset_… is not defined"). The pitch names that module after the virtual CSS
//   module instead, so its assets get Rslib's rules for CSS issuers, as those of a plain
//   `.css` file do. (css-loader then sees a `.css` name: the plugin keeps these modules out
//   of `output.cssModules.auto`, see `autoWithout` in css-modules.ts.)
// - Bundleless mode (option `rootDir`): the CSS file the extraction loader emits for this
//   module, whatever it names it, gets the module's name in the library output, and the
//   stub's import of it goes (the style module imports the file itself, in order).

export interface LibCssLoaderOptions {
  /** Rslib's bundleless root, in bundleless mode. */
  rootDir?: string;
  /** Project root (file scopes are relative to it), in bundleless mode. */
  root?: string;
}

interface LibCssData {
  /** The extraction loader emitted the CSS file. */
  emitted?: boolean;
  /** Where it goes, relative to the output root. */
  target?: string;
}

type Context = Rspack.LoaderContext<LibCssLoaderOptions> & { data: LibCssData };

/**
 * The query of the plugin's CSS loader in the virtual CSS module `ctx` builds, in
 * bundleless mode: `out` is the output path (relative to `rootDir`, posix) of its CSS,
 * which the main loader puts in every request of bundleless output.
 */
function bundlelessQueryOf(ctx: Context): CssQuery & { out: string } {
  const query = ctx.loaders.find((l) => isCssLoader(l.path))?.query ?? '';
  const parsed = parseCssQuery(query);
  const { out } = parsed;
  if (!out)
    throw new Error(`[vanilla-extract] malformed virtual CSS request: ${query} (no \`out\` in bundleless mode)`);
  return { ...parsed, out };
}

/**
 * The source map of a CSS file that several style files emit (a scope's
 * `_vanilla-extract/…`, a copy of a compiled output's CSS file): the same for all, naming
 * `source` (the scope's source file, relative to the map; for a copy, `compiledCssId`),
 * not the emitting style file (Rspack fails on two different contents for one file). What
 * the extraction loader put in `file` and `sourceRoot` (the emitting module's) goes.
 */
export function sharedCssMap(map: string, source: string): string | undefined {
  try {
    const json = JSON.parse(map) as { sources?: unknown; sourceRoot?: unknown; file?: unknown };
    json.sources = [source];
    delete json.sourceRoot;
    delete json.file;
    return JSON.stringify(json);
  } catch {
    return undefined;
  }
}

/** Whether `ctx` builds one of the plugin's virtual CSS modules (not a real `.vanilla.css` file of a library). */
const isVirtualCss = (ctx: Context): boolean => ctx.loaders.some((l) => isCssLoader(l.path));

export function pitch(this: Context): void {
  if (!isVirtualCss(this)) return;
  const resource = this.resourcePath;
  const importModule = this.importModule;
  const typed = (request: string) => /^\.(?:rspack|webpack)\[/.test(request.slice(resource.length));
  this.importModule = ((request: string, ...rest: unknown[]) =>
    (importModule as (...args: unknown[]) => unknown).call(
      this,
      request.startsWith(resource) && typed(request)
        ? `${virtualCssName(resource)}${request.slice(resource.length)}`
        : request,
      ...rest,
    )) as typeof importModule;

  const { rootDir, root } = this.getOptions();
  if (rootDir === undefined) return;
  const { out: target, fileScope, from } = bundlelessQueryOf(this);
  // A file several style files may emit (a scope's `_vanilla-extract/…`, a copy of a
  // compiled output's CSS file): its map names the source, the same for every emitter.
  const outputPath = this._compiler?.options.output.path ?? rootDir;
  const mapSource =
    fileScope && root
      ? relativePosix(path.dirname(path.join(outputPath, `${target}.map`)), path.resolve(root, fileScope.filePath))
      : from !== undefined && root
        ? compiledCssId(this.resourcePath, root)
        : undefined;
  const data = this.data;
  data.target = target;
  const emitFile = this.emitFile;
  const base = path.posix.basename(target);
  // Everything emitted while this module builds is the extraction loader's output for it:
  // the CSS, and its source map. Matched by module, not by name: Rslib's names have changed
  // between versions (1.0.5: `app.ts-old/x.css.ts` -> `app..css-old/x.css.ts`).
  this.emitFile = (name, content, sourceMap, assetInfo) => {
    let out = target;
    let body = content;
    if (name.endsWith('.map') && name !== target) {
      out = `${target}.map`;
      if (mapSource !== undefined) {
        const text = typeof body === 'string' ? body : Buffer.isBuffer(body) ? body.toString() : undefined;
        const shared = text === undefined ? undefined : sharedCssMap(text, mapSource);
        if (shared === undefined) return;
        body = shared;
      }
    } else {
      data.emitted = true;
      if (typeof body === 'string')
        body = body.replace(/sourceMappingURL=[^\s*]+\.map/g, `sourceMappingURL=${base}.map`);
    }
    emitFile.call(this, out, body, sourceMap, assetInfo);
  };
}

/**
 * Bundleless: the style module imports the CSS file itself, in scope order; the stub's own
 * import of it goes. When the extraction loader emitted no file because the CSS came out
 * empty (its stub imports nothing), an empty one keeps that import valid. Bundle mode: the
 * stub as it is.
 */
export default function libCssLoader(this: Context, source: string): string {
  const { rootDir } = this.getOptions();
  if (rootDir === undefined || !isVirtualCss(this)) return source;
  const target = this.data.target ?? bundlelessQueryOf(this).out;
  if (!this.data.emitted) {
    if (/(?:\bimport\s*|\brequire\()\s*["']/.test(source)) {
      throw new Error(
        `[vanilla-extract] the CSS extraction loader emitted the CSS of ${relativePosix(this.rootContext, this.resourcePath)} through another route than the loader context's emitFile, so it cannot be placed at ${target}. Its stub was:\n${source}`,
      );
    }
    this.emitFile(target, '');
  }
  return 'export {};';
}

// Externals of bundleless environments (non-layer requests only; see externals.ts).

/**
 * The CSS imports the main loader writes into style modules (`./x_css.css`), externalized
 * as written. Rslib's own handling of CSS imports would turn them into `.js` imports where
 * `output.cssModules.auto` matches them.
 */
export const libCssExternal: ExternalsFunction = ((data: ExternalData, callback: (e?: null, r?: string) => void) => {
  const { request, contextInfo } = data;
  if (request && /^\.\.?\//.test(request) && request.endsWith('_css.css') && CSS_TS.test(contextInfo?.issuer ?? ''))
    return callback(undefined, request);
  callback();
}) as ExternalsFunction;

/** Rslib's redirected imports of style modules, renamed after `libJsName`. */
export async function libExternalResult(data: ExternalData, result: ExternalValue): Promise<ExternalValue> {
  if (typeof result !== 'string' || !result.startsWith('.') || result.endsWith('_css.css')) return result;
  if (!/\.css(?:\.[cm]?js)?$/.test(result)) return result;
  const { request, context, getResolve } = data;
  if (!request || !context || !getResolve) return result;
  let resolved: string | undefined;
  try {
    const resolve = getResolve() as unknown as (context: string, request: string) => Promise<string | false>;
    resolved = (await resolve(context, request)) || undefined;
  } catch {
    resolved = undefined;
  }
  return redirectedStyleModule(result, resolved);
}

// Checks and clean-up of the bundleless output, after everything else processed the assets.

/** CSS imports (`import "x_css.css"` / `require("x_css.css")`) of a JS asset, as written. */
export const cssImportsOf = (js: string): string[] =>
  [...js.matchAll(/(?:\bimport\s*|\brequire\(\s*)["']([^"']+_css\.css)["']/g)].map((m) => m[1] as string);

/** Relative imports of style modules (`./x_css.js`, `./x_css`) of a JS asset, as written. */
export const styleModuleImportsOf = (js: string): string[] =>
  [...js.matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\(\s*)["'](\.\.?\/[^"']*_css(?:\.[cm]?js)?)["']/g)].map(
    (m) => m[1] as string,
  );

/**
 * Imports the output cannot satisfy, `[asset, import]`: `_css.css` files that style
 * modules (`*_css.js`) import, and style modules any JS imports (extensionless: any JS
 * extension), that are not assets of the compilation.
 */
export function missingImports(assets: Map<string, string>): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  const at = (name: string, spec: string) => path.posix.normalize(path.posix.join(path.posix.dirname(name), spec));
  for (const [name, source] of assets) {
    if (!/\.[cm]?js$/.test(name)) continue;
    if (/_css\.[cm]?js$/.test(name))
      for (const spec of cssImportsOf(source))
        if (spec.startsWith('.') && !assets.has(at(name, spec))) out.push([name, spec]);
    for (const spec of styleModuleImportsOf(source)) {
      const target = at(name, spec);
      const found = /\.[cm]?js$/.test(spec)
        ? assets.has(target)
        : ['.js', '.mjs', '.cjs'].some((e) => assets.has(target + e));
      if (!found) out.push([name, spec]);
    }
  }
  return out;
}

/**
 * The requests in comments naming virtual CSS modules (`// CONCATENATED MODULE:
 * ./x.css.ts.vanilla.css!=!<path of the plugin>?key=…!./x.css.ts` in unminified CommonJS),
 * as `[start, end)` ranges: cut, so that published output does not depend on where it was
 * built.
 */
export function virtualRequestRanges(js: string): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  // Paths may contain spaces (`/Users/Jane Doe/...`): the request is everything from the
  // first `.vanilla.css!=!` to the end of the line.
  const comment = new RegExp(
    `^(.*?CONCATENATED MODULE: )([^\\r\\n]+?${VIRTUAL_CSS_SUFFIX_SOURCE})(${escapeRegExp(VIRTUAL_CSS_SEPARATOR)}[^\\r\\n]*)`,
    'gm',
  );
  for (const m of js.matchAll(comment)) {
    const start = (m.index as number) + (m[1] as string).length + (m[2] as string).length;
    out.push([start, start + (m[3] as string).length]);
  }
  return out;
}

/** Declarations for `<name>_css.js`: what `<name>.css.d.ts` (from the source) declares. */
export const dtsShim = (jsFile: string, hasDefault: boolean): string => {
  const ext = /\.([cm]?js)$/.exec(jsFile)?.[1] ?? 'js';
  const from = JSON.stringify(`./${path.posix.basename(jsFile).replace(/_css\.[cm]?js$/, `.css.${ext}`)}`);
  return `export * from ${from};\n${hasDefault ? `export { default } from ${from};\n` : ''}`;
};

/**
 * A declaration shim under `dist` (`x_css.d.cts`) whose source declarations Rslib wrote as
 * `x.css.d.ts` instead of `x.css.d.cts`, if any.
 */
export function unmatchedDtsShim(
  dist: string,
): { shim: string; module: string; written: string; js: string } | undefined {
  for (const e of fs.readdirSync(dist, { recursive: true, withFileTypes: true })) {
    const m = /^(.*)_css\.d\.([cm])ts$/.exec(e.name);
    if (!e.isFile() || !m) continue;
    const [, stem, kind] = m;
    const dir = e.parentPath;
    if (fs.existsSync(path.join(dir, `${stem}.css.d.${kind}ts`))) continue;
    if (!fs.existsSync(path.join(dir, `${stem}.css.d.ts`))) continue;
    const rel = (f: string) => relativePosix(dist, path.join(dir, f));
    return {
      shim: rel(e.name),
      module: `./${stem}.css.${kind}js`,
      written: rel(`${stem}.css.d.ts`),
      js: rel(`${stem}_css.${kind}js`),
    };
  }
  return undefined;
}

/**
 * The file of an entry module: its resource, or that of its root module when Rspack
 * concatenated it with others (CommonJS output: a `ConcatenatedModule` has no resource).
 */
function moduleResource(m: unknown): string | undefined {
  const mod = m as { resource?: unknown; rootModule?: unknown } | undefined;
  if (typeof mod?.resource === 'string') return mod.resource;
  return mod?.rootModule ? moduleResource(mod.rootModule) : undefined;
}

export interface LibOutputOptions {
  /** Emit `<name>_css.d.ts` next to `<name>_css.js` (Rslib's dts is on). */
  dtsShims: boolean;
}

/** Rspack plugin of bundleless environments: declaration shims, build paths out, checks. */
export function libOutputPlugin({ dtsShims }: LibOutputOptions): Rspack.RspackPluginInstance {
  const name = 'rsbuild-plugin-vanilla-extract:lib-output';
  return {
    apply(compiler) {
      const { Compilation, sources, WebpackError } = compiler.rspack;
      compiler.hooks.thisCompilation.tap(name, (compilation) => {
        compilation.hooks.processAssets.tap({ name, stage: Compilation.PROCESS_ASSETS_STAGE_ADDITIONAL }, () => {
          if (!dtsShims) return;
          for (const chunk of compilation.chunks) {
            if (!chunk.name || libJsName(chunk.name) === chunk.name) continue;
            let hasDefault = false;
            for (const m of compilation.chunkGraph.getChunkEntryModulesIterable(chunk)) {
              const resource = moduleResource(m);
              const source = resource && fs.existsSync(resource) ? fs.readFileSync(resource, 'utf8') : '';
              hasDefault ||= hasDefaultExport(source);
            }
            for (const file of chunk.files) {
              if (!/_css\.[cm]?js$/.test(file)) continue;
              const dts = file
                .replace(/\.js$/, '.d.ts')
                .replace(/\.cjs$/, '.d.cts')
                .replace(/\.mjs$/, '.d.mts');
              compilation.emitAsset(dts, new sources.RawSource(dtsShim(file, hasDefault)));
            }
          }
        });
        compilation.hooks.processAssets.tap({ name, stage: Compilation.PROCESS_ASSETS_STAGE_OPTIMIZE }, (assets) => {
          for (const [file, asset] of Object.entries(assets)) {
            if (!/\.[cm]?js$/.test(file)) continue;
            const text = String(asset.source());
            if (!text.includes(VIRTUAL_CSS_MARKER)) continue;
            // A ReplaceSource keeps the asset's source map. Its `end` is inclusive.
            const replaced = new sources.ReplaceSource(asset);
            for (const [start, end] of virtualRequestRanges(text)) replaced.replace(start, end - 1, '');
            compilation.updateAsset(file, replaced);
          }
        });
        compilation.hooks.processAssets.tap({ name, stage: Compilation.PROCESS_ASSETS_STAGE_REPORT }, (assets) => {
          const texts = new Map<string, string>();
          for (const [file, source] of Object.entries(assets))
            texts.set(file, /\.[cm]?js$/.test(file) ? String(source.source()) : '');
          for (const [file, spec] of missingImports(texts)) {
            compilation.errors.push(
              new WebpackError(
                `[vanilla-extract] ${file} imports ${spec}, which this build did not emit. A style file it depends on is not an entry of the library, or another plugin renamed or replaced output files (\`output.filename\`, CSS file names).`,
              ),
            );
          }
        });
      });
    },
  };
}
