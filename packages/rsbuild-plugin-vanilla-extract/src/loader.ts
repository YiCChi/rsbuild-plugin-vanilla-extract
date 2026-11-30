import path from 'node:path';

import type { Rspack } from '@rsbuild/core';

import { COLLECTOR, ENTRY_RE, EVAL_SETUP, EVAL_TEARDOWN, REGISTRY, storeExpr } from './constants';
import { cssHash, cssRequest } from './css-request';
import { cssStore } from './css-store';
import { assetMarker, type Evaluated, evaluateStyleFile, matchAssets } from './evaluate';
import {
  addFileScope,
  compiledCssImports,
  declaredExportNames,
  detectSyntax,
  exportLocalNames,
  isCompiledStyleModule,
} from './file-scope';
import { assembleLibCssImports } from './lib-css';
import { relativePosix } from './paths';
import { inCascade } from './process';
import { type StringMapper, serializeVanillaModule } from './serialize';
import { getEnvironmentStore } from './store';

interface BaseOptions {
  /** Store key of the current environment. */
  key: string;
}

export type MainOptions = BaseOptions & {
  mode: 'main';
  outputCss: boolean;
  /** Rslib bundleless output: a published file of its own. */
  bundleless?: boolean;
};
export type LoaderOptions = (BaseOptions & { mode: 'runtime' | 'scoped' | 'asset' | 'compiled' }) | MainOptions;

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
      return isCompiledStyleModule(source) ? compiledInLayer(ctx, source) : scoped(ctx, source, opts.key);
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
const store = ${storeExpr(key)};
const created = createCollector(() => store.identifiers);
export const collector = created.collector;
setAdapter(created.adapter);
store.pushedAdapters = (store.pushedAdapters || 0) + 1;`;
  }
  if (q.has('ve-teardown')) {
    return `import { removeAdapter } from '@vanilla-extract/css/adapter';
const store = ${storeExpr(key)};
removeAdapter();
store.pushedAdapters -= 1;`;
  }
  if (q.has('ve-entry')) {
    // A stable plugin-owned entry: editing the user's file must not rebuild the entry itself.
    return `
export { collector } from ${JSON.stringify(EVAL_SETUP)};
export { registry } from ${JSON.stringify(REGISTRY)};
import * as exportsNs from ${JSON.stringify(q.get('file'))};
import ${JSON.stringify(EVAL_TEARDOWN)};
export { exportsNs };`;
  }
  throw new Error(`unexpected runtime request ${ctx.resource}`);
}

function scoped(ctx: Context, source: string, key: string): string {
  const { root, packageName, identifiers } = getEnvironmentStore(key);
  const filePath = relativePosix(root, ctx.resourcePath);
  // File scopes are counted like adapters (`?ve-setup`): see releaseAdapters in evaluate.ts.
  const counter = storeExpr(key);
  if (identifiers !== 'debug') return addFileScope({ source, filePath, packageName, counter });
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
  const setup = JSON.stringify(EVAL_SETUP);
  const note = `.compiled.push({ at: __ve_collector.css.length, files: ${JSON.stringify(files)} });`;
  return detectSyntax(source).hasESM
    ? `${source}\nimport { collector as __ve_collector } from ${setup};\n__ve_collector${note}`
    : `${source}\nconst __ve_collector = require(${setup}).collector;\n__ve_collector${note}`;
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

async function main(ctx: Context, source: string, { key, outputCss }: MainOptions): Promise<string> {
  const file = ctx.resourcePath;
  const store = getEnvironmentStore(key);
  const { root, packageName } = store;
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
  let cssImports: string[] = [];
  if (outputCss) {
    const stored = cssStore(ctx._compiler);
    const { lib } = evaluated;
    const ordered = inCascade(scopes, result.collector.compiled);
    if (lib) {
      cssImports = assembleLibCssImports(ctx, ordered, { key, lib, stored });
    } else {
      for (const item of ordered) {
        if (typeof item === 'string') {
          cssImports.push(`import ${JSON.stringify(item)};`);
          continue;
        }
        const { fileScope, css, resource } = item;
        const hash = cssHash(css);
        stored.set(hash, css);
        cssImports.push(
          `import ${JSON.stringify(cssRequest({ key, root, packageName, fileScope, file, hash, resource }))};`,
        );
      }
    }
  }
  const assetImports = new Map<string, string>();
  const mapString: StringMapper = (s) => {
    const matches = matchAssets(s);
    if (!matches.length) return s;
    const parts: string[] = [];
    let last = 0;
    for (const m of matches) {
      let id = assetImports.get(m.abs);
      if (!id) {
        id = `__ve_asset_${assetImports.size}`;
        assetImports.set(m.abs, id);
      }
      parts.push(JSON.stringify(s.slice(last, m.index)), id);
      last = m.index + m.length;
    }
    parts.push(JSON.stringify(s.slice(last)));
    return { code: `(${parts.join(' + ')})` };
  };
  const exports = moduleExports(result.exportsNs, detectSyntax(source).hasESM);
  const code = serializeVanillaModule(cssImports, exports, { rename, unusedCompositionRegex, mapString });
  const assets = [...assetImports].map(([abs, id]) => `import ${id} from ${JSON.stringify(abs)};`);
  return [...assets, code].join('\n');
}
