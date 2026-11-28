import fs from 'node:fs';
import { isBuiltin } from 'node:module';
import path from 'node:path';
import hash from '@emotion/hash';
import type { RsbuildPlugin, Rspack } from '@rsbuild/core';
import { CSS_TS, JS, LAYER, LOADER, PLUGIN_NAME, RUNTIME_DIR, STORE, VIRTUAL_CSS } from './constants';
import { cssStorePlugin } from './css-store';
import type { LoaderOptions } from './loader';
import { environmentStores, resolveVanillaExtract } from './store';
import type { IdentifierOption } from './types';

export { PLUGIN_NAME } from './constants';
export type { IdentifierFunctionArgs, IdentifierOption } from './types';

declare const __PLUGIN_VERSION__: string;

export interface PluginVanillaExtractOptions {
  /**
   * How vanilla-extract generates identifiers.
   * Defaults to `'debug'` in development and `'short'` in production.
   */
  identifiers?: IdentifierOption;
}

function readPackageName(root: string): string {
  try {
    return JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).name ?? '';
  } catch {
    return '';
  }
}

/** Deterministic text of plugin options (functions by their source). */
const serializeOptions = (value: unknown): string =>
  JSON.stringify(value, (_, v) => (typeof v === 'function' ? v.toString() : v)) ?? '';

type LoaderMode = LoaderOptions['mode'];
type ExternalsFunction = Extract<Rspack.ExternalItem, (...args: never[]) => unknown>;

export function pluginVanillaExtract(options: PluginVanillaExtractOptions = {}): RsbuildPlugin {
  return {
    name: PLUGIN_NAME,
    setup(api) {
      const root = api.context.rootPath;
      const packageName = readPackageName(root);
      // One resolution root for @vanilla-extract/css, used by the eval layer and by the
      // loader's transformCss, so the adapter set by the runtime and the one used by
      // style() are the same instance.
      const { require: veRequire, version: veVersion } = resolveVanillaExtract(root, import.meta.url);
      const store = environmentStores();
      const ours = new WeakSet<object>();

      // Plugin code and options are not tracked by the persistent cache (review: buildCache).
      api.modifyRsbuildConfig((config) => {
        const bc = config.performance?.buildCache;
        if (!bc || !config.performance) return;
        const digest = [
          `rsbuild-plugin-vanilla-extract@${__PLUGIN_VERSION__}`,
          `@vanilla-extract/css@${veVersion}`,
          serializeOptions(options),
        ];
        const base = bc === true ? {} : bc;
        config.performance.buildCache = { ...base, cacheDigest: [...(base.cacheDigest ?? []), ...digest] };
      });

      api.modifyRspackConfig((config, { isProd, environment }) => {
        const identifiers = options.identifiers ?? (isProd ? 'short' : 'debug');
        // The key ends up in generated code, so it must be the same on every run (persistent
        // cache). It includes the identifiers so that two Rsbuild instances on the same root
        // and environment name with different settings do not share a store entry.
        const key = hash(`${root}\0${environment.name}\0${serializeOptions(identifiers)}`);
        store[key] = { identifiers, root, packageName, require: veRequire };
        config.plugins ??= [];
        config.plugins.push(cssStorePlugin(environment.name));
        // Same rule as Rsbuild's CSS pipeline (`emitCss ?? target === 'web'`): no CSS for
        // node / web-worker targets unless output.emitCss says so.
        const { target, emitCss } = environment.config.output;
        const outputCss = emitCss ?? target === 'web';
        const use = <M extends LoaderMode>(
          mode: M,
          extra: Omit<Extract<LoaderOptions, { mode: M }>, 'mode' | 'key' | 'root' | 'packageName'>,
        ): Rspack.RuleSetUseItem[] => [{ loader: LOADER, options: { mode, key, root, packageName, ...extra } }];

        const rules: Rspack.RuleSetRule[] = [
          // Virtual CSS must survive `"sideEffects": false`.
          { test: VIRTUAL_CSS, sideEffects: true },
          // Everything evaluated at build time is side-effectful; a side-effect-free
          // module graph inside importModule panics Rspack 2.3.4 (review B1).
          { issuerLayer: LAYER, sideEffects: true },
          { test: RUNTIME_DIR, sideEffects: true, enforce: 'pre', use: use('runtime', {}) },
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
              { type: 'javascript/auto', use: use('asset', {}) },
            ],
          },
        ];
        for (const r of rules) ours.add(r);
        config.module ??= {};
        config.module.rules ??= [];
        config.module.rules.unshift(...rules);

        // Externalize @vanilla-extract/css (the adapter and file scope must be one instance)
        // and Node builtins. Bundle the rest inside the layer, including other
        // @vanilla-extract/* packages (recipes, sprinkles, ...), which then resolve from the
        // importing file: aliases, tsconfig paths, workspace packages and file watching
        // work (review M1, M2).
        const prev: Rspack.ExternalItem[] = config.externals
          ? ([] as Rspack.ExternalItem[]).concat(config.externals)
          : [];
        const veExternals: ExternalsFunction = ({ request, contextInfo }, callback) => {
          if (
            contextInfo?.issuerLayer === LAYER &&
            request &&
            (request === '@vanilla-extract/css' || request.startsWith('@vanilla-extract/css/') || isBuiltin(request))
          ) {
            return callback(undefined, `var ${STORE}[${JSON.stringify(key)}].require(${JSON.stringify(request)})`);
          }
          callback();
        };
        config.externals = [veExternals, ...prev];
      });

      // Some plugins insert rules from apply() (e.g. ReactRefreshRspackPlugin), after
      // modifyRspackConfig. Fence every foreign rule off from the eval layer and the runtime.
      api.onAfterCreateCompiler(({ compiler }) => {
        const compilers = 'compilers' in compiler ? compiler.compilers : [compiler];
        for (const c of compilers) {
          c.options.module.rules = c.options.module.rules.map((r) =>
            !r || typeof r !== 'object' || ours.has(r)
              ? r
              : { oneOf: [{ issuerLayer: LAYER }, { test: RUNTIME_DIR }, { rules: [r] }] },
          );
        }
      });
    },
  };
}
