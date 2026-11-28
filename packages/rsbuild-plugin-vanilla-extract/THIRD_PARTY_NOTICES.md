# Third-party notices

This package contains code derived from the following projects.

## vanilla-extract

https://github.com/vanilla-extract-css/vanilla-extract

Derived parts:

- `src/serialize.ts`: port of `serializeVanillaModule` (`packages/integration/src/processVanillaFile.ts`).
- `src/file-scope.ts`: port of `addFileScope` (`packages/integration/src/addFileScope.ts`).
- `src/process.ts`, `src/loader.ts`: CSS grouping by file scope, unused-composition handling and the
  CSS serialization scheme of `processVanillaFile` / `serializeCss` (`packages/integration/src`).
- `src/rename.ts`: `debugFileName`, a copy of `getDebugFileName` (`packages/css/src/getDebugFileName.ts`).
- Tests marked `[upstream]` and the tests citing an upstream file are adapted from the vanilla-extract test suite.

  MIT License

  Copyright (c) 2021 SEEK

  Permission is hereby granted, free of charge, to any person obtaining a copy
  of this software and associated documentation files (the "Software"), to deal
  in the Software without restriction, including without limitation the rights
  to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
  copies of the Software, and to permit persons to whom the Software is
  furnished to do so, subject to the following conditions:

  The above copyright notice and this permission notice shall be included in all
  copies or substantial portions of the Software.

  THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
  IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
  FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
  AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
  LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
  OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
  SOFTWARE.
## mlly

https://github.com/unjs/mlly

`src/file-scope.ts`: the ESM / CommonJS detection patterns follow mlly's `detectSyntax`
(which `@vanilla-extract/integration` uses), under the MIT License, Copyright (c) Pooya Parsa
<pooya@pi0.io>. The license text is the same as above.
