// Module Federation `shared` / `consumes` apply to every module, eval layer included,
// and Rspack 2.3.4 cannot scope them by layer. In the layer, a shared package becomes a
// consume-shared module, which importModule executes without a share scope: the style
// file sees `undefined` (wrong CSS, no error) or fails later with an unrelated
// TypeError. Fail at that point with the reason instead.
import type { Rspack } from '@rsbuild/core';

const PLUGIN = 'rsbuild-plugin-vanilla-extract:layer-guard';
const SHARED_RE = /^consume(?:-| )shared module \(([^)]*)\) (.+?)@/;

export class SharedModuleInStyleFileError extends Error {
  override name = 'SharedModuleInStyleFileError';
}

/** The error for module `id` executed at build time, if it is a consume-shared module. */
export function federatedModuleError(id: string): Error | undefined {
  const shared = SHARED_RE.exec(id);
  if (shared) {
    return new SharedModuleInStyleFileError(
      `[vanilla-extract] A style file (or a module it imports) imports "${shared[2]}", which Module Federation shares (shareScope "${shared[1]}"). Style files run at build time, where shared modules cannot be loaded. Remove "${shared[2]}" from \`shared\`, or do not import it from .css.ts files.`,
    );
  }
  return undefined;
}

/** Rspack plugin: fail build-time execution (importModule) of consume-shared modules. */
export function layerGuardPlugin(): Rspack.RspackPluginInstance {
  return {
    apply(compiler) {
      compiler.hooks.thisCompilation.tap(PLUGIN, (compilation) => {
        compilation.hooks.executeModule.tap(PLUGIN, (data) => {
          const id = (data as { moduleObject?: { id?: unknown } }).moduleObject?.id;
          const err = typeof id === 'string' ? federatedModuleError(id) : undefined;
          if (err) throw err;
        });
      });
    },
  };
}
