// Replaces @vanilla-extract/integration's addFileScope (no mlly / dedent).

// Same patterns as mlly's detectSyntax (used by @vanilla-extract/integration),
// applied to the source with comments and string contents blanked out, also after `}`
// and `)` (minified code: `function f(){}export const a=1`).
const ESM_RE =
  /(?:^|[\s;})])(?:import[\s\w*,{}]*from|import\s*["'`*{]|export\b\s*(?:[*{]|default\b|class\b|type\b|interface\b|enum\b|function\b|const\b|var\b|let\b|async\s+function\b|declare\b|abstract\b))/m;
const IMPORT_META_RE = /(?<![\w$.])import\.meta\b/;
const CJS_RE = /(?:^|[\s;=(,!})])(?:module\.exports\b|exports\s*[.[]|require\s*\()/m;

export interface SyntaxInfo {
  hasESM: boolean;
  isMixed: boolean;
}

// Keywords after which a `/` starts a regular expression (an operand follows them).
const REGEX_KEYWORDS = new Set([
  'return',
  'typeof',
  'instanceof',
  'in',
  'of',
  'new',
  'delete',
  'void',
  'throw',
  'case',
  'do',
  'else',
  'yield',
  'await',
  'extends',
  'default',
]);
// Keywords whose `(...)` is followed by a statement, where a `/` starts a regex:
// `if (ok) /x/.test(s)`. After any other `)` it is a division: `f(x) / 2`.
const PAREN_KEYWORDS = new Set(['if', 'while', 'for', 'with']);
// Character classes by char code: the lexer looks at every character.
const isWordCode = (k: number): boolean =>
  (k >= 97 && k <= 122) || (k >= 65 && k <= 90) || (k >= 48 && k <= 57) || k === 95 || k === 36 || k >= 128;
const isWordStart = (c: string): boolean => {
  const k = c.charCodeAt(0);
  return isWordCode(k) && !(k >= 48 && k <= 57);
};
const isSpace = (c: string): boolean => {
  const k = c.charCodeAt(0);
  return k === 32 || (k >= 9 && k <= 13) || (k >= 128 && /\s/.test(c));
};
const SPACE = { test: isSpace };

/** Length of the escape sequence at `i` (a backslash): a line continuation `\` CR LF is three. */
const escapeLength = (s: string, i: number): number => (s[i + 1] === '\r' && s[i + 2] === '\n' ? 3 : 2);

/**
 * Blanks out comments and the contents of string, template and regex literals
 * (delimiters are kept, line breaks of block comments too), so keywords inside them
 * do not count. The expressions of templates (`${...}`) are code and kept as such,
 * nested templates included. A lexer, not a parser: whether a `/` starts a regex is
 * decided from the token before it.
 */
export function stripCommentsAndStrings(source: string): string {
  return lex(source, false);
}

// The last result of each mode: the loader asks several questions about one source
// (compiled output? ESM? exports? specifiers?), each of which lexes it.
const lexed: Array<{ source: string; code: string } | undefined> = [undefined, undefined];

/**
 * The lexer behind `stripCommentsAndStrings`. With `keepLength`, every blanked character
 * becomes a space (line breaks of block comments stay), so an index in the result is the
 * same index in `source`.
 */
function lex(source: string, keepLength: boolean): string {
  const slot = keepLength ? 1 : 0;
  const last = lexed[slot];
  if (last?.source === source) return last.code;
  const code = lexSource(source, keepLength);
  lexed[slot] = { source, code };
  return code;
}

function lexSource(source: string, keepLength: boolean): string {
  const n = source.length;
  const blank = (count: number): string => (keepLength && count > 0 ? ' '.repeat(count) : '');
  let out = '';
  let i = 0;
  // Brace depth in the code being read, and the depths of the enclosing code of every
  // template expression it is in (innermost last): a `}` at depth 0 closes `${`.
  let depth = 0;
  const templates: number[] = [];
  // For each open `(`: whether its `)` is followed by a statement (if / while / ...).
  const parens: boolean[] = [];
  // Whether a `/` here starts a regex, i.e. no operand comes right before it.
  let regex = true;
  // The word token right before the current one ('' after any other token), the one before
  // it, and the last character of the token before the current one.
  let word = '';
  let wordBefore = '';
  let last = '';
  // Whether the word token right before the current one is a property (`obj.if`).
  let property = false;

  // Reads template text from `i` up to its end (`` ` ``) or its next expression (`${`).
  const templateText = (): void => {
    const start = i;
    const text = (): string => blank(i - start);
    while (i < n) {
      const c = source[i];
      if (c === '\\') {
        i += escapeLength(source, i);
        continue;
      }
      if (c === '`') {
        out += `${text()}\``;
        i++;
        regex = false;
        return;
      }
      if (c === '$' && source[i + 1] === '{') {
        out += `${text()}\${`;
        i += 2;
        templates.push(depth);
        depth = 0;
        regex = true;
        return;
      }
      i++;
    }
    out += text();
  };

  while (i < n) {
    const c = source[i] as string;
    const next = source[i + 1];
    if (SPACE.test(c)) {
      out += c;
      i++;
      continue;
    }
    if (c === '/' && next === '/') {
      const start = i;
      while (i < n && source[i] !== '\n' && source[i] !== '\r') i++;
      out += blank(i - start);
      continue;
    }
    if (c === '/' && next === '*') {
      const end = source.indexOf('*/', i + 2);
      const stop = end === -1 ? n : end + 2;
      // Keep line breaks so `^` anchors still work.
      out += source.slice(i, stop).replace(/[^\r\n]/g, ' ');
      i = stop;
      continue;
    }
    const tokenWord = word;
    const tokenProperty = property;
    const lastWord = wordBefore;
    const before = last;
    wordBefore = word;
    word = '';
    property = false;
    last = c;
    if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < n) {
        const d = source[j];
        if (d === '\\') {
          j += escapeLength(source, j);
          continue;
        }
        if (d === c || d === '\n' || d === '\r') break;
        j++;
      }
      const closed = source[j] === c;
      out += keepLength ? `${c}${blank(j - i - 1)}${closed ? c : ''}` : `${c}${c}`;
      i = closed ? j + 1 : j;
      regex = false;
      continue;
    }
    if (c === '`') {
      out += '`';
      i++;
      templateText();
      continue;
    }
    if (c === '/') {
      // `</`: a JSX closing tag (`<div>hi</div>`), not a regex.
      if (regex && source[i - 1] !== '<') {
        let j = i + 1;
        let inClass = false;
        while (j < n) {
          const d = source[j];
          if (d === '\\') {
            j += 2;
            continue;
          }
          if (d === '\n' || d === '\r') break;
          if (d === '[') inClass = true;
          else if (d === ']') inClass = false;
          else if (d === '/' && !inClass) break;
          j++;
        }
        if (source[j] === '/') {
          out += keepLength ? `/${blank(j - i - 1)}/` : '/ /';
          i = j + 1;
          regex = false; // the flags, if any, are read as a word
          continue;
        }
        // No closing `/` on this line: not a regex after all.
      }
      out += c;
      i++;
      regex = true;
      continue;
    }
    if (isWordStart(c)) {
      let j = i + 1;
      while (j < n && isWordCode(source.charCodeAt(j))) j++;
      word = source.slice(i, j);
      out += word;
      i = j;
      last = source[j - 1] as string;
      // A property (`a.of`) is an operand, whatever its name.
      property = before === '.';
      regex = REGEX_KEYWORDS.has(word) && !property;
      continue;
    }
    if (c >= '0' && c <= '9') {
      let j = i + 1;
      while (j < n && (isWordCode(source.charCodeAt(j)) || source[j] === '.')) j++;
      out += source.slice(i, j);
      i = j;
      regex = false;
      continue;
    }
    if (c === '}' && depth === 0 && templates.length) {
      out += '}';
      i++;
      depth = templates.pop() as number;
      templateText();
      continue;
    }
    if (c === '!' && !regex && next !== '=') {
      // TypeScript's non-null assertion after an operand (`a[0]! / 2`): still an operand.
      out += c;
      i++;
      continue;
    }
    if ((c === '+' || c === '-') && next === c) {
      // Postfix after an operand (`x++ / 2`: a division follows), prefix otherwise.
      out += `${c}${c}`;
      i += 2;
      continue;
    }
    out += c;
    i++;
    if (c === '{') depth++;
    else if (c === '}') depth--;
    // A method named like a keyword (`obj.if(x) / 2`) is a call: a division follows.
    if (c === '(')
      parens.push(!tokenProperty && (PAREN_KEYWORDS.has(tokenWord) || (tokenWord === 'await' && lastWord === 'for')));
    // `}` may end a block (a statement follows) or an object literal: the former, as before.
    regex = c === ')' ? (parens.pop() ?? false) : c !== ']';
  }
  return out;
}

export function detectSyntax(source: string): SyntaxInfo {
  const code = stripCommentsAndStrings(source);
  const hasESM = ESM_RE.test(code) || IMPORT_META_RE.test(code);
  const hasCJS = CJS_RE.test(code);
  return { hasESM, isMixed: hasESM && hasCJS };
}

const OPEN: Record<string, string> = { '(': ')', '[': ']', '{': '}' };
const CLOSE = new Set([')', ']', '}']);
// Words that start a statement: a line break before one ends the declaration before it.
const STATEMENT_START =
  /(?:export|import|const|let|var|function|class|if|for|while|do|return|throw|try|switch|async|type|interface|enum|declare)\b/y;
// Last characters of a line that continue the expression on the next line, and first ones.
const CONTINUES_AFTER = new Set([...'=+-*/%&|^!<>?:,.([{~']);
const CONTINUES_BEFORE = /(?:[.?([+\-*/%=&|^<>,:`]|(?:as|satisfies|instanceof|in)\b)/y;
// What type arguments may contain (and a comparison usually does not fit in a short run).
const TYPE_ARGUMENT = /[\w$\s,.|&[\]{}:;?'"`()=>-]/;

/** Index of the bracket that closes the one at `start` in `code` (stripped), or the end of `code`. */
function closing(code: string, start: number): number {
  let depth = 0;
  for (let i = start; i < code.length; i++) {
    const c = code[i] as string;
    if (OPEN[c]) depth++;
    else if (CLOSE.has(c) && --depth === 0) return i;
  }
  return code.length;
}

/**
 * From the `<` at `start`, the index of the `>` that closes type arguments followed by `(`,
 * or -1 (a comparison). Looks at most 256 characters ahead, so scanning stays linear.
 */
function typeArgumentsEnd(code: string, start: number): number {
  let depth = 0;
  const stop = Math.min(code.length, start + 256);
  for (let i = start; i < stop; i++) {
    const c = code[i] as string;
    if (c === '<') depth++;
    else if (c === '>' && code[i - 1] !== '=') {
      if (--depth > 0) continue;
      let j = i + 1;
      while (j < code.length && SPACE.test(code[j] as string)) j++;
      return code[j] === '(' ? i : -1;
    } else if (!TYPE_ARGUMENT.test(c)) return -1;
  }
  return -1;
}

/** Splits `s` at the commas outside brackets. */
function topLevelParts(s: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let last = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i] as string;
    if (OPEN[c]) depth++;
    else if (CLOSE.has(c)) depth--;
    else if (c === ',' && depth === 0) {
      parts.push(s.slice(last, i));
      last = i + 1;
    }
  }
  parts.push(s.slice(last));
  return parts;
}

/**
 * From `i` (after a declarator's binding), the start of the next declarator of the same
 * declaration, or -1 when the declaration ends first. Skips a type annotation and the
 * initializer: up to a `,` outside brackets, or the end of the statement (`;`, a closing
 * bracket of the enclosing code, or a line break that ends it).
 */
function nextDeclarator(code: string, i: number): number {
  let depth = 0;
  let angle = 0; // `<...>` of a type annotation (before the `=`)
  let inType = false;
  for (; i < code.length; i++) {
    const c = code[i] as string;
    if (c === '=' && code[i + 1] === '>') {
      i++;
      continue;
    }
    if (OPEN[c]) {
      depth++;
      continue;
    }
    if (CLOSE.has(c)) {
      if (depth === 0) return -1;
      depth--;
      continue;
    }
    if (depth > 0) continue;
    if (c === ':' && !inType && angle === 0) inType = true;
    else if (inType && c === '<') angle++;
    else if (inType && c === '>' && angle > 0) angle--;
    else if (c === '=' && inType && angle === 0) inType = false;
    else if (angle > 0) continue;
    else if (c === ',') return i + 1;
    else if (c === ';') return -1;
    else if (c === '<' && !inType && /[\w$]/.test(code[i - 1] ?? '')) {
      // Type arguments of a call (`forwardRef<A, B>(`): skipped, their commas are not declarators.
      const end = typeArgumentsEnd(code, i);
      if (end !== -1) i = end;
    } else if (c === '\n') {
      let b = i - 1;
      while (b >= 0 && SPACE.test(code[b] as string)) b--;
      let a = i + 1;
      while (a < code.length && SPACE.test(code[a] as string)) a++;
      if (a >= code.length) return -1;
      STATEMENT_START.lastIndex = a;
      if (STATEMENT_START.test(code)) return -1;
      CONTINUES_BEFORE.lastIndex = a;
      if (CONTINUES_AFTER.has(code[b] ?? '') || CONTINUES_BEFORE.test(code)) continue;
      return -1;
    }
  }
  return -1;
}

const BINDING = /[A-Za-z_$][\w$]*/y;

/** Names a binding pattern's content (`[a, b]` / `{ a, b: c, d = 1 }`) declares; nested patterns are skipped. */
function patternNames(content: string, names: string[]): void {
  for (const part of topLevelParts(content)) {
    const id =
      (part.split(':').pop() ?? '')
        .split('=')[0]
        ?.trim()
        .replace(/^\.\.\./, '') ?? '';
    if (/^[A-Za-z_$][\w$]*$/.test(id)) names.push(id);
  }
}

// Names declared with `export const/let/var/function/class`, in source order, every
// declarator of a declaration (`export const a = x, b = y`). A ranking hint for the debug
// rename, not a parser: anything it misses falls back to alphabetical order.
export function declaredExportNames(source: string): string[] {
  const code = stripCommentsAndStrings(source);
  const names: string[] = [];
  const re =
    /(?<![\w$.])export\s+(?:(?:async\s+)?function\b\s*\*?\s*([A-Za-z_$][\w$]*)|class\s+([A-Za-z_$][\w$]*)|(?:const|let|var)\s+)/g;
  for (const m of code.matchAll(re)) {
    const named = m[1] ?? m[2];
    if (named) {
      names.push(named);
      continue;
    }
    let i = (m.index as number) + m[0].length;
    while (i !== -1) {
      while (i < code.length && SPACE.test(code[i] as string)) i++;
      const c = code[i];
      if (c === '[' || c === '{') {
        const end = closing(code, i);
        patternNames(code.slice(i + 1, end), names);
        i = end + 1;
      } else {
        BINDING.lastIndex = i;
        const id = BINDING.exec(code)?.[0];
        if (!id) break;
        names.push(id);
        i += id.length;
      }
      i = nextDeclarator(code, i);
    }
  }
  return names;
}

/**
 * Whether the module has a default export: `export default`, `export { x as default }`,
 * `export { default } from '...'`, `export * as default from '...'`. On the source with
 * comments and strings blanked.
 */
export function hasDefaultExport(source: string): boolean {
  const code = stripCommentsAndStrings(source);
  if (/(?<![\w$.])export\s+default\b/.test(code)) return true;
  if (/(?<![\w$.])export\s*\*\s*as\s+default\b/.test(code)) return true;
  for (const m of code.matchAll(/(?<![\w$.])export\s*\{([^}]*)\}/g)) {
    for (const part of (m[1] as string).split(',')) {
      if (
        part
          .trim()
          .split(/\s+as\s+/)
          .at(-1)
          ?.trim() === 'default'
      )
        return true;
    }
  }
  return false;
}

const IDENT = /^[A-Za-z_$][\w$]*$/;

/**
 * Local names behind the exported names of `export { local as exported }` lists
 * (re-exports `export { x } from '...'` are not local), for the debug rename: Babel's
 * debug ids name a value after its variable, so `const root = style(); export { root
 * as alias }` is `root`, and so is `export { root as default }`. Exported names that are
 * their own local name are left out. A tokenizer and a RegExp, not a parser.
 */
export function exportLocalNames(source: string): Record<string, string> {
  const locals: Record<string, string> = {};
  const code = stripCommentsAndStrings(source);
  for (const m of code.matchAll(/\bexport\s*\{([^}]*)\}(?!\s*from\b)/g)) {
    for (const part of (m[1] as string).split(',')) {
      const [local, exported] = part
        .trim()
        .split(/\s+as\s+/)
        .map((x) => x.trim());
      if (!local || !exported || local === exported) continue;
      if (IDENT.test(local) && IDENT.test(exported)) locals[exported] = local;
    }
  }
  return locals;
}

// A module specifier of import / export-from / dynamic import / require, on lexed code
// whose string contents are blanked to spaces (`lex(source, true)`).
// Each whitespace run is crossed by one `\s*` (no `\s*\(?\s*`): blanked comments are long
// runs, and two adjacent `\s*` would try every split of them.
const SPECIFIER = /(?<![\w$.])(?:from\s*|import\s*(?:\(\s*)?|require\s*\(\s*)(["'])[^"'\r\n]*\1/g;

/**
 * The module specifiers of import / export-from / dynamic import / require, as written:
 * found on lexed code, so a comment or a string that only looks like an import is none.
 */
export function moduleSpecifiers(source: string): string[] {
  const code = lex(source, true);
  return [...code.matchAll(SPECIFIER)].map((m) => {
    const end = (m.index as number) + m[0].length - 1;
    return source.slice(code.lastIndexOf(m[1] as string, end - 1) + 1, end);
  });
}

const FILE_SCOPE = '@vanilla-extract/css/fileScope';
// Runtimes that only compiled vanilla-extract output imports. Not
// `@vanilla-extract/sprinkles/createUtils`: compiled output imports it (for a
// `createMapValueFn` it exports), and so do source files (it is a public entry point).
const COMPILED_RUNTIME = /^@vanilla-extract\/(?:recipes\/createRuntimeFn|sprinkles\/createRuntimeSprinkles)$/;
// Entry points that source files and compiled output both import: no evidence either way.
const SHARED_RUNTIME = /^@vanilla-extract\/sprinkles\/createUtils$/;
// The CSS file of a scope, as the official plugins emit it: `x.css.ts.vanilla.css`, or
// with a hash from Rollup's `assetFileNames` (`[name]-[hash][extname]`, the default,
// `[name].[hash][extname]` or `[name]_[hash][extname]`).
const COMPILED_CSS = /\.vanilla(?:[-._][\w-]+)?\.css$/;
// A relative import of a CSS file.
const RELATIVE_CSS = /^\.\.?\/.*\.css(?:[?#].*)?$/;
// What only source files import: the style APIs of vanilla-extract's packages.
const SOURCE_PACKAGE = /^@vanilla-extract\/(?:css|recipes|sprinkles|dynamic)(?:\/|$)/;
// Calls of vanilla-extract style APIs (also through a module of the project).
const STYLE_CALL =
  /(?<![\w$.])(?:style|styleVariants|globalStyle|recipe|createTheme|createGlobalTheme|createThemeContract|createGlobalThemeContract|createVar|fallbackVar|assignVars|keyframes|globalKeyframes|fontFace|globalFontFace|layer|globalLayer|createContainer|createViewTransition|defineProperties|createSprinkles)\s*\(/;

/**
 * Whether a style file is the output of another vanilla-extract integration, already
 * compiled: e.g. `dist/button.css.js` of a library built by @vanilla-extract/rollup-plugin
 * (`preserveModules`), which imports `./button.css.js.vanilla.css` (or, with Rollup's
 * default asset names, `./assets/button.css.js.vanilla-<hash>.css`), a CSS file. It imports
 * such a CSS file or a runtime of compiled output, and nothing of what source files use:
 * no file scope, no style API of `@vanilla-extract/css`, recipes or sprinkles (runtime
 * entry points aside), no style API call. Such a module goes through the normal JS and CSS
 * pipeline: evaluated again, its CSS would be lost (and its recipes are no longer
 * serializable). Imports are read with the lexer: comments and strings do not count.
 */
export function isCompiledStyleModule(source: string): boolean {
  const specifiers = moduleSpecifiers(source);
  if (specifiers.includes(FILE_SCOPE)) return false;
  const runtime = (s: string) => COMPILED_RUNTIME.test(s) || SHARED_RUNTIME.test(s);
  if (specifiers.some((s) => SOURCE_PACKAGE.test(s) && !runtime(s))) return false;
  if (!specifiers.some((s) => COMPILED_CSS.test(s) || COMPILED_RUNTIME.test(s))) return false;
  return !STYLE_CALL.test(stripCommentsAndStrings(source));
}

/**
 * The CSS files a module known to be compiled imports (`isCompiledStyleModule`, or one the
 * `exclude` option leaves alone), as written: every relative `.css` specifier, whatever the
 * file is named (`assetFileNames: '[hash][extname]'` drops the `.vanilla`).
 */
export function compiledCssImports(source: string): string[] {
  return moduleSpecifiers(source).filter((s) => RELATIVE_CSS.test(s));
}

export interface AddFileScopeOptions {
  source: string;
  /** Posix path relative to the project root. */
  filePath: string;
  packageName?: string;
  /** ESM code appended after `endFileScope()`. */
  footer?: string;
  /** CJS code appended after `endFileScope()`. */
  cjsFooter?: string;
  /**
   * An expression for an object whose `pushedFileScopes` counts the file scopes set and not
   * ended yet: when the source throws, `endFileScope()` never runs, and whoever runs it
   * ends what is left (evaluate.ts).
   */
  counter?: string;
}

export function addFileScope({
  source,
  filePath,
  packageName,
  footer = '',
  cjsFooter = '',
  counter,
}: AddFileScopeOptions): string {
  const scopeArgs = `${JSON.stringify(filePath)}, ${JSON.stringify(packageName ?? '')}`;
  // Any ESM syntax makes it an ES module for Rspack, so the footer must be ESM too.
  const esm = detectSyntax(source).hasESM;

  const push = counter ? `${counter}.pushedFileScopes = (${counter}.pushedFileScopes || 0) + 1` : '';
  const popped = counter ? [`${counter}.pushedFileScopes -= 1;`] : [];

  if (moduleSpecifiers(source).includes(FILE_SCOPE)) {
    // Pre-compiled VE output (e.g. a library in node_modules): re-point its scope, the
    // first `setFileScope(...)` call of the code, and count it like our own.
    const code = lex(source, true);
    const call = /(?<![\w$])setFileScope\s*\(/.exec(code);
    let rescoped = source;
    if (call) {
      const open = call.index + call[0].length - 1;
      const close = closing(code, open);
      rescoped = `${source.slice(0, open)}(${scopeArgs})${push ? `, ${push}` : ''}${source.slice(close + 1)}`;
    }
    return [rescoped, ...(call ? popped : []), esm ? footer : cjsFooter].join('\n');
  }

  const pushed = push ? [`${push};`] : [];
  if (esm) {
    return [
      `import { setFileScope as __ve_setFileScope, endFileScope as __ve_endFileScope } from "@vanilla-extract/css/fileScope";`,
      `__ve_setFileScope(${scopeArgs});`,
      ...pushed,
      source,
      `__ve_endFileScope();`,
      ...popped,
      footer,
    ].join('\n');
  }
  return [
    `const __ve_fileScope = require("@vanilla-extract/css/fileScope");`,
    `__ve_fileScope.setFileScope(${scopeArgs});`,
    ...pushed,
    source,
    `__ve_fileScope.endFileScope();`,
    ...popped,
    cjsFooter,
  ].join('\n');
}
