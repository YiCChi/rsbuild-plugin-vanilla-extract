import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import type { Rspack } from '@rsbuild/core';
import { COLLECTOR, CSS_LOADER, ENTRY, LAYER, REGISTRY, STORE } from './constants';
import { addFileScope, declaredExportNames } from './file-scope';
import { type EvalResult, processEvalResult, type VanillaCssApi } from './process';
import { type StringMapper, serializeVanillaModule } from './serialize';
import { type EnvironmentStore, getEnvironmentStore } from './store';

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

const toPosix = (p: string) => p.split(path.sep).join('/');
const ASSET_RE = /__ve_asset_([0-9a-f]+)_/g;
const assetMarker = (abs: string) => `__ve_asset_${Buffer.from(abs).toString('hex')}_`;
const fromHex = (h: string) => Buffer.from(h, 'hex').toString();

// Same scheme as @vanilla-extract/integration: gzip above 1000 bytes, '#' flag.
export function serializeCss(css: string): string {
  return css.length > 1000 ? `#${zlib.gzipSync(css).toString('base64url')}` : Buffer.from(css).toString('base64url');
}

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

function friendlyError(err: unknown, file: string): unknown {
  const msg = String((err as Error | undefined)?.message ?? err);
  if (/await is only valid|top-level await|Top-level await/i.test(msg)) {
    return new Error(
      `[vanilla-extract] Top-level await is not supported in .css.ts files (${file}). Move the async work out of the style file.`,
      { cause: err },
    );
  }
  return err;
}

/** `@vanilla-extract/css` as seen by the eval layer: same `require`, same instance. */
function loadVanillaCss(store: EnvironmentStore): VanillaCssApi {
  const { transformCss } = store.require('@vanilla-extract/css/transformCss') as Pick<VanillaCssApi, 'transformCss'>;
  const { setAdapter, removeAdapter } = store.require('@vanilla-extract/css/adapter') as Omit<
    VanillaCssApi,
    'transformCss'
  >;
  return { transformCss, setAdapter, removeAdapter };
}

async function main(ctx: Context, { key, root, packageName, outputCss }: MainOptions): Promise<string> {
  const file = ctx.resourcePath;
  const store = getEnvironmentStore(key);
  let result: EvalResult;
  try {
    result = await ctx.importModule<EvalResult>(`${ENTRY}?ve-entry&file=${encodeURIComponent(file)}`, {
      layer: LAYER,
    });
  } catch (err) {
    throw friendlyError(err, file);
  }

  const { rename, scopes, unusedCompositionRegex } = processEvalResult({
    result,
    identifiers: store.identifiers,
    packageName,
    ve: loadVanillaCss(store),
    rewriteCss: (s, fileScope) => {
      const dir = path.dirname(path.resolve(root, fileScope.filePath));
      return s.replace(ASSET_RE, (_, h: string) => {
        const rel = toPosix(path.relative(dir, fromHex(h)));
        return rel.startsWith('.') ? rel : `./${rel}`;
      });
    },
  });

  const cssImports: string[] = [];
  if (outputCss) {
    for (const { fileScope, css } of scopes) {
      const scopeFile = path.resolve(root, fileScope.filePath);
      // Real resource = the scope's own source file: every importer then produces the same
      // request (dedupe), and chunking / cacheGroups / url() see that file, not a plugin file (review M5, M6).
      const resource = fs.existsSync(scopeFile) ? scopeFile : file;
      const request = `${scopeFile}.vanilla.css!=!${CSS_LOADER}?source=${serializeCss(css)}!${resource}`;
      cssImports.push(`import ${JSON.stringify(request)};`);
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
