import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { transformCss } from '@vanilla-extract/css/transformCss';
import * as nodeAdapter from '@vanilla-extract/css/adapter';
import { addFileScope, declaredExportNames } from './file-scope.mjs';
import { serializeVanillaModule } from './serialize.mjs';
import { buildRenameMap, createStringRenamer, mapDeep } from './rename.mjs';
import { LAYER, ENTRY, REGISTRY, CSS_LOADER, STORE, STORE_NAME } from './constants.mjs';

const toPosix = (p) => p.split(path.sep).join('/');
const ASSET_RE = /__ve_asset_([0-9a-f]+)_/g;
const assetMarker = (abs) => `__ve_asset_${Buffer.from(abs).toString('hex')}_`;
const fromHex = (h) => Buffer.from(h, 'hex').toString();

// Same scheme as @vanilla-extract/integration: gzip above 1000 bytes, '#' flag.
export function serializeCss(css) {
  return css.length > 1000
    ? `#${zlib.gzipSync(css).toString('base64url')}`
    : Buffer.from(css).toString('base64url');
}

export default function loader(source) {
  const opts = this.getOptions();
  const callback = this.async();
  run(this, source, opts).then(
    (code) => callback(null, code),
    (err) => callback(err),
  );
}

async function run(ctx, source, opts) {
  switch (opts.mode) {
    case 'runtime':
      return runtime(ctx, source, opts);
    case 'scoped':
      return scoped(ctx, source, opts);
    case 'asset':
      return `export default ${JSON.stringify(assetMarker(ctx.resourcePath))};`;
    case 'main':
      return main(ctx, opts);
    default:
      throw new Error(`unknown mode ${opts.mode}`);
  }
}

function runtime(ctx, source, { key }) {
  if (ctx.resourcePath !== ENTRY) return source; // registry.js
  const q = new URLSearchParams(ctx.resourceQuery.slice(1));
  if (q.has('ve-setup')) {
    return `
import { setAdapter } from '@vanilla-extract/css/adapter';
export const collector = { css: [], localClassNames: [], composed: [], used: [] };
setAdapter({
  appendCss: (css, fileScope) => { collector.css.push({ css, fileScope }); },
  registerClassName: (c) => { collector.localClassNames.push(c); },
  registerComposition: (c) => { collector.composed.push(c); },
  markCompositionUsed: (i) => { collector.used.push(i); },
  onEndFileScope() {},
  getIdentOption: () => ${STORE}[${JSON.stringify(key)}].identifiers,
});`;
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

function scoped(ctx, source, { root, packageName, debug }) {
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

function friendlyError(err, file) {
  const msg = String(err?.message ?? err);
  if (/await is only valid|top-level await|Top-level await/i.test(msg)) {
    return new Error(
      `[vanilla-extract] Top-level await is not supported in .css.ts files (${file}). Move the async work out of the style file.`,
      { cause: err },
    );
  }
  return err;
}

async function main(ctx, { key, root, packageName, outputCss }) {
  const file = ctx.resourcePath;
  const identifiers = globalThis[STORE_NAME][key].identifiers;
  let result;
  try {
    result = await ctx.importModule(`${ENTRY}?ve-entry&file=${encodeURIComponent(file)}`, { layer: LAYER });
  } catch (err) {
    throw friendlyError(err, file);
  }
  const { collector, exportsNs, registry } = result;

  // Debug names (design §4): rename on structured data, before transformCss escapes anything (review B4).
  const rename =
    identifiers === 'debug' ? createStringRenamer(buildRenameMap(registry, packageName)) : (s) => s;

  const byScope = new Map();
  for (const { css, fileScope } of collector.css) {
    const k = `${fileScope.filePath}$$$${fileScope.packageName ?? ''}`;
    if (!byScope.has(k)) byScope.set(k, { fileScope, cssObjs: [] });
    byScope.get(k).cssObjs.push(css);
  }
  const localClassNames = collector.localClassNames.map(rename);
  const composedClassLists = collector.composed.map((c) => ({
    identifier: rename(c.identifier),
    classList: rename(c.classList),
  }));
  const used = new Set(collector.used.map(rename));

  const cssImports = [];
  if (outputCss) {
    nodeAdapter.setAdapter({
      appendCss() {},
      registerClassName() {},
      registerComposition() {},
      markCompositionUsed() {},
      onEndFileScope() {},
      getIdentOption: () => identifiers,
    });
    try {
      for (const { fileScope, cssObjs } of byScope.values()) {
        const scopeFile = path.resolve(root, fileScope.filePath);
        const virtualPath = `${scopeFile}.vanilla.css`;
        const dir = path.dirname(virtualPath);
        const fix = (s) =>
          rename(s).replace(ASSET_RE, (_, h) => {
            const rel = toPosix(path.relative(dir, fromHex(h)));
            return rel.startsWith('.') ? rel : `./${rel}`;
          });
        const css = transformCss({
          localClassNames,
          composedClassLists,
          cssObjs: cssObjs.map((o) => mapDeep(o, fix)),
        }).join('\n');
        // Real resource = the scope's own source file: every importer then produces the same
        // request (dedupe), and chunking / cacheGroups / url() see that file, not a plugin file (review M5, M6).
        const resource = fs.existsSync(scopeFile) ? scopeFile : file;
        const request = `${virtualPath}!=!${CSS_LOADER}?source=${serializeCss(css)}!${resource}`;
        cssImports.push(`import ${JSON.stringify(request)};`);
      }
    } finally {
      nodeAdapter.removeAdapter();
    }
  }

  const unused = composedClassLists.filter((c) => !used.has(c.identifier)).map((c) => c.identifier);
  const unusedCompositionRegex = unused.length ? new RegExp(`(${unused.join('|')})\\s`, 'g') : null;

  const assetImports = new Map();
  const mapString = (s) => {
    const renamed = rename(s);
    if (!ASSET_RE.test(renamed)) return renamed;
    ASSET_RE.lastIndex = 0;
    const parts = [];
    let last = 0;
    for (const m of renamed.matchAll(ASSET_RE)) {
      const abs = fromHex(m[1]);
      if (!assetImports.has(abs)) assetImports.set(abs, `__ve_asset_${assetImports.size}`);
      parts.push(JSON.stringify(renamed.slice(last, m.index)), assetImports.get(abs));
      last = m.index + m[0].length;
    }
    parts.push(JSON.stringify(renamed.slice(last)));
    return { code: `(${parts.join(' + ')})` };
  };
  const code = serializeVanillaModule(cssImports, exportsNs, { unusedCompositionRegex, mapString });
  const assets = [...assetImports].map(([abs, id]) => `import ${id} from ${JSON.stringify(abs)};`);
  return [...assets, code].join('\n');
}
