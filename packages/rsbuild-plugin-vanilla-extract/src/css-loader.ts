// The virtual CSS module of one file scope. Its request (css-request.ts) carries a hash
// of the CSS, not the CSS itself (design §4: development module ids are named after the
// request, so the CSS would be repeated in every reference to the module).
//
// The main loader puts each scope's CSS in the compiler's CSS store (css-store.ts) under
// its hash before it returns the import, and this loader reads it back. Because the
// hash is part of the request, a module is never served CSS other than the CSS its
// request names: when the CSS changes the request changes, and a cached module (memory
// or persistent cache) is reused only for the same CSS.
//
// When the store has no entry (a new process restored the importing style module from
// the persistent cache while this module rebuilds, e.g. because a loader dependency of
// the CSS pipeline changed), the loader evaluates <resource> itself and takes that
// scope's CSS. That path calls importModule from inside CssExtractRspackPlugin's own
// importModule, which works during the main build, but not when Rspack rebuilds the
// extracted module ahead of it in watch mode ("Module executor stopped"); css-store.ts
// keeps the entries such a rebuild needs.
import type { Rspack } from '@rsbuild/core';
import type { FileScope } from '@vanilla-extract/css';

import { cssHash, parseCssQuery } from './css-request';
import { cssStore } from './css-store';
import { evaluateStyleFile, scopeKey } from './evaluate';
import { relativePosix } from './paths';
import { type EnvironmentStore, getEnvironmentStore } from './store';

export default function vanillaCssLoader(this: Rspack.LoaderContext): void {
  const callback = this.async();
  run(this).then(
    (css) => callback(null, css),
    (err: Error) => callback(err),
  );
}

async function run(ctx: Rspack.LoaderContext): Promise<string> {
  const query = parseCssQuery(typeof ctx.query === 'string' ? ctx.query : '');
  const store = getEnvironmentStore(query.key);
  const css = cssStore(ctx._compiler);
  const stored = css.get(query.hash);
  if (stored !== undefined) return stored;

  const file = ctx.resourcePath;
  const text = await scopeCss(ctx, file, store, query.fileScope);
  const hash = cssHash(text);
  css.set(hash, text);
  // The sources changed since the importing module was built: this module is about to
  // be dropped (the importer's new request names the new hash). Do not cache it under
  // a hash it does not match.
  if (hash !== query.hash) ctx.cacheable(false);
  return text;
}

async function scopeCss(
  ctx: Rspack.LoaderContext,
  file: string,
  store: EnvironmentStore,
  fileScope: FileScope | undefined,
): Promise<string> {
  const wantedScope = fileScope ?? { filePath: relativePosix(store.root, file), packageName: store.packageName };
  const wanted = scopeKey(wantedScope);
  const { scopes } = await evaluateStyleFile(ctx, file, store);
  const scope = scopes.find((s) => scopeKey(s.fileScope) === wanted);
  if (!scope) {
    ctx.emitWarning(
      new Error(
        `[vanilla-extract] evaluating ${relativePosix(store.root, file)} produced no CSS for file scope "${wantedScope.filePath}"${wantedScope.packageName ? ` (package "${wantedScope.packageName}")` : ''}; its virtual CSS module is empty.`,
      ),
    );
  }
  return scope?.css ?? '';
}
