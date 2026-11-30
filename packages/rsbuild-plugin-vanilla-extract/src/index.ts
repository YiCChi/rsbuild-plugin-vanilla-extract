import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

import hash from '@emotion/hash';
import type { RsbuildPlugin, Rspack } from '@rsbuild/core';

import { CSS_TS, JS, LAYER, LIB_CSS_LOADER, LOADER, PLUGIN_NAME, RUNTIME_DIR_RE } from './constants';
import { guardCssModules, hasCssLoaderUrlFalse } from './css-modules';
import { VIRTUAL_CSS } from './css-request';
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
  unmatchedDtsShim,
} from './lib-css';
import type { LoaderOptions } from './loader';
import { isEvalSwc, isOwnRule, markEvalSwc, markOwnRule } from './own-rules';
import { findPackageName, realPath, relativePosix } from './paths';
import { loadersOf } from './rules';
import { acquireEnvironmentStore, type EnvironmentStore, resolveVanillaExtract } from './store';
import { baseEvalSwcOptions, findSwcOptions, inheritSwcOptions } from './swc-options';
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
  /**
   * Which style files (`.css.ts`, `.css.js`, ...) the plugin compiles where the app imports
   * them, as an Rspack rule condition on their path. Default: all of them, node_modules
   * included. A style file outside it still runs with its own file scope when a style file
   * the plugin evaluates imports it.
   */
  include?: Rspack.RuleSetCondition;
  /**
   * Style files the plugin leaves to the normal JS pipeline, as an Rspack rule condition
   * on their path: e.g. a library's compiled output that is not recognized as such. When
   * a style file the plugin evaluates imports one of them, it runs as compiled output, and
   * the relative `.css` files it imports go into that style file's CSS.
   * Compiled output of the official integrations (it imports `.vanilla.css` files or
   * vanilla-extract runtimes, and no `@vanilla-extract/css`) is left alone without it.
   */
  exclude?: Rspack.RuleSetCondition;
}

// Every option of PluginVanillaExtractOptions, in the order the warning lists them: the
// type makes `tsc` fail when this and the interface differ.
const KNOWN: Record<keyof PluginVanillaExtractOptions, true> = {
  identifiers: true,
  externals: true,
  include: true,
  exclude: true,
};
const KNOWN_OPTIONS: ReadonlySet<string> = new Set(Object.keys(KNOWN));

// The official plugins' default style file filter (@vanilla-extract/integration's
// `cssFileFilter`), and this plugin's: a `test` with either changes nothing.
const DEFAULT_TESTS = new Set([
  String(/\.css\.(js|cjs|mjs|jsx|ts|tsx)(\?used)?$/),
  String(/\.css\.(js|cjs|mjs|jsx|ts|tsx)$/),
  String(CSS_TS),
]);

// Options of the official integrations (webpack, Vite, esbuild, Next.js, Rollup plugins)
// that this plugin does not take, and where their job is done instead. Values that ask for
// another build than this plugin's (`error`) are errors; the others warnings.
const FOREIGN_OPTIONS: Record<string, { error?: (value: unknown) => boolean; hint: string }> = {
  outputCss: {
    // `true` is what this plugin does for web environments.
    error: (v) => v === false,
    hint: 'CSS output follows Rsbuild: set `output.emitCss` (environments with `output.target: "node"` emit no CSS by default)',
  },
  // `false` is what this plugin does for server environments.
  emitCssInSsr: { error: (v) => v === true, hint: 'set `output.emitCss` on the server environment' },
  test: {
    error: (v) => !DEFAULT_TESTS.has(String(v)),
    hint: `the plugin compiles the files matching ${String(CSS_TS)}; the \`include\` / \`exclude\` options (Rspack rule conditions) narrow that set, they cannot add other file names`,
  },
  esbuildOptions: {
    hint: 'style files are compiled by Rspack with your Rsbuild config (`source.define`, `resolve.alias`, tsconfig paths)',
  },
  processCss: {
    hint: 'CSS goes through Rsbuild’s CSS pipeline (`tools.postcss`, `tools.lightningcssLoader`)',
  },
  allowRuntime: { hint: 'it has no equivalent here' },
  runtime: { hint: 'it has no equivalent here' },
  unstable_mode: { hint: 'it has no equivalent here' },
};

/**
 * Throws for options of other integrations whose value would change the build; returns
 * warnings for the rest. Options set to `undefined` are not set.
 */
function checkOptions(options: object): string[] {
  const warnings: string[] = [];
  for (const [key, value] of Object.entries(options)) {
    if (KNOWN_OPTIONS.has(key) || value === undefined) continue;
    const foreign = FOREIGN_OPTIONS[key];
    const known = [...KNOWN_OPTIONS].map((k) => `\`${k}\``).join(', ');
    const message = foreign
      ? `[vanilla-extract] pluginVanillaExtract() has no \`${key}\` option (an option of the official vanilla-extract plugins): ${foreign.hint}.`
      : `[vanilla-extract] pluginVanillaExtract() has no \`${key}\` option; it takes ${known}. The option is ignored.`;
    if (foreign?.error?.(value)) throw new Error(message);
    warnings.push(foreign ? `${message} The option is ignored.` : message);
  }
  return warnings;
}

/** Deterministic text of plugin options (functions by their source, RegExps as literals). */
const serializeOptions = (value: unknown): string =>
  JSON.stringify(value, (_, v) => (typeof v === 'function' || v instanceof RegExp ? v.toString() : v)) ?? '';

/** JSON with object keys sorted: the same text for the same options, whatever the key order. */
const stableStringify = (value: unknown): string =>
  JSON.stringify(value, (_, v) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : 1)))
      : v,
  ) ?? '';

type LoaderMode = LoaderOptions['mode'];

interface EnvState {
  key: string;
  entry: EnvironmentStore;
  /** SWC options of the eval layer's rule (`swc-options.ts`). */
  evalSwc: Record<string, unknown>;
  /** Environment emits CSS. */
  outputCss: boolean;
  /** Environment is an Rslib bundleless build. */
  bundleless: boolean;
  /** Bundleless environment with declarations, and whether it was already warned about. */
  dtsShims: boolean;
  dtsWarned: boolean;
}

// The key ends up in generated code and module identifiers, so it must be the same on every
// run (persistent cache) and must not depend on where the project is: published library
// output would differ between checkouts (module ids are hashes of identifiers). It is the
// package, environment, and everything that changes what evaluation sees (identifiers,
// the externals option, Rslib's bundleless mode and output root, relative to the project):
// two builds of one project in one process that differ in those get their own entries. A
// second root with the same ones in this process (two copies of a project built side by
// side) gets a key that includes its path.
const KEY_ROOTS = Symbol.for('rsbuild-plugin-vanilla-extract.key-roots');
type GlobalWithKeys = typeof globalThis & { [KEY_ROOTS]?: Map<string, string> };
interface KeyParts {
  identifiers: IdentifierOption;
  externals: LayerExternalsOption | undefined;
  bundleless: boolean;
  outBase: string | undefined;
}
function storeKey(root: string, packageName: string, environment: string, parts: KeyParts): string {
  const g = globalThis as GlobalWithKeys;
  g[KEY_ROOTS] ??= new Map();
  const options = serializeOptions(parts);
  const key = hash(`${packageName}\0${environment}\0${options}`);
  const owner = g[KEY_ROOTS].get(key);
  if (owner !== undefined && owner !== root) return hash(`${root}\0${environment}\0${options}`);
  g[KEY_ROOTS].set(key, root);
  return key;
}

export function pluginVanillaExtract(options: PluginVanillaExtractOptions = {}): RsbuildPlugin {
  const optionWarnings = checkOptions(options);
  return {
    name: PLUGIN_NAME,
    setup(api) {
      for (const w of optionWarnings) api.logger.warn(w);
      // Resolve root symlinks as Rspack reports module paths; file scopes (and class names) are relative to it.
      const root = realPath(api.context.rootPath);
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
      const identifiersFor = (isProd: boolean): IdentifierOption => options.identifiers ?? (isProd ? 'short' : 'debug');
      // Per-environment state for environments this instance serves. Store entries go
      // into globalThis when a compiler takes them: inspectConfig leaves nothing behind.
      const envs = new Map<string, EnvState>();

      // The persistent cache does not track plugin code and options,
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
        if ((config.module?.rules ?? []).some(isOwnRule)) {
          throw new Error(
            `[vanilla-extract] pluginVanillaExtract() is registered more than once for environment "${environment.name}". Register it once: in \`plugins\` (all environments) or in \`environments.${environment.name}.plugins\`.`,
          );
        }
        const identifiers = identifiersFor(isProd);
        // Same rule as Rsbuild's CSS pipeline (`emitCss ?? target === 'web'`): no CSS for
        // node / web-worker targets unless output.emitCss says so.
        const { target, emitCss } = environment.config.output;
        const outputCss = emitCss ?? target === 'web';
        // Rslib bundleless output (lib-css.ts): `<name>_css.js`, and with CSS, one CSS file
        // per file scope.
        const bundleless = api.isPluginExists(RSLIB_LIB_CSS_PLUGIN, { environment: environment.name });
        const rootDir = bundleless && outputCss ? libCssRootDir(config.module?.rules) : undefined;
        if (bundleless && outputCss && environment.config.output.injectStyles) {
          api.logger.warn(
            `[vanilla-extract] environment "${environment.name}" is an Rslib bundleless build with \`output.injectStyles: true\`, which is not supported in bundleless mode: CSS of shared style files is injected from generated chunks. Disable \`output.injectStyles\` or use bundle mode.`,
          );
        } else if (bundleless && outputCss && rootDir === undefined) {
          api.logger.warn(
            `[vanilla-extract] environment "${environment.name}" is an Rslib bundleless build, but its CSS rules have no Rslib libCssExtractLoader: style files keep the bundle-mode layout (CSS of shared style files in generated chunks).`,
          );
        }
        const key = storeKey(root, packageName, environment.name, {
          identifiers,
          externals: options.externals,
          bundleless,
          // Relative: the key must not depend on where the project is.
          outBase: rootDir === undefined ? undefined : relativePosix(root, rootDir),
        });
        const entry: EnvironmentStore = {
          identifiers,
          root,
          packageName,
          require: veRequire,
          requireExternal: createRequire(path.join(root, 'package.json')),
          ...(rootDir === undefined ? {} : { lib: { rootDir } }),
        };
        config.plugins ??= [];
        config.plugins.push(cssStorePlugin(environment.name), layerGuardPlugin());
        const dtsShims = bundleless && api.isPluginExists(RSLIB_DTS_PLUGIN, { environment: environment.name });
        if (bundleless) config.plugins.push(libOutputPlugin({ dtsShims }));
        const evalSwc = markEvalSwc(baseEvalSwcOptions());
        envs.set(environment.name, { key, entry, evalSwc, outputCss, bundleless, dtsShims, dtsWarned: false });
        const use = <M extends LoaderMode>(
          mode: M,
          extra: Omit<Extract<LoaderOptions, { mode: M }>, 'mode' | 'key'>,
        ): Rspack.RuleSetUseItem[] => [{ loader: LOADER, options: { mode, key, ...extra } }];

        const rules: Rspack.RuleSetRule[] = [
          // Virtual CSS must survive `"sideEffects": false`.
          { test: VIRTUAL_CSS, sideEffects: true },
          // Everything evaluated at build time is side-effectful; a side-effect-free
          // module graph inside importModule panics Rspack 2.3.4.
          { issuerLayer: LAYER, sideEffects: true },
          { test: RUNTIME_DIR_RE, sideEffects: true, enforce: 'pre', use: use('runtime', {}) },
          {
            test: CSS_TS,
            exclude: RUNTIME_DIR_RE,
            enforce: 'pre',
            oneOf: [
              // `include` / `exclude` decide which style files the main compilation compiles.
              // In the eval layer every style file runs with its file scope (an included one
              // may import one outside `include`), except compiled output: what `exclude`
              // names is taken as such, and its CSS imports come along (loader.ts).
              ...(options.exclude === undefined
                ? []
                : [{ issuerLayer: LAYER, include: options.exclude, use: use('compiled', {}) }]),
              { issuerLayer: LAYER, use: use('scoped', {}) },
              // Style files are side effects by nature (globalStyle-only files).
              {
                ...(options.include === undefined ? {} : { include: options.include }),
                ...(options.exclude === undefined ? {} : { exclude: options.exclude }),
                sideEffects: true,
                use: use('main', { outputCss, bundleless }),
              },
            ],
          },
          // A clean module pipeline for the eval layer: no react-refresh, no client
          // dev transforms, no user loaders. Foreign rules are fenced off
          // in onAfterCreateCompiler below.
          {
            issuerLayer: LAYER,
            exclude: RUNTIME_DIR_RE,
            oneOf: [
              {
                test: JS,
                include: [{ not: /[\\/]node_modules[\\/]/ }, /\.(?:ts|tsx|mts|cts)$/],
                type: 'javascript/auto',
                // Parser settings from Rsbuild's SWC options: on the final config, below.
                use: [{ loader: 'builtin:swc-loader', options: evalSwc }],
              },
              { test: JS, type: 'javascript/auto' },
              { test: /\.json$/i, type: 'json' },
              // Images, fonts, ... become markers; the main loader turns them into real
              // imports / relative url()s in the main compilation.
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
        for (const r of rules) markOwnRule(r);
        config.module ??= {};
        config.module.rules ??= [];
        config.module.rules.unshift(...rules);
      });

      // Externals, css-loader guards and the eval layer's SWC options, on the final Rspack
      // configs: after every plugin hook and `tools.rspack`, so that every external they add
      // is fenced off the eval layer. ExternalsPlugin instances among the config's plugins
      // are fenced too (their externals are read when the compiler first runs).
      api.onBeforeCreateCompiler({
        order: 'post',
        handler: ({ bundlerConfigs }) => {
          for (const config of bundlerConfigs) {
            const env = config.name === undefined ? undefined : envs.get(config.name);
            if (!env) continue;
            const { key } = env;
            // css-loader options of the final config (`tools.rspack` included) must never make
            // vanilla-extract CSS a CSS Module.
            guardCssModules(config.module?.rules);
            let evalSwc: Record<string, unknown> | undefined;
            for (const { loader, options: opts } of loadersOf(config.module?.rules)) {
              if (loader === 'builtin:swc-loader' && isEvalSwc(opts) && !Array.isArray(opts)) {
                evalSwc = opts as Record<string, unknown>;
                break;
              }
            }
            evalSwc ??= env.evalSwc;
            inheritSwcOptions(evalSwc, findSwcOptions(config.module?.rules, isOwnRule));
            // The persistent cache does not see the eval layer's options change (style
            // modules reach them through importModule), e.g. `source.decorators` set from an
            // environment variable: they are part of the cache version, like the digest above.
            const cache = config.cache;
            if (typeof cache === 'object' && cache.type === 'persistent') {
              cache.version = `${cache.version ?? ''}-ve-swc-${hash(stableStringify(evalSwc))}`;
            }
            if (env.outputCss && hasCssLoaderUrlFalse(config.module?.rules)) {
              api.logger.warn(
                `[vanilla-extract] environment "${config.name}": css-loader has \`url: false\` (tools.cssLoader.url). The url() of assets that style files use stays a path relative to the style file and is not emitted. Remove it, or use \`url: { filter }\` to leave other URLs alone.`,
              );
            }
            const own = [ownExternals(key, ownRequests), ...optionExternals(key, options.externals)];
            config.externals = env.bundleless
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
            if (env.bundleless) {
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

      // Declaration shims `<name>_css.d.cts` / `.d.mts` re-export `./<name>.css.cjs` / `.mjs`,
      // whose declarations are `<name>.css.d.cts` / `.d.mts` only with Rslib's
      // `dts.autoExtension`; without it, Rslib writes `<name>.css.d.ts`. Checked once the
      // declarations are written (rsbuild-plugin-dts waits for them in an earlier
      // onAfterBuild).
      api.onAfterBuild({
        order: 'post',
        handler: ({ environments }) => {
          for (const [name, env] of envs) {
            if (!env.dtsShims || env.dtsWarned) continue;
            const dist = environments[name]?.distPath;
            if (!dist || !fs.existsSync(dist)) continue;
            const shim = unmatchedDtsShim(dist);
            if (!shim) continue;
            env.dtsWarned = true;
            api.logger.warn(
              `[vanilla-extract] environment "${name}": ${shim.shim} re-exports the declarations of ${shim.module}, but Rslib wrote ${shim.written} instead (its \`dts.autoExtension\` is off). TypeScript does not find them for ${shim.js}: set \`dts: { autoExtension: true }\` in this lib config.`,
            );
          }
        },
      });

      // Some plugins insert rules from apply() (e.g. ReactRefreshRspackPlugin), after
      // modifyRspackConfig. Fence every foreign rule off from the eval layer and the runtime.
      api.onAfterCreateCompiler(({ compiler }) => {
        const compilers = 'compilers' in compiler ? compiler.compilers : [compiler];
        for (const c of compilers) {
          // The compiler holds its store entry until it closes (dev servers restart with new
          // configs); other instances with the same key may hold it too (store.ts).
          const name = c.options.name;
          const env = name === undefined ? undefined : envs.get(name);
          if (env) {
            const release = acquireEnvironmentStore(env.key, env.entry);
            c.hooks.shutdown.tap(PLUGIN_NAME, release);
          }
          c.options.module.rules = c.options.module.rules.map((r) => {
            if (!r || typeof r !== 'object' || isOwnRule(r)) return r;
            return markOwnRule({ oneOf: [{ issuerLayer: LAYER }, { test: RUNTIME_DIR_RE }, { rules: [r] }] });
          });
        }
      });
    },
  };
}
