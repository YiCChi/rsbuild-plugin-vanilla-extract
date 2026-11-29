// debugFileName must match vanilla-extract's internal getDebugFileName, or the
// rename cannot tell a file's own debug prefix from an explicit debug id.
//
// The table starts with the cases of vanilla-extract
// `packages/css/src/getDebugFileName.test.ts`; each row is also checked against
// the installed @vanilla-extract/css by reading the prefix it puts on a
// generated identifier.
import { describe, expect, test } from '@rstest/core';
import { generateIdentifier } from '@vanilla-extract/css';
import { removeAdapter, setAdapter } from '@vanilla-extract/css/adapter';
import { endFileScope, setFileScope } from '@vanilla-extract/css/fileScope';

import { debugFileName } from '../src/rename';

/** The debug file name VE itself derives for `filePath` (identifier prefix before `__`). */
function veDebugFileName(filePath: string): string {
  setAdapter({
    appendCss() {},
    registerClassName() {},
    registerComposition() {},
    markCompositionUsed() {},
    onEndFileScope() {},
    getIdentOption: () => 'debug',
  });
  try {
    setFileScope(filePath, 'pkg');
    try {
      const id = generateIdentifier();
      const sep = id.lastIndexOf('__');
      return sep === -1 ? '' : id.slice(0, sep);
    } finally {
      endFileScope();
    }
  } finally {
    removeAdapter();
  }
}

const cases: Array<{ name: string; input: string; expected: string; upstream?: true }> = [
  // From upstream getDebugFileName.test.ts
  {
    name: 'longPath',
    input:
      'node_modules/.pnpm/braid-design-system@32.23.0_@types+react@18.3.3_babel-plugin-macros@3.1.0_react-dom@18.3.1_re_ctndskkf4y74v2qksfjwfz6ezy/node_modules/braid-design-system/dist/lib/components/ButtonDir/Button.css.mjs',
    expected: 'Button',
    upstream: true,
  },
  {
    name: 'emojiPath',
    input: 'node_modules/my_package/dist/👨‍👩‍👦Test🎉Dir👨‍🚀/Test🎉File👨‍🚀.css.ts',
    expected: 'Test🎉File👨‍🚀',
    upstream: true,
  },
  {
    name: 'loneSurrogates',
    input: 'node_modules/my_package/dist/Test\uD801Dir/Test\uDC01File.css.ts',
    expected: 'Test\uDC01File',
    upstream: true,
  },
  { name: 'noExtension', input: 'node_modules/my_package/dist/TestDir/TestFile', expected: '', upstream: true },
  { name: 'singleFileSparator', input: 'src/Button.css.ts', expected: 'Button', upstream: true },
  { name: 'noDir', input: 'myFile.css.ts', expected: 'myFile', upstream: true },
  { name: 'dottedFileName', input: 'src/Button.vanilla.css.ts', expected: 'Button_vanilla', upstream: true },
  { name: 'dottedDirName', input: 'src/my.components/index.css.ts', expected: 'my_components', upstream: true },
  // Ours
  { name: 'index file in nested dirs', input: 'src/components/card/index.css.ts', expected: 'card' },
  { name: 'index file at top level dir', input: 'card/index.css.ts', expected: 'card' },
  { name: 'index file with no dir', input: 'index.css.ts', expected: 'index' },
  // VE keeps the dots when there is no directory (the spike replaced them; fixed in M1a).
  { name: 'dotted name, no slash', input: 'my.card.css.ts', expected: 'my.card' },
  { name: 'dotted name in nested dir', input: 'src/a/b/my.card.css.ts', expected: 'my_card' },
  { name: 'last .css wins', input: 'src/x.css/theme.css.ts', expected: 'theme' },
  { name: '.css.js extension', input: 'lib/box.css.js', expected: 'box' },
  { name: 'pre-compiled library path', input: 'node_modules/lib/dist/index.css.mjs', expected: 'dist' },
];

describe('debugFileName', () => {
  for (const { name, input, expected, upstream } of cases) {
    test(`${upstream ? '[upstream] ' : ''}${name}`, () => {
      expect(debugFileName(input)).toStrictEqual(expected);
      expect(debugFileName(input)).toStrictEqual(veDebugFileName(input));
    });
  }
});
