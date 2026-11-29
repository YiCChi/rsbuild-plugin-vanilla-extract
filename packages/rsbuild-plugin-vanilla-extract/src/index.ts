import fs from 'node:fs';
import path from 'node:path';
import hash from '@emotion/hash';
import type { RsbuildPlugin, Rspack } from '@rsbuild/core';
import { CSS_TS, JS, LAYER, LOADER, PLUGIN_NAME, RUNTIME_DIR_RE, VIRTUAL_CSS } from './constants';
import { cssStorePlugin } from './css-store';
import {
  builtinRequests,
  fenceExternals,
  isExternalsPlugin,
  layerExternals,
  ownExternals,
  vanillaCssRequests,
} from './externals';
import { layerGuardPlugin } from './layer-guard';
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

// The key ends up in generated code, so it must be the same on every run (persistent
// cache). It includes the identifiers so that two Rsbuild instances on the same root
// and environment name with different settings do not share a store entry.
const storeKey = (root: string, environment: string, identifiers: IdentifierOption): string =>
  hash(`${root}\0${environment}\0${serializeOptions(identifiers)}`);

export function pluginVanillaExtract(options: PluginVanillaExtractOptions = {}): RsbuildPlugin {
  return {
    name: PLUGIN_NAME,
    setup(api) {
      const root = realRoot(api.context.rootPath);
      const packageName = readPackageName(root);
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

      // The persistent cache does not track plugin code and options (review: buildCache),
      // and Rsbuild's cache version does not include the target. Rspack 2.3.4 panics when
      // it restores a cache written with more module rules than the current config has
      // ("index out of bounds"), which a target switch through an environment variable
      // (same config file) did: the plugin's rules differ per target.
      api.modifyEnvironmentConfig((config) => {
        const bc = config.performance.buildCache;
        if (!bc) return;
        const { target, emitCss } = config.output;
        const digest = [
          `rsbuild-plugin-vanilla-extract@${__PLUGIN_VERSION__}`,
          `@vanilla-extract/css@${veVersion}`,
          serializeOptions(options),
          `target=${target}`,
          `emitCss=${String(emitCss)}`,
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
        const key = storeKey(root, environment.name, identifiers);
        keys.set(environment.name, key);
        store[key] = { identifiers, root, packageName, require: veRequire };
        config.plugins ??= [];
        config.plugins.push(cssStorePlugin(environment.name), layerGuardPlugin());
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
          { test: RUNTIME_DIR_RE, sideEffects: true, enforce: 'pre', use: use('runtime', {}) },
          {
            test: CSS_TS,
            exclude: RUNTIME_DIR_RE,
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
        for (const r of rules) ownRules().add(r);
        config.module ??= {};
        config.module.rules ??= [];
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
            config.externals = layerExternals(ownExternals(key, ownRequests), config.externals);
            for (const plugin of config.plugins ?? []) {
              if (isExternalsPlugin(plugin)) plugin.externals = fenceExternals(plugin.externals);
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
