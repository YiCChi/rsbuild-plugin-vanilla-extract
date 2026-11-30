import fs from 'node:fs';
import path from 'node:path';

import type { Rspack } from '@rsbuild/core';

import { COLLECTOR, ENTRY, ENTRY_RE, REGISTRY, STORE } from './constants';
import { compiledCssRequest, compiledCssText, cssHash, cssRequest, relativeCssImport } from './css-request';
import { cssStore } from './css-store';
import { ASSET_RE, assetMarker, type Evaluated, evaluateStyleFile, fromHex } from './evaluate';
import {
  addFileScope,
  compiledCssImports,
  declaredExportNames,
  detectSyntax,
  exportLocalNames,
  isCompiledStyleModule,
} from './file-scope';
import {
  collidingFiles,
  collisionCandidates,
  compiledCssFile,
  libCssFile,
  type LibScopeContext,
  libCssImports,
  outputPathOf,
  relativeImport,
} from './lib-css';
import { relativePosix } from './paths';
import { inCascade } from './process';
import { type StringMapper, serializeVanillaModule } from './serialize';
import { getEnvironmentStore } from './store';

interface BaseOptions {
  /** Store key of the current environment. */
  key: string;
  root: string;
  packageName: string;
}

export type ScopedOptions = BaseOptions & { mode: 'scoped'; debug: boolean };
export type MainOptions = BaseOptions & {
  mode: 'main';
  outputCss: boolean;
  /** Rslib bundleless output: a published file of its own. */
  bundleless?: boolean;
};
export type LoaderOptions = (BaseOptions & { mode: 'runtime' | 'asset' | 'compiled' }) | ScopedOptions | MainOptions;

type Context = Rspack.LoaderContext<LoaderOptions>;

export default function loader(this: Context, source: string): void {
  const opts = this.getOptions();
  const callback = this.async();
  run(this, source, opts).then(
    (code) => {
      // Library output: source maps point at the style file itself (every generated line at
      // its start), not at the generated module, which holds the plugin's requests and
      // absolute paths. (With no mappings at all, Rspack emits no map for ESM output.)
      if (opts.mode === 'main' && opts.bundleless && this.sourceMap) {
        const mappings = Array.from({ length: code.split('\n').length }, () => 'AAAA').join(';');
        const map = { version: 3, sources: [this.resourcePath], sourcesContent: [source], names: [], mappings };
        callback(null, code, map as unknown as string);
      } else callback(null, code);
    },
    (err: Error) => callback(err),
  );
}

async function run(ctx: Context, source: string, opts: LoaderOptions): Promise<string> {
  switch (opts.mode) {
    case 'runtime':
      return runtime(ctx, source, opts.key);
    case 'scoped':
      // Compiled output of another integration (a library's dist/): a plain module.
      return isCompiledStyleModule(source) ? compiledInLayer(ctx, source) : scoped(ctx, source, opts);
    case 'compiled':
      // A style file the `exclude` option names, run during an evaluation.
      return compiledInLayer(ctx, source);
    case 'asset':
      return `export default ${JSON.stringify(assetMarker(ctx.resourcePath))};`;
    case 'main':
      return isCompiledStyleModule(source) ? source : main(ctx, source, opts);
    default:
      throw new Error(`unknown mode ${(opts as { mode: unknown }).mode}`);
  }
}

function runtime(ctx: Context, source: string, key: string): string {
  if (!ENTRY_RE.test(ctx.resourcePath)) return source; // registry.js, collector.js
  const q = new URLSearchParams(ctx.resourceQuery.slice(1));
  if (q.has('ve-setup')) {
    // Counted in the store: when the style file throws, the teardown never runs, and
    // evaluateStyleFile pops what is left (the adapter module is one per process).
    return `
import { setAdapter } from '@vanilla-extract/css/adapter';
import { createCollector } from ${JSON.stringify(COLLECTOR)};
const store = ${STORE}[${JSON.stringify(key)}];
const created = createCollector(() => store.identifiers);
export const collector = created.collector;
setAdapter(created.adapter);
store.pushedAdapters = (store.pushedAdapters || 0) + 1;`;
  }
  if (q.has('ve-teardown')) {
    return `import { removeAdapter } from '@vanilla-extract/css/adapter';
const store = ${STORE}[${JSON.stringify(key)}];
removeAdapter();
store.pushedAdapters -= 1;`;
  }
  if (q.has('ve-entry')) {
    // A stable plugin-owned entry: editing the user's file must not rebuild the entry itself.
    return `
export { collector } from ${JSON.stringify(`${ENTRY}?ve-setup`)};
export { registry } from ${JSON.stringify(REGISTRY)};
import * as exportsNs from ${JSON.stringify(q.get('file'))};
import ${JSON.stringify(`${ENTRY}?ve-teardown`)};
export { exportsNs };`;
  }
  throw new Error(`unexpected runtime request ${ctx.resource}`);
}

function scoped(ctx: Context, source: string, { key, root, packageName, debug }: ScopedOptions): string {
  const filePath = relativePosix(root, ctx.resourcePath);
  // File scopes are counted like adapters (`?ve-setup`): see releaseAdapters in evaluate.ts.
  const counter = `${STORE}[${JSON.stringify(key)}]`;
  if (!debug) return addFileScope({ source, filePath, packageName, counter });
  const args = [filePath, declaredExportNames(source), exportLocalNames(source)]
    .map((v) => JSON.stringify(v))
    .join(', ');
  return addFileScope({
    source,
    filePath,
    packageName,
    counter,
    footer: [
      `import * as __ve_self from ${JSON.stringify(ctx.resource)};`,
      `import { register as __ve_register } from ${JSON.stringify(REGISTRY)};`,
      `__ve_register(${args}, __ve_self);`,
    ].join('\n'),
    cjsFooter: `require(${JSON.stringify(REGISTRY)}).register(${args}, module.exports);`,
  });
}

/**
 * Compiled output of another integration, or a style file the `exclude` option names, run
 * during an evaluation (a style file composes a class of a library built by
 * @vanilla-extract/rollup-plugin): as it is, plus a note to the collector of the relative
 * CSS files it imports. In the eval layer they are asset markers; the
 * main loader imports them in the style module, where the cascade had them.
 */
function compiledInLayer(ctx: Context, source: string): string {
  const files = compiledCssImports(source).map((s) => path.resolve(path.dirname(ctx.resourcePath), s));
  if (!files.length) return source;
  const setup = JSON.stringify(`${ENTRY}?ve-setup`);
  const note = `.compiled.push({ at: __ve_collector.css.length, files: ${JSON.stringify(files)} });`;
  return detectSyntax(source).hasESM
    ? `${source}\nimport { collector as __ve_collector } from ${setup};\n__ve_collector${note}`
    : `${source}\nconst __ve_collector = require(${setup}).collector;\n__ve_collector${note}`;
}

/**
 * Rslib bundleless output: the imports of `cssFile`, a CSS file of compiled output the
 * style file ran. One that is an entry of the library (compiled output in its own source)
 * is in the output already: imported where it goes. Any other one (a dependency's) is
 * copied to `_vanilla-extract/` (`compiledCssFile`): the style module imports the copy and
 * emits it, like the CSS of a scope no entry emits; the library's consumers then need no
 * access to the dependency's files.
 */
function libCompiledCssImports(
  ctx: Context,
  cssFile: string,
  {
    key,
    root,
    file,
    dir,
    lib,
    stored,
  }: {
    key: string;
    root: string;
    file: string;
    /** Where the style module goes. */
    dir: string;
    lib: LibScopeContext;
    stored: Map<string, string>;
  },
): string[] {
  const entry = lib.entries.get(cssFile);
  if (entry) return [`import ${JSON.stringify(relativeImport(dir, entry))};`];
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
  const copy = compiledCssFile(cssFile, css, lib.rootDir, root);
  const hash = cssHash(css);
  stored.set(hash, css);
  const out = relativePosix(lib.rootDir, copy);
  return [
    `import ${JSON.stringify(relativeImport(dir, copy))};`,
    `import ${JSON.stringify(compiledCssRequest({ key, root, file, resource: cssFile, name: copy, hash, out }))};`,
  ];
}

/**
 * The exports of a style file, as upstream sees them (its eval returns `module.exports`).
 * `import * as ns` of a CommonJS module gives a namespace Rspack creates
 * (`__webpack_require__.t`: no prototype, `default` = `module.exports`, plus copies of
 * its properties); serializing it would add an `export default` the file does not have.
 * A CommonJS module compiled from ESM (`__esModule`) is its own namespace, `default`
 * included, as upstream sees it too.
 */
function moduleExports(ns: Record<string, unknown>, esm: boolean): Record<string, unknown> {
  if (esm || Object.getPrototypeOf(ns) !== null) return ns;
  const cjs = ns.default;
  if (cjs === null || (typeof cjs !== 'object' && typeof cjs !== 'function')) return ns;
  return Object.fromEntries(Object.entries(cjs as Record<string, unknown>));
}

async function main(ctx: Context, source: string, { key, root, packageName, outputCss }: MainOptions): Promise<string> {
  const file = ctx.resourcePath;
  const store = getEnvironmentStore(key);
  let evaluated: Evaluated;
  try {
    evaluated = await evaluateStyleFile(ctx, file, store);
  } catch (err) {
    // A module of the eval layer failed to build (e.g. a syntax error in this file or in
    // one it imports). Rspack reports that failure itself, for the module in the main
    // graph and for its eval-layer copy, and fails the build; failing here as well only
    // repeats it once per style file that imports the broken one. Emit code that throws
    // if it ever runs, and rebuild next time: importModule recorded no dependencies.
    if ((err as Error | undefined)?.name !== 'ModuleBuildError') throw err;
    ctx.cacheable(false);
    const rel = relativePosix(root, file);
    return `throw new Error(${JSON.stringify(`[vanilla-extract] ${rel} was not evaluated: a module it imports failed to build.`)});`;
  }
  const { result, rename, scopes, unusedCompositionRegex } = evaluated;

  // One import per file scope. The request names the CSS by hash; the CSS itself goes
  // to the compiler's CSS store, where the virtual CSS module reads it (css-loader.ts, design §4).
  // Rslib bundleless output: imports of CSS files instead (lib-css.ts, design §5).
  // CSS files of compiled output it ran come where they were imported (inCascade).
  const cssImports: string[] = [];
  if (outputCss) {
    const stored = cssStore(ctx._compiler);
    const { lib } = evaluated;
    const ordered = inCascade(scopes, result.collector.compiled);
    if (lib) {
      // A file created later must rebuild this module (persistent cache too).
      for (const f of collisionCandidates(file)) if (!fs.existsSync(f)) ctx.addMissingDependency(f);
      const colliding = collidingFiles(file);
      if (colliding.length) {
        throw new Error(
          `[vanilla-extract] ${relativePosix(root, file)} becomes ${path.basename(libCssFile(file)).replace(/\.css$/, '.{js,css}')} in the library output, and so would ${colliding.map((f) => relativePosix(root, f)).join(', ')}. Rename one of them.`,
        );
      }
      // Imports are relative to where the output goes (a symlinked entry's own path).
      const dir = path.dirname(outputPathOf(file, lib.entries));
      for (const item of ordered) {
        if (typeof item === 'string') {
          cssImports.push(...libCompiledCssImports(ctx, item, { key, root, file, dir, lib, stored }));
          continue;
        }
        for (const { cssFile, emit } of libCssImports([item], lib)) {
          cssImports.push(`import ${JSON.stringify(relativeImport(dir, cssFile))};`);
          if (!emit) continue;
          // A CSS file this style file emits, through Rsbuild's CSS pipeline.
          const hash = cssHash(emit.css);
          stored.set(hash, emit.css);
          const out = relativePosix(lib.rootDir, cssFile);
          const fileScope = emit.fileScope;
          const request = cssRequest({ key, root, packageName, fileScope, file, hash, resource: file, out });
          cssImports.push(`import ${JSON.stringify(request)};`);
        }
      }
    } else {
      for (const item of ordered) {
        if (typeof item === 'string') {
          cssImports.push(`import ${JSON.stringify(item)};`);
          continue;
        }
        const { fileScope, css } = item;
        const hash = cssHash(css);
        stored.set(hash, css);
        cssImports.push(`import ${JSON.stringify(cssRequest({ key, root, packageName, fileScope, file, hash }))};`);
      }
    }
  }
  const assetImports = new Map<string, string>();
  const mapString: StringMapper = (s) => {
    if (!ASSET_RE.test(s)) return s;
    ASSET_RE.lastIndex = 0;
    const parts: string[] = [];
    let last = 0;
    for (const m of s.matchAll(ASSET_RE)) {
      const abs = fromHex(m[1] as string);
      let id = assetImports.get(abs);
      if (!id) {
        id = `__ve_asset_${assetImports.size}`;
        assetImports.set(abs, id);
      }
      parts.push(JSON.stringify(s.slice(last, m.index)), id);
      last = m.index + m[0].length;
    }
    parts.push(JSON.stringify(s.slice(last)));
    return { code: `(${parts.join(' + ')})` };
  };
  const exports = moduleExports(result.exportsNs, detectSyntax(source).hasESM);
  const code = serializeVanillaModule(cssImports, exports, { rename, unusedCompositionRegex, mapString });
  const assets = [...assetImports].map(([abs, id]) => `import ${id} from ${JSON.stringify(abs)};`);
  return [...assets, code].join('\n');
}
