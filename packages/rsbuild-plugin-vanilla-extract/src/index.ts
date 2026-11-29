import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import hash from '@emotion/hash';
import type { RsbuildPlugin, Rspack } from '@rsbuild/core';
import { CSS_TS, JS, LAYER, LIB_CSS_LOADER, LOADER, PLUGIN_NAME, RUNTIME_DIR_RE, VIRTUAL_CSS } from './constants';
import { guardCssModules, hasCssLoaderUrlFalse } from './css-modules';
import { cssStorePlugin } from './css-store';
import {
  builtinRequests,
  fenceExternals,
  isExternalsPlugin,
  type LayerExternalsOption,
  layerExternals,
  optionExternals,
  ownExternals,
  vanillaCssRequests,
} from './externals';
import { layerGuardPlugin } from './layer-guard';
import {
  type LibCssLoaderOptions,
  libCssExternal,
  libCssRootDir,
  libExternalResult,
  libJsName,
  libOutputPlugin,
  RSLIB_ASSET_PLUGIN,
  RSLIB_DTS_PLUGIN,
  RSLIB_LIB_CSS_PLUGIN,
} from './lib-css';
import type { LoaderOptions } from './loader';
import { findPackageName } from './paths';
import { environmentStores, resolveVanillaExtract } from './store';
import type { IdentifierOption } from './types';

export { PLUGIN_NAME } from './constants';
export type { LayerExternalsOption } from './externals';
export type { IdentifierFunctionArgs, IdentifierOption } from './types';

declare const __PLUGIN_VERSION__: string;

export interface PluginVanillaExtractOptions {
  /**
   * How vanilla-extract generates identifiers.
   * Defaults to `'debug'` in development and `'short'` in production.
   */
  identifiers?: IdentifierOption;
  /**
   * Packages that style files load with Node's `require` (resolved from the project
   * root) instead of bundling them for evaluation: strings match a request exactly,
   * RegExps test it. For packages that cannot be bundled, e.g. ones that read files
   * next to their own code or load native addons. Applies to evaluation only, never to
   * the output.
   */
  externals?: LayerExternalsOption;
}

/**
 * The project root with symlinks resolved, as Rspack reports module paths: file scopes
 * (and so class names) are paths relative to it, and must not depend on how the root
 * was spelled. JavaScript's realpath, not the native one: on Windows the native one
 * also expands 8.3 short names, which Rspack's resolver keeps.
 */
function realRoot(root: string): string {
  try {
    return fs.realpathSync(root);
  } catch {
    return root;
  }
}

/** Deterministic text of plugin options (functions by their source, RegExps as literals). */
const serializeOptions = (value: unknown): string =>
  JSON.stringify(value, (_, v) => (typeof v === 'function' || v instanceof RegExp ? v.toString() : v)) ?? '';

type LoaderMode = LoaderOptions['mode'];

// Rules added by any instance of the plugin, and the fences around foreign rules. One
// set for all instances: with environment-level plugins (`environments.<name>.plugins`,
// Rstest projects) every instance sees the compilers of all environments, and must
// neither fence another instance's rules (its runtime rule would never apply) nor
// fence a fence again.
const OWN_RULES = Symbol.for('rsbuild-plugin-vanilla-extract.rules');
type GlobalWithRules = typeof globalThis & { [OWN_RULES]?: WeakSet<object> };
function ownRules(): WeakSet<object> {
  const g = globalThis as GlobalWithRules;
  g[OWN_RULES] ??= new WeakSet();
  return g[OWN_RULES];
}

// The key ends up in generated code and module identifiers, so it must be the same on every
// run (persistent cache) and must not depend on where the project is: published library
// output would differ between checkouts (module ids are hashes of identifiers). It is the
// package, environment and identifiers; a second root with the same ones in this process
// (two copies of a project built side by side) gets a key that includes its path.
const KEY_ROOTS = Symbol.for('rsbuild-plugin-vanilla-extract.key-roots');
type GlobalWithKeys = typeof globalThis & { [KEY_ROOTS]?: Map<string, string> };
function storeKey(root: string, packageName: string, environment: string, identifiers: IdentifierOption): string {
  const g = globalThis as GlobalWithKeys;
  g[KEY_ROOTS] ??= new Map();
  const options = serializeOptions(identifiers);
  const key = hash(`${packageName}\0${environment}\0${options}`);
  const owner = g[KEY_ROOTS].get(key);
  if (owner !== undefined && owner !== root) return hash(`${root}\0${environment}\0${options}`);
  g[KEY_ROOTS].set(key, root);
  return key;
}

export function pluginVanillaExtract(options: PluginVanillaExtractOptions = {}): RsbuildPlugin {
  return {
    name: PLUGIN_NAME,
    setup(api) {
      const root = realRoot(api.context.rootPath);
      const packageName = findPackageName(root);
      // One resolution root for @vanilla-extract/css, used by the eval layer and by the
      // loader's transformCss, so the adapter set by the runtime and the one used by
      // style() are the same instance.
      const {
        require: veRequire,
        version: veVersion,
        exports: veExports,
      } = resolveVanillaExtract(root, import.meta.url);
      const ownRequests = [...vanillaCssRequests(veExports), ...builtinRequests()];
      const store = environmentStores();
      const identifiersFor = (isProd: boolean): IdentifierOption => options.identifiers ?? (isProd ? 'short' : 'debug');
      // Store key of each environment this instance serves.
      const keys = new Map<string, string>();
      // Environments that are Rslib bundleless builds.
      const bundlelessEnvs = new Set<string>();
      // Environments that emit CSS.
      const cssEnvs = new Set<string>();

      // The persistent cache does not track plugin code and options (review: buildCache),
      // and Rsbuild's cache version does not include the target. Rspack 2.3.4 panics when
      // it restores a cache written with more module rules than the current config has
      // ("index out of bounds"), which a target switch through an environment variable
      // (same config file) did: the plugin's rules differ per target.
      // Rslib's bundleless mode adds a rule too (lib-css.ts); Rslib registers its CSS plugin
      // for bundleless environments only.
      api.modifyEnvironmentConfig((config, { name }) => {
        const bc = config.performance.buildCache;
        if (!bc) return;
        const { target, emitCss, injectStyles } = config.output;
        const digest = [
          `rsbuild-plugin-vanilla-extract@${__PLUGIN_VERSION__}`,
          `@vanilla-extract/css@${veVersion}`,
          serializeOptions(options),
          `target=${target}`,
          `emitCss=${String(emitCss)}`,
          `injectStyles=${String(injectStyles)}`,
          `bundleless=${String(api.isPluginExists(RSLIB_LIB_CSS_PLUGIN, { environment: name }))}`,
        ];
        const base = bc === true ? {} : bc;
        config.performance.buildCache = { ...base, cacheDigest: [...(base.cacheDigest ?? []), ...digest] };
      });

      api.modifyRspackConfig((config, { isProd, environment }) => {
        // Two registrations for one environment would evaluate every style file twice,
        // the last one winning. A plugin in `plugins` applies to every environment, one in
        // `environments.<name>.plugins` to that environment: use one or the other.
        if ((config.module?.rules ?? []).some((r) => !!r && typeof r === 'object' && ownRules().has(r))) {
          throw new Error(
            `[vanilla-extract] pluginVanillaExtract() is registered more than once for environment "${environment.name}". Register it once: in \`plugins\` (all environments) or in \`environments.${environment.name}.plugins\`.`,
          );
        }
        const identifiers = identifiersFor(isProd);
        const key = storeKey(root, packageName, environment.name, identifiers);
        keys.set(environment.name, key);
        // Same rule as Rsbuild's CSS pipeline (`emitCss ?? target === 'web'`): no CSS for
        // node / web-worker targets unless output.emitCss says so.
        const { target, emitCss } = environment.config.output;
        const outputCss = emitCss ?? target === 'web';
        if (outputCss) cssEnvs.add(environment.name);
        // Rslib bundleless output (lib-css.ts): `<name>_css.js`, and with CSS, one CSS file
        // per file scope.
        const bundleless = api.isPluginExists(RSLIB_LIB_CSS_PLUGIN, { environment: environment.name });
        const rootDir = bundleless && outputCss ? libCssRootDir(config.module?.rules) : undefined;
        if (bundleless) {
          bundlelessEnvs.add(environment.name);
          if (outputCss && !environment.config.output.injectStyles && rootDir === undefined) {
            api.logger.warn(
              `[vanilla-extract] environment "${environment.name}" is an Rslib bundleless build, but its CSS rules have no Rslib libCssExtractLoader: style files keep the bundle-mode layout (CSS of shared style files in generated chunks).`,
            );
          }
        }
        store[key] = {
          identifiers,
          root,
          packageName,
          require: veRequire,
          requireExternal: createRequire(path.join(root, 'package.json')),
          ...(rootDir === undefined ? {} : { lib: { rootDir } }),
        };
        config.plugins ??= [];
        config.plugins.push(cssStorePlugin(environment.name), layerGuardPlugin());
        if (bundleless) {
          const dtsShims = api.isPluginExists(RSLIB_DTS_PLUGIN, { environment: environment.name });
          config.plugins.push(libOutputPlugin({ dtsShims }));
        }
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
          { test: RUNTIME_DIR_RE, sideEffects: true, enforce: 'pre', use: use('runtime', {}) },
          {
            test: CSS_TS,
            exclude: RUNTIME_DIR_RE,
            enforce: 'pre',
            oneOf: [
              { issuerLayer: LAYER, use: use('scoped', { debug: identifiers === 'debug' }) },
              // Style files are side effects by nature (globalStyle-only files).
              { sideEffects: true, use: use('main', { outputCss, bundleless }) },
            ],
          },
          // A clean module pipeline for the eval layer: no react-refresh, no client
          // dev transforms, no user loaders (review B3). Foreign rules are fenced off
          // in onAfterCreateCompiler below.
          {
            issuerLayer: LAYER,
            exclude: RUNTIME_DIR_RE,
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
        // Rslib (lib-css.ts): ahead of the CSS extraction loader on the virtual CSS modules.
        if (
          outputCss &&
          (rootDir !== undefined || api.isPluginExists(RSLIB_ASSET_PLUGIN, { environment: environment.name }))
        ) {
          const libOptions: LibCssLoaderOptions = rootDir === undefined ? {} : { rootDir, root };
          rules.push({ test: VIRTUAL_CSS, enforce: 'post', use: [{ loader: LIB_CSS_LOADER, options: libOptions }] });
        }
        for (const r of rules) ownRules().add(r);
        config.module ??= {};
        config.module.rules ??= [];
        guardCssModules(config.module.rules);
        config.module.rules.unshift(...rules);
      });

      // Externals, on the final Rspack configs: after every plugin hook and `tools.rspack`,
      // so that every external they add is fenced off the eval layer. ExternalsPlugin
      // instances among the config's plugins are fenced too (their externals are read
      // when the compiler first runs).
      api.onBeforeCreateCompiler({
        order: 'post',
        handler: ({ bundlerConfigs }) => {
          for (const config of bundlerConfigs) {
            const key = config.name === undefined ? undefined : keys.get(config.name);
            if (!key) continue;
            if (cssEnvs.has(config.name as string) && hasCssLoaderUrlFalse(config.module?.rules)) {
              api.logger.warn(
                `[vanilla-extract] environment "${config.name}": css-loader has \`url: false\` (tools.cssLoader.url). The url() of assets that style files use stays a path relative to the style file and is not emitted. Remove it, or use \`url: { filter }\` to leave other URLs alone.`,
              );
            }
            const own = [ownExternals(key, ownRequests), ...optionExternals(key, options.externals)];
            config.externals = bundlelessEnvs.has(config.name as string)
              ? layerExternals(
                  own,
                  [libCssExternal, ...([] as Rspack.ExternalItem[]).concat(config.externals ?? [])],
                  libExternalResult,
                )
              : layerExternals(own, config.externals);
            for (const plugin of config.plugins ?? []) {
              if (isExternalsPlugin(plugin)) plugin.externals = fenceExternals(plugin.externals);
            }
            // Bundleless: `<name>.css.js` would be compiled again by any vanilla-extract
            // integration of a consumer. On the final config, after `tools.rspack`.
            if (bundlelessEnvs.has(config.name as string)) {
              config.output ??= {};
              const filename = config.output.filename;
              config.output.filename = (pathData, assetInfo) => {
                const template =
                  typeof filename === 'function' ? filename(pathData, assetInfo) : (filename ?? '[name].js');
                const name = pathData.chunk?.name;
                return name && libJsName(name) !== name ? template.replaceAll('[name]', libJsName(name)) : template;
              };
            }
          }
        },
      });

      // Some plugins insert rules from apply() (e.g. ReactRefreshRspackPlugin), after
      // modifyRspackConfig. Fence every foreign rule off from the eval layer and the runtime.
      api.onAfterCreateCompiler(({ compiler }) => {
        const own = ownRules();
        const compilers = 'compilers' in compiler ? compiler.compilers : [compiler];
        for (const c of compilers) {
          c.options.module.rules = c.options.module.rules.map((r) => {
            if (!r || typeof r !== 'object' || own.has(r)) return r;
            const fenced = { oneOf: [{ issuerLayer: LAYER }, { test: RUNTIME_DIR_RE }, { rules: [r] }] };
            own.add(fenced);
            return fenced;
          });
        }
      });
    },
  };
}
