import path from 'node:path';
import type { Rspack } from '@rsbuild/core';
import { COLLECTOR, ENTRY, REGISTRY, STORE } from './constants';
import { cssHash, cssRequest } from './css-loader';
import { cssStore } from './css-store';
import { ASSET_RE, assetMarker, type Evaluated, evaluateStyleFile, fromHex, toPosix } from './evaluate';
import { addFileScope, declaredExportNames } from './file-scope';
import { type StringMapper, serializeVanillaModule } from './serialize';
import { getEnvironmentStore } from './store';

interface BaseOptions {
  /** Store key of the current environment. */
  key: string;
  root: string;
  packageName: string;
}

export type ScopedOptions = BaseOptions & { mode: 'scoped'; debug: boolean };
export type MainOptions = BaseOptions & { mode: 'main'; outputCss: boolean };
export type LoaderOptions = (BaseOptions & { mode: 'runtime' | 'asset' }) | ScopedOptions | MainOptions;

type Context = Rspack.LoaderContext<LoaderOptions>;

export default function loader(this: Context, source: string): void {
  const opts = this.getOptions();
  const callback = this.async();
  run(this, source, opts).then(
    (code) => callback(null, code),
    (err: Error) => callback(err),
  );
}

async function run(ctx: Context, source: string, opts: LoaderOptions): Promise<string> {
  switch (opts.mode) {
    case 'runtime':
      return runtime(ctx, source, opts.key);
    case 'scoped':
      return scoped(ctx, source, opts);
    case 'asset':
      return `export default ${JSON.stringify(assetMarker(ctx.resourcePath))};`;
    case 'main':
      return main(ctx, opts);
    default:
      throw new Error(`unknown mode ${(opts as { mode: unknown }).mode}`);
  }
}

function runtime(ctx: Context, source: string, key: string): string {
  if (ctx.resourcePath !== ENTRY) return source; // registry.js, collector.js
  const q = new URLSearchParams(ctx.resourceQuery.slice(1));
  if (q.has('ve-setup')) {
    return `
import { setAdapter } from '@vanilla-extract/css/adapter';
import { createCollector } from ${JSON.stringify(COLLECTOR)};
const created = createCollector(() => ${STORE}[${JSON.stringify(key)}].identifiers);
export const collector = created.collector;
setAdapter(created.adapter);`;
  }
  if (q.has('ve-teardown')) {
    return `import { removeAdapter } from '@vanilla-extract/css/adapter';\nremoveAdapter();`;
  }
  if (q.has('ve-entry')) {
    // A stable plugin-owned entry: editing the user's file must not rebuild the entry itself (review B2).
    return `
export { collector } from ${JSON.stringify(`${ENTRY}?ve-setup`)};
export { registry } from ${JSON.stringify(REGISTRY)};
import * as exportsNs from ${JSON.stringify(q.get('file'))};
import ${JSON.stringify(`${ENTRY}?ve-teardown`)};
export { exportsNs };`;
  }
  throw new Error(`unexpected runtime request ${ctx.resource}`);
}

function scoped(ctx: Context, source: string, { root, packageName, debug }: ScopedOptions): string {
  const filePath = toPosix(path.relative(root, ctx.resourcePath));
  if (!debug) return addFileScope({ source, filePath, packageName });
  const args = `${JSON.stringify(filePath)}, ${JSON.stringify(declaredExportNames(source))}`;
  return addFileScope({
    source,
    filePath,
    packageName,
    footer: [
      `import * as __ve_self from ${JSON.stringify(ctx.resource)};`,
      `import { register as __ve_register } from ${JSON.stringify(REGISTRY)};`,
      `__ve_register(${args}, __ve_self);`,
    ].join('\n'),
    cjsFooter: `require(${JSON.stringify(REGISTRY)}).register(${args}, module.exports);`,
  });
}

async function main(ctx: Context, { key, root, packageName, outputCss }: MainOptions): Promise<string> {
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
    const rel = toPosix(path.relative(root, file));
    return `throw new Error(${JSON.stringify(`[vanilla-extract] ${rel} was not evaluated: a module it imports failed to build.`)});`;
  }
  const { result, rename, scopes, unusedCompositionRegex } = evaluated;

  // One import per file scope. The request names the CSS by hash; the CSS itself goes
  // to the compiler's CSS store, where the virtual CSS module reads it (css-loader.ts, design §7.2).
  const cssImports: string[] = [];
  if (outputCss) {
    const stored = cssStore(ctx._compiler);
    for (const { fileScope, css } of scopes) {
      const hash = cssHash(css);
      stored.set(hash, css);
      cssImports.push(`import ${JSON.stringify(cssRequest({ key, root, packageName, fileScope, file, hash }))};`);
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
  const code = serializeVanillaModule(cssImports, result.exportsNs, { rename, unusedCompositionRegex, mapString });
  const assets = [...assetImports].map(([abs, id]) => `import ${id} from ${JSON.stringify(abs)};`);
  return [...assets, code].join('\n');
}
