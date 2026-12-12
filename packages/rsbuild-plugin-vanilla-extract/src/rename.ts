// Debug names without a parser: after a .css.ts file runs, name its identifiers
// after the export that holds them.
//
//   button__1ejhk1n3  ->  button_base__1ejhk1n3   (same as VE's babel debug ids)
//
// VE identifiers look like `[prefix__]<fileScopeHash><refCount base36>`, with a
// leading "_" when they would start with a digit (a hash, or a file name such as
// `2xl`). The hash half tells which file created the identifier, so the map depends
// only on that file's own exports and is the same no matter which entry evaluated it.
import hash from '@emotion/hash';

import { escapeRegExp } from './paths';
import { getFunctionSerializer } from './serialize';

/**
 * What each evaluated scoped module registers: its file path, its exports, its declared
 * export names (source order) and the local names behind `export { local as exported }`.
 */
export type RegistryEntry = [
  filePath: string,
  ns: Record<string, unknown>,
  declared: string[],
  locals?: Record<string, string>,
];

export type RenameMap = Map<string, string>;

/**
 * Copy of @vanilla-extract/css getDebugFileName (1.21.2). Note VE only replaces
 * dots when the path has a directory: `my.card.css.ts` stays `my.card`.
 * Before 1.21.2 it kept the dots in every case (`keepDots`).
 */
export function debugFileName(filePath: string, keepDots = false): string {
  const end = filePath.lastIndexOf('.css');
  if (end === -1) return '';
  const slash = filePath.lastIndexOf('/', end);
  const file = filePath.slice(slash + 1, end);
  if (slash === -1) return file;
  const dir = filePath.slice(filePath.lastIndexOf('/', slash - 1) + 1, slash);
  const name = file !== 'index' ? file : dir;
  return keepDots ? name : name.replace(/\./g, '_');
}

const sanitize = (name: string) => name.replace(/[^A-Za-z0-9_-]/g, '_');

/** Copy of @vanilla-extract/css normalizeIdentifier: a CSS identifier cannot start with a digit. */
const normalizeIdentifier = (identifier: string): string => (/^[0-9]/.test(identifier) ? `_${identifier}` : identifier);

/** The file's own debug prefix (either form) that `prefix` starts with. */
const fileOf = (prefix: string, fileDebugs: string[]): string | undefined =>
  fileDebugs.find((f) => prefix === f || prefix.startsWith(`${f}_`));

/**
 * The prefix VE built (`<fileDebug>_<debugId>`, `<debugId>`) from the one in an identifier:
 * without the "_" normalizeIdentifier put in front of a leading digit (`src/2xl.css.ts`
 * gives `_2xl__<hash>`). A prefix that already reads as the file's own is kept.
 */
function denormalize(prefix: string, fileDebugs: string[]): string {
  if (fileOf(prefix, fileDebugs)) return prefix;
  return /^_[0-9]/.test(prefix) ? prefix.slice(1) : prefix;
}
const firstToken = (s: string) => s.trim().split(/\s+/)[0] ?? '';

interface RecipeConfig {
  defaultClassName: string;
  variantClassNames: Record<string, Record<string, string>>;
  compoundVariants?: Array<[unknown, string]>;
}

export function buildRenameMap(registry: Iterable<RegistryEntry>, packageName: string): RenameMap {
  const map: RenameMap = new Map();
  for (const [filePath, ns, declared, locals = {}] of registry) {
    const fileHash = hash(packageName ? `${packageName}${filePath}` : filePath);
    const fileDebug = debugFileName(filePath);
    // The installed @vanilla-extract/css wrote one of the two forms; the renamed identifier
    // keeps the one it finds.
    const fileDebugs = [fileDebug, debugFileName(filePath, true)];
    const own = new RegExp(`^(?:(.+)__|_)?(${fileHash}[0-9a-z]+)$`);

    const claim = (token: string, name: string, isVar: boolean): void => {
      if (map.has(token)) return;
      const m = own.exec(token);
      if (!m) return;
      const prefix = denormalize(m[1] ?? '', fileDebugs);
      const file = fileOf(prefix, fileDebugs) ?? fileDebug;
      const ident = m[2] as string;
      // Variables carry no file prefix: any prefix is a debugId VE was given
      // (`createVar('x')`, theme contract paths such as `color-brand` or `foo`). Keep it.
      if (isVar && prefix) return;
      // The debugId VE already put on a class (styleVariants key, recipe variant, explicit id).
      let existing = prefix === file ? '' : prefix.startsWith(`${file}_`) ? prefix.slice(file.length + 1) : prefix;
      if (existing.startsWith('undefined_')) existing = existing.slice('undefined_'.length); // recipes compound w/o debugId
      const path = sanitize(name);
      // A debugId that is a suffix of the export path is completed (`info` -> `tone_info`);
      // any other one was chosen by the user (`style({}, 'card')`) and is kept.
      const known = sanitize(existing);
      if (known && known !== path && !path.endsWith(`_${known}`)) return;
      const next = normalizeIdentifier(`${isVar ? path : [file, path].filter(Boolean).join('_')}__${ident}`);
      if (next !== token) map.set(token, next);
    };

    const visit = (value: unknown, name: string, seen: Set<unknown>): void => {
      if (value == null) return;
      if (typeof value === 'string') {
        const v = /^var\(--([^,)]+)/.exec(value);
        if (v) claim(v[1] as string, name, true);
        else claim(firstToken(value).replace(/^"(.*)"$/, '$1'), name, false); // fontFace returns a quoted name
        return;
      }
      if (typeof value !== 'object' && typeof value !== 'function') return;
      if (seen.has(value)) return;
      seen.add(value);
      if (typeof value === 'function') {
        const ser = getFunctionSerializer(value);
        const cfg = ser?.args?.[0] as RecipeConfig | undefined;
        if (ser?.importName !== 'createRuntimeFn' || !cfg?.variantClassNames) return;
        claim(firstToken(cfg.defaultClassName), name, false);
        for (const [variant, opts] of Object.entries(cfg.variantClassNames))
          for (const [k, cls] of Object.entries(opts)) claim(firstToken(cls), `${name}_${variant}_${k}`, false);
        (cfg.compoundVariants ?? []).forEach(([, cls], i) => {
          claim(firstToken(cls), `${name}_compound_${i}`, false);
        });
        return;
      }
      const entries: Array<[string, unknown]> = Array.isArray(value)
        ? value.map((v, i) => [String(i), v])
        : Object.entries(value);
      for (const [k, v] of entries) visit(v, `${name}_${k}`, seen);
    };

    // An export of a list (`export { root as alias }`, `export { root as default }`) is
    // named after its local variable, as Babel's debug ids are. Declared names first
    // (source order), so that of two exports of one value the declared one names it.
    const nameOf = (k: string) => (Object.hasOwn(locals, k) ? (locals[k] as string) : k);
    const keys = Object.keys(ns).filter(
      (k) => (k !== 'default' || Object.hasOwn(locals, 'default')) && k !== '__esModule',
    );
    const rank = (k: string) => {
      const i = declared.indexOf(nameOf(k));
      return i === -1 ? declared.length : i;
    };
    keys.sort((a, b) => rank(a) - rank(b) || (a < b ? -1 : a > b ? 1 : 0));
    for (const k of keys) visit(ns[k], nameOf(k), new Set());
  }
  return map;
}

export function createStringRenamer(map: RenameMap): (s: string) => string {
  if (map.size === 0) return (s) => s;
  const keys = [...map.keys()].sort((a, b) => b.length - a.length).map(escapeRegExp);
  // Boundaries: not inside another identifier, but allow the `--` of a custom property.
  const re = new RegExp(`(?:(?<![\\w-])|(?<=--))(?:${keys.join('|')})(?![\\w-])`, 'g');
  return (s) => s.replace(re, (t) => map.get(t) ?? t);
}

/** Rename inside VE's structured CSS objects (keys and values), before transformCss escapes them. */
export function mapDeep<T>(value: T, fn: (s: string) => string): T {
  if (typeof value === 'string') return fn(value) as T;
  if (Array.isArray(value)) return value.map((v) => mapDeep(v, fn)) as T;
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[fn(k)] = mapDeep(v, fn);
    return out as T;
  }
  return value;
}
