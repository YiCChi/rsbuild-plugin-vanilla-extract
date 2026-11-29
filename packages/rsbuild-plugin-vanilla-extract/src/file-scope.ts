// Replaces @vanilla-extract/integration's addFileScope (no mlly / dedent).

// Same patterns as mlly's detectSyntax (used by @vanilla-extract/integration),
// applied to the source with comments and string contents blanked out.
const ESM_RE =
  /(?:^|[\s;])(?:import[\s\w*,{}]*from|import\s*["'`*{]|export\b\s*(?:[*{]|default\b|class\b|type\b|interface\b|enum\b|function\b|const\b|var\b|let\b|async\s+function\b|declare\b|abstract\b))/m;
const IMPORT_META_RE = /(?<![\w$.])import\.meta\b/;
const CJS_RE = /(?:^|[\s;=(,!])(?:module\.exports\b|exports\s*[.[]|require\s*\()/m;

export interface SyntaxInfo {
  hasESM: boolean;
  isMixed: boolean;
}

// Characters after which a `/` starts a regular expression rather than a division.
const REGEX_PRECEDERS = new Set([...'(,=:[!&|?{};+-*%<>~^']);
const REGEX_KEYWORDS = /(?:^|[^\w$])(?:return|typeof|instanceof|in|of|new|delete|void|throw|case|do|else|yield|await)$/;

/**
 * Blanks out comments and the contents of string, template and regex literals
 * (delimiters are kept), so keywords inside them do not count. A tokenizer, not
 * a parser: `${}` expressions inside templates are blanked too.
 */
export function stripCommentsAndStrings(source: string): string {
  let out = '';
  let i = 0;
  const n = source.length;
  let last = ''; // last significant (non-space) output character
  while (i < n) {
    const c = source[i] as string;
    const next = source[i + 1];
    if (c === '/' && next === '/') {
      const end = source.indexOf('\n', i);
      i = end === -1 ? n : end;
      continue;
    }
    if (c === '/' && next === '*') {
      const end = source.indexOf('*/', i + 2);
      const stop = end === -1 ? n : end + 2;
      // Keep line breaks so `^` anchors still work.
      out += source.slice(i, stop).replace(/[^\n]/g, ' ');
      i = stop;
      continue;
    }
    if (c === '"' || c === "'" || c === '`') {
      let j = i + 1;
      let depth = 0;
      while (j < n) {
        const d = source[j];
        if (d === '\\') {
          j += 2;
          continue;
        }
        if (c === '`') {
          if (d === '$' && source[j + 1] === '{') {
            depth++;
            j += 2;
            continue;
          }
          if (d === '}' && depth > 0) depth--;
          else if (d === '`' && depth === 0) break;
        } else if (d === c || d === '\n') break;
        j++;
      }
      out += `${c}${c}`;
      last = c;
      i = j + 1;
      continue;
    }
    if (c === '/' && (last === '' || REGEX_PRECEDERS.has(last) || REGEX_KEYWORDS.test(out.trimEnd()))) {
      let j = i + 1;
      let inClass = false;
      while (j < n) {
        const d = source[j];
        if (d === '\\') {
          j += 2;
          continue;
        }
        if (d === '\n') break;
        if (d === '[') inClass = true;
        else if (d === ']') inClass = false;
        else if (d === '/' && !inClass) break;
        j++;
      }
      out += '/ /';
      last = '/';
      i = j + 1;
      continue;
    }
    out += c;
    if (!/\s/.test(c)) last = c;
    i++;
  }
  return out;
}

export function detectSyntax(source: string): SyntaxInfo {
  const code = stripCommentsAndStrings(source);
  const hasESM = ESM_RE.test(code) || IMPORT_META_RE.test(code);
  const hasCJS = CJS_RE.test(code);
  return { hasESM, isMixed: hasESM && hasCJS };
}

// Names declared with `export const/let/var/function/class`, in source order.
// A ranking hint for the debug rename, not a parser: anything it misses falls
// back to alphabetical order.
export function declaredExportNames(source: string): string[] {
  const names: string[] = [];
  const re = /export\s+(?:const|let|var|function\*?|class)\s+(?:([A-Za-z_$][\w$]*)|\[([^\]]*)\]|\{([^}]*)\})/g;
  for (const m of source.matchAll(re)) {
    if (m[1]) names.push(m[1]);
    for (const group of [m[2], m[3]]) {
      if (!group) continue;
      for (const part of group.split(',')) {
        const id = (part.split(':').pop() ?? '').split('=')[0]?.trim() ?? '';
        if (/^[A-Za-z_$][\w$]*$/.test(id)) names.push(id);
      }
    }
  }
  return names;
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

export interface AddFileScopeOptions {
  source: string;
  /** Posix path relative to the project root. */
  filePath: string;
  packageName?: string;
  /** ESM code appended after `endFileScope()`. */
  footer?: string;
  /** CJS code appended after `endFileScope()`. */
  cjsFooter?: string;
}

export function addFileScope({
  source,
  filePath,
  packageName,
  footer = '',
  cjsFooter = '',
}: AddFileScopeOptions): string {
  const scopeArgs = `${JSON.stringify(filePath)}, ${JSON.stringify(packageName ?? '')}`;
  // Any ESM syntax makes it an ES module for Rspack, so the footer must be ESM too.
  const esm = detectSyntax(source).hasESM;

  if (source.includes('@vanilla-extract/css/fileScope')) {
    // Pre-compiled VE output (e.g. a library in node_modules): re-point its scope.
    const rescoped = source.replace(/setFileScope\(((\n|.)*?)\)/, `setFileScope(${scopeArgs})`);
    return `${rescoped}\n${esm ? footer : cjsFooter}`;
  }

  if (esm) {
    return [
      `import { setFileScope as __ve_setFileScope, endFileScope as __ve_endFileScope } from "@vanilla-extract/css/fileScope";`,
      `__ve_setFileScope(${scopeArgs});`,
      source,
      `__ve_endFileScope();`,
      footer,
    ].join('\n');
  }
  return [
    `const __ve_fileScope = require("@vanilla-extract/css/fileScope");`,
    `__ve_fileScope.setFileScope(${scopeArgs});`,
    source,
    `__ve_fileScope.endFileScope();`,
    cjsFooter,
  ].join('\n');
}
