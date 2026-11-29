import fs from 'node:fs';
import path from 'node:path';
import { createRequire, isBuiltin } from 'node:module';
import hash from '@emotion/hash';
import { LAYER, RUNTIME_DIR, LOADER, STORE, STORE_NAME, CSS_TS, JS, VIRTUAL_CSS } from './constants.mjs';

const PLUGIN_VERSION = '0.0.0-spike.2';

function readPackageName(root) {
  try {
    return JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).name ?? '';
  } catch {
    return '';
  }
}

/**
 * @param {object} [options]
 * @param {'short' | 'debug' | ((o: { hash: string, debugId?: string, filePath: string, packageName?: string }) => string)} [options.identifiers]
 */
export function pluginVanillaExtract(options = {}) {
  return {
    name: 'rsbuild:vanilla-extract',
    setup(api) {
      const root = api.context.rootPath;
      const packageName = readPackageName(root);
      // One resolution root for every @vanilla-extract/* import inside the eval layer,
      // so the adapter set by the runtime and the one used by style() are the same instance.
      const veRequire = createRequire(path.join(root, 'package.json'));
      const veVersion = veRequire('@vanilla-extract/css/package.json').version;
      globalThis[STORE_NAME] ??= {};
      const ours = new WeakSet();

      // Plugin code and options are not tracked by the persistent cache (review: buildCache).
      api.modifyRsbuildConfig((config) => {
        const bc = config.performance?.buildCache;
        if (!bc) return;
        const digest = [
          `rsbuild-plugin-vanilla-extract@${PLUGIN_VERSION}`,
          `@vanilla-extract/css@${veVersion}`,
          JSON.stringify(options, (_, v) => (typeof v === 'function' ? v.toString() : v)),
        ];
        const base = bc === true ? {} : bc;
        config.performance.buildCache = { ...base, cacheDigest: [...(base.cacheDigest ?? []), ...digest] };
      });

      api.modifyRspackConfig((config, { isProd, environment }) => {
        const key = hash(`${root}\0${environment.name}`);
        const identifiers = options.identifiers ?? (isProd ? 'short' : 'debug');
        globalThis[STORE_NAME][key] = { identifiers, require: veRequire };
        const { target, emitCss } = environment.config.output;
        const outputCss = target !== 'node' || emitCss === true;
        const use = (mode, extra = {}) => [{ loader: LOADER, options: { mode, key, root, packageName, ...extra } }];

        const rules = [
          // Virtual CSS must survive `"sideEffects": false`.
          { test: VIRTUAL_CSS, sideEffects: true },
          // Everything evaluated at build time is side-effectful; a side-effect-free
          // module graph inside importModule panics Rspack 2.3.4 (review B1).
          { issuerLayer: LAYER, sideEffects: true },
          { test: RUNTIME_DIR, sideEffects: true, enforce: 'pre', use: use('runtime') },
          {
            test: CSS_TS,
            exclude: RUNTIME_DIR,
            enforce: 'pre',
            oneOf: [
              { issuerLayer: LAYER, use: use('scoped', { debug: identifiers === 'debug' }) },
              // Style files are side effects by nature (globalStyle-only files).
              { sideEffects: true, use: use('main', { outputCss }) },
            ],
          },
          // A clean module pipeline for the eval layer: no react-refresh, no client
          // dev transforms, no user loaders (review B3). Foreign rules are fenced off
          // in onAfterCreateCompiler below.
          {
            issuerLayer: LAYER,
            exclude: RUNTIME_DIR,
            oneOf: [
              {
                test: JS,
                include: [{ not: /[\\/]node_modules[\\/]/ }, /\.(?:ts|tsx|mts|cts)$/],
                type: 'javascript/auto',
                use: [
                  {
                    loader: 'builtin:swc-loader',
                    options: { detectSyntax: 'auto', isModule: 'unknown', jsc: { target: 'es2022' } },
                  },
                ],
              },
              { test: JS, type: 'javascript/auto' },
              { test: /\.json$/i, type: 'json' },
              // Images, fonts, ... become markers; the main loader turns them into real
              // imports / relative url()s in the main compilation (review M5).
              { type: 'javascript/auto', use: use('asset') },
            ],
          },
        ];
        for (const r of rules) ours.add(r);
        config.module.rules.unshift(...rules);

        // Externalize only @vanilla-extract/* and Node builtins; bundle the rest inside
        // the layer so aliases, tsconfig paths and file watching work (review M1, M2).
        const prev = config.externals ? [].concat(config.externals) : [];
        config.externals = [
          ({ request, contextInfo }, callback) => {
            if (contextInfo?.issuerLayer === LAYER && request && (request.startsWith('@vanilla-extract/') || isBuiltin(request))) {
              return callback(null, `var ${STORE}[${JSON.stringify(key)}].require(${JSON.stringify(request)})`);
            }
            callback();
          },
          ...prev,
        ];
      });

      // Some plugins insert rules from apply() (e.g. ReactRefreshRspackPlugin), after
      // modifyRspackConfig. Fence every foreign rule off from the eval layer and the runtime.
      api.onAfterCreateCompiler(({ compiler }) => {
        for (const c of compiler.compilers ?? [compiler]) {
          c.options.module.rules = c.options.module.rules.map((r) =>
            !r || typeof r !== 'object' || ours.has(r) ? r : { oneOf: [{ issuerLayer: LAYER }, { test: RUNTIME_DIR }, { rules: [r] }] },
          );
        }
      });
    },
  };
}
