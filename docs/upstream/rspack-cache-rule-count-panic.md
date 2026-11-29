# Draft: persistent cache panics when the config has fewer module rules than the cache (not filed)

Status: draft for web-infra-dev/rspack, not filed. Versions: @rspack/core 2.3.4,
Node.js 26.13.1, Linux x64.

## Summary

With `cache: { type: 'persistent' }`, a build whose `module.rules` has fewer rules than
the build that wrote the cache (same `cache.version`, same build dependencies) panics
while restoring it:

```
Panic occurred at runtime. Please file an issue on GitHub with the panic info and backtrace below: https://github.com/web-infra-dev/rspack/issues

thread 'tokio-14' panicked at <redacted>:0:0:
index out of bounds: the len is 21 but the index is 21
```

The process then hangs for about 10 seconds and aborts. Every later build panics the same
way until the cache directory is deleted. The other direction (fewer rules in the cache
than in the config) builds.

The rules differ without a change to any build dependency whenever the config depends
on something else, e.g. an environment variable. Rsbuild's cache version is
`rsbuild-<version>-<environment>-<mode>` plus `performance.buildCache.cacheDigest`, so
with Rslib (persistent cache on by default) `TARGET=node rslib build` followed by
`TARGET=web rslib build` panics as soon as a plugin adds rules that depend on the
target (seen with rsbuild-plugin-vanilla-extract, which works around it by putting the
target into `cacheDigest`).

## Reproduction (Rspack only)

`src/index.js`:

```js
export const a = 1;
```

`build.mjs`:

```js
import { rspack } from '@rspack/core';

const rules =
  process.env.RULES === 'two'
    ? [{ test: /\.css$/, type: 'css' }, { test: /\.js$/, type: 'javascript/auto' }]
    : [{ test: /\.js$/, type: 'javascript/auto' }];

const compiler = rspack({
  context: import.meta.dirname,
  mode: 'production',
  entry: './src/index.js',
  cache: {
    type: 'persistent',
    version: 'same',
    storage: { type: 'filesystem', directory: `${import.meta.dirname}/.cache` },
  },
  module: { rules },
});

compiler.run((err, stats) => {
  console.log(process.env.RULES, err ? err.message : stats.hasErrors() ? 'errors' : 'ok');
  compiler.close(() => {});
});
```

```sh
rm -rf .cache dist
RULES=two node build.mjs   # two ok
RULES=one node build.mjs   # panic: index out of bounds: the len is 21 but the index is 21
```

`RULES=one` then `RULES=two` builds both times.

## Expected

Either the cache entries that refer to a rule that no longer exists are dropped (the
module rebuilds), or the restore fails with an error that names the cause (for example
"the module rules changed since the cache was written; change cache.version"). A panic
followed by a hang, repeated on every build, leaves the user to guess that the cache
directory must be deleted.

## Notes

- The index (21 here, with one user rule) suggests a position in the full rule list,
  Rspack's default rules included, stored per module in the cache.
- Rsbuild could also include more of the environment config (at least `output.target`)
  in its cache version.
