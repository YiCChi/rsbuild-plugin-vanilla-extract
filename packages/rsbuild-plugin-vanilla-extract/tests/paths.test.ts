// Path handling on POSIX and Windows. The Windows cases run everywhere through path.win32.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { describe, expect, test } from '@rstest/core';

import { CSS_TS, ENTRY, ENTRY_RE, RUNTIME_DIR, RUNTIME_DIR_RE, SCRIPT_EXT_PATTERN } from '../src/constants';
import { cssUrl, pathKey, pathPattern, realPath, relativePosix, toPosix } from '../src/paths';

const win = path.win32;
const posix = path.posix;

describe('toPosix / relativePosix', () => {
  test('Windows separators become slashes; POSIX paths are left alone', () => {
    expect(toPosix('src\\a\\b.css.ts', win)).toBe('src/a/b.css.ts');
    // A backslash is a valid file name character on POSIX.
    expect(toPosix('src/a\\b.css.ts', posix)).toBe('src/a\\b.css.ts');
  });

  test('file scope paths are the same on Windows and POSIX', () => {
    expect(relativePosix('C:\\work\\app', 'C:\\work\\app\\src\\button.css.ts', win)).toBe('src/button.css.ts');
    expect(relativePosix('/work/app', '/work/app/src/button.css.ts', posix)).toBe('src/button.css.ts');
  });

  test('the drive letter case of the root does not change the file scope', () => {
    expect(relativePosix('c:\\work\\app', 'C:\\work\\app\\src\\button.css.ts', win)).toBe('src/button.css.ts');
    expect(relativePosix('C:\\Work\\App', 'c:\\work\\app\\src\\button.css.ts', win)).toBe('src/button.css.ts');
  });

  test('outside the root and on another drive', () => {
    expect(relativePosix('C:\\work\\app', 'C:\\work\\lib\\x.css.ts', win)).toBe('../lib/x.css.ts');
    expect(relativePosix('C:\\work\\app', 'D:\\lib\\x.css.ts', win)).toBe('D:/lib/x.css.ts');
    expect(relativePosix('\\\\server\\share\\app', '\\\\server\\share\\app\\src\\x.css.ts', win)).toBe('src/x.css.ts');
  });
});

describe('pathKey', () => {
  test('Windows: one key for every spelling of a file (case, separators, `.` and `..`)', () => {
    const key = pathKey('C:\\work\\app\\src\\a.css.ts', win);
    expect(pathKey('c:/work/app/src/a.css.ts', win)).toBe(key);
    expect(pathKey('C:\\Work\\App\\src\\.\\x\\..\\A.css.ts', win)).toBe(key);
    expect(pathKey('C:\\work\\app\\src\\b.css.ts', win)).not.toBe(key);
    expect(pathKey('D:\\work\\app\\src\\a.css.ts', win)).not.toBe(key);
  });

  test('POSIX: file names are case-sensitive; the path is resolved', () => {
    expect(pathKey('/app/src/./x/../a.css.ts', posix)).toBe('/app/src/a.css.ts');
    expect(pathKey('/app/src/A.css.ts', posix)).not.toBe(pathKey('/app/src/a.css.ts', posix));
  });
});

describe('cssUrl', () => {
  test('relative URLs start with ./ or ../', () => {
    expect(cssUrl('/app/src', '/app/src/logo.png', posix)).toBe('./logo.png');
    expect(cssUrl('/app/src', '/app/assets/logo.png', posix)).toBe('../assets/logo.png');
    // A file name that starts with a dot is still relative.
    expect(cssUrl('/app/src', '/app/src/.hidden.png', posix)).toBe('./.hidden.png');
    expect(cssUrl('C:\\app\\src', 'C:\\app\\src\\img\\logo.png', win)).toBe('./img/logo.png');
    expect(cssUrl('C:\\app\\src', 'C:\\app\\assets\\logo.png', win)).toBe('../assets/logo.png');
  });

  test('an asset on another drive stays absolute (no ./ in front)', () => {
    expect(cssUrl('C:\\app\\src', 'D:\\assets\\logo.png', win)).toBe('D:/assets/logo.png');
  });
});

describe('pathPattern', () => {
  test('POSIX: exact, prefix and case-sensitive', () => {
    const dir = pathPattern('/opt/plugin/runtime', { prefix: true }, posix);
    expect(dir.test('/opt/plugin/runtime/entry.js')).toBe(true);
    expect(dir.test('/opt/plugin/runtime')).toBe(true);
    expect(dir.test('/opt/plugin/runtime-other/entry.js')).toBe(false);
    expect(dir.test('/opt/Plugin/runtime/entry.js')).toBe(false);
    expect(dir.test('/x/opt/plugin/runtime/entry.js')).toBe(false);
    const file = pathPattern('/opt/plugin/runtime/entry.js', {}, posix);
    expect(file.test('/opt/plugin/runtime/entry.js')).toBe(true);
    expect(file.test('/opt/plugin/runtime/entry.jsx')).toBe(false);
  });

  test('Windows: drive letter and directory case, either separator, \\\\?\\ prefix', () => {
    const dir = pathPattern('C:\\Users\\me\\proj\\node_modules\\plugin\\dist\\runtime', { prefix: true }, win);
    for (const p of [
      'C:\\Users\\me\\proj\\node_modules\\plugin\\dist\\runtime\\entry.js',
      'c:\\users\\me\\proj\\node_modules\\plugin\\dist\\runtime\\entry.js',
      'C:/Users/me/proj/node_modules/plugin/dist/runtime/entry.js',
      '\\\\?\\C:\\Users\\me\\proj\\node_modules\\plugin\\dist\\runtime\\entry.js',
    ])
      expect(dir.test(p)).toBe(true);
    expect(dir.test('C:\\Users\\me\\proj\\node_modules\\plugin\\dist\\runtimes\\entry.js')).toBe(false);
    expect(dir.test('D:\\Users\\me\\proj\\node_modules\\plugin\\dist\\runtime\\entry.js')).toBe(false);
  });

  test('Windows: a \\\\?\\ prefix on the pattern itself, and UNC paths', () => {
    const verbatim = pathPattern('\\\\?\\C:\\p\\runtime\\entry.js', {}, win);
    expect(verbatim.test('C:\\p\\runtime\\entry.js')).toBe(true);
    const unc = pathPattern('\\\\server\\share\\p\\runtime', { prefix: true }, win);
    expect(unc.test('\\\\server\\share\\p\\runtime\\entry.js')).toBe(true);
    expect(unc.test('\\\\SERVER\\share\\p\\runtime\\entry.js')).toBe(true);
    expect(unc.test('C:\\server\\share\\p\\runtime\\entry.js')).toBe(false);
  });

  test('embedded: inside a request or module identifier', () => {
    const re = pathPattern('C:\\p\\dist\\css-loader.js', { embedded: true }, win);
    expect(re.test('css|c:\\p\\src\\a.css.ts.vanilla.css!=!c:\\p\\dist\\css-loader.js?key=k&hash=h!c:\\p\\a')).toBe(
      true,
    );
  });

  test('regex metacharacters in a path are literal', () => {
    const re = pathPattern('/opt/a+b (1)/[x]/runtime', { prefix: true }, posix);
    expect(re.test('/opt/a+b (1)/[x]/runtime/entry.js')).toBe(true);
    expect(re.test('/opt/aab (1)/x/runtime/entry.js')).toBe(false);
  });
});

describe('plugin constants on this platform', () => {
  test('the runtime and entry patterns match their own paths', () => {
    expect(RUNTIME_DIR_RE.test(ENTRY)).toBe(true);
    expect(RUNTIME_DIR_RE.test(path.join(RUNTIME_DIR, 'registry.js'))).toBe(true);
    expect(RUNTIME_DIR_RE.test(path.join(path.dirname(RUNTIME_DIR), 'loader.js'))).toBe(false);
    expect(ENTRY_RE.test(ENTRY)).toBe(true);
    expect(ENTRY_RE.test(path.join(RUNTIME_DIR, 'registry.js'))).toBe(false);
  });

  test('CSS_TS stays in sync with SCRIPT_EXT_PATTERN', () => {
    expect(CSS_TS.source).toBe(`\\.css\\.${SCRIPT_EXT_PATTERN}$`);
  });
});

describe('realPath', () => {
  test('resolves symlinks and falls back to the input path when missing', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 've-realpath-'));
    try {
      const target = path.join(dir, 'real');
      const link = path.join(dir, 'link');
      fs.mkdirSync(target);
      fs.symlinkSync(target, link, 'junction');
      expect(realPath(link)).toBe(fs.realpathSync(target));
      const missing = path.join(dir, 'does-not-exist');
      expect(realPath(missing)).toBe(missing);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
