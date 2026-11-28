// Replaces @vanilla-extract/integration's serializeVanillaModule (no javascript-stringify).
import hash from '@emotion/hash';

const DEFAULT_EXPORT = '__default__';

/** A string rewrite: either a new string, or raw JS code to emit in its place. */
export type StringMapper = (value: string) => string | { code: string };

export interface SerializeOptions {
  /** Debug rename, applied first to every exported string and to object keys. */
  rename?: (value: string) => string;
  /** Matches composition-only class names (followed by whitespace) to strip, after the rename. */
  unusedCompositionRegex?: RegExp | null;
  /** Last rewrite of exported string values (e.g. asset markers into imports). Not applied to keys. */
  mapString?: StringMapper;
}

/** What vanilla-extract attaches to functions that can be serialized (recipe(), sprinkles, ...). */
export interface FunctionSerializer {
  importPath: string;
  importName: string;
  args: unknown[];
}

type SerializableFunction = ((...args: never[]) => unknown) & {
  __function_serializer__?: FunctionSerializer;
  __recipe__?: FunctionSerializer;
};

export function getFunctionSerializer(value: unknown): FunctionSerializer | undefined {
  if (value == null || (typeof value !== 'object' && typeof value !== 'function')) return undefined;
  const fn = value as SerializableFunction;
  return fn.__function_serializer__ ?? fn.__recipe__;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null) return false;
  if (Object.prototype.toString.call(value) !== '[object Object]') return false;
  const proto = Object.getPrototypeOf(value);
  return proto === null || proto === Object.prototype;
}

function invalid(path: string): Error {
  return new Error(
    `[vanilla-extract] Invalid export at "${path}". You can only export plain objects, arrays, strings, numbers, booleans, null/undefined and functions created by vanilla-extract (e.g. recipe()).`,
  );
}

export function serializeVanillaModule(
  cssImports: string[],
  exports: Record<string, unknown>,
  { rename = (s) => s, unusedCompositionRegex = null, mapString = (s) => s }: SerializeOptions = {},
): string {
  const fnImports = new Set<string>();
  const entries = Object.entries(exports).filter(([k]) => k !== '__esModule');
  const exportName = (k: string) => (k === 'default' ? DEFAULT_EXPORT : k);
  // Like upstream: an object/array exported under several names is owned by the last
  // of them; every other reference (other exports, nested values) reuses that binding,
  // so identity between exports survives serialization.
  const lookup = new Map<unknown, string>();
  for (const [k, v] of entries) {
    if (Array.isArray(v) || isPlainObject(v)) lookup.set(v, exportName(k));
  }
  const deps = new Map<string, Set<string>>(entries.map(([k]) => [exportName(k), new Set()]));

  function stringify(value: unknown, owner: string, path: string, stack: Set<unknown>): string {
    if (value === null) return 'null';
    switch (typeof value) {
      case 'undefined':
        return 'undefined';
      case 'boolean':
        return String(value);
      case 'number':
        if (Object.is(value, -0)) return '-0';
        return Number.isFinite(value)
          ? String(value)
          : Number.isNaN(value)
            ? 'NaN'
            : value > 0
              ? 'Infinity'
              : '-Infinity';
      case 'string': {
        const renamed = rename(value);
        const s = unusedCompositionRegex ? renamed.replace(unusedCompositionRegex, '') : renamed;
        const mapped = mapString(s);
        return typeof mapped === 'string' ? JSON.stringify(mapped) : mapped.code;
      }
      case 'function': {
        const ser = getFunctionSerializer(value);
        if (!ser) throw invalid(path);
        const { importPath, importName, args } = ser;
        if (typeof importPath !== 'string' || typeof importName !== 'string' || !Array.isArray(args)) {
          throw new Error(`[vanilla-extract] Invalid function serialization params at "${path}"`);
        }
        const alias = `_${hash(`${importName}${importPath}`).slice(0, 5)}`;
        fnImports.add(`import { ${importName} as ${alias} } from ${JSON.stringify(importPath)};`);
        return `${alias}(${args.map((a, i) => stringify(a, owner, `${path}(${i})`, stack)).join(',')})`;
      }
      case 'object': {
        const reused = lookup.get(value);
        if (reused && reused !== owner) {
          deps.get(owner)?.add(reused);
          return reused;
        }
        if (stack.has(value)) throw new Error(`[vanilla-extract] Circular reference in export at "${path}"`);
        let target: object = value;
        if (!Array.isArray(target) && !isPlainObject(target)) {
          if (!(Symbol.toStringTag in target)) throw invalid(path);
          // Module namespace objects re-exported as values.
          target = Object.fromEntries(Object.entries(target));
        }
        // Track the original value: a namespace that contains itself is a cycle, not a fresh copy each time.
        stack.add(value);
        const out = Array.isArray(target)
          ? `[${target.map((v, i) => stringify(v, owner, `${path}[${i}]`, stack)).join(',')}]`
          : `{${Object.entries(target)
              .map(([k, v]) => `${JSON.stringify(rename(k))}:${stringify(v, owner, `${path}.${k}`, stack)}`)
              .join(',')}}`;
        stack.delete(value);
        return out;
      }
      default:
        throw invalid(path);
    }
  }

  const code = new Map<string, string>();
  for (const [k, v] of entries) {
    const name = exportName(k);
    const body = stringify(v, name, k, new Set());
    code.set(
      name,
      k === 'default'
        ? `var ${DEFAULT_EXPORT} = ${body};\nexport default ${DEFAULT_EXPORT};`
        : `export var ${k} = ${body};`,
    );
  }

  // Topological order: an export referencing another export comes after it.
  const ordered: string[] = [];
  const state = new Map<string, 1 | 2>();
  const visit = (name: string): void => {
    if (state.get(name) === 2) return;
    if (state.get(name) === 1) throw new Error(`[vanilla-extract] Circular reference between exports "${name}"`);
    state.set(name, 1);
    for (const d of deps.get(name) ?? []) visit(d);
    state.set(name, 2);
    ordered.push(code.get(name) as string);
  };
  for (const name of code.keys()) visit(name);

  return [...cssImports, ...fnImports, ...ordered].join('\n');
}
