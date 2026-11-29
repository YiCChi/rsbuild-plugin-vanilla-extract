// Replaces @vanilla-extract/integration's serializeVanillaModule (no javascript-stringify).
import hash from '@emotion/hash';

const DEFAULT_EXPORT = '__default__';
const PROTO = '__proto__';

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

type Key = string | number;

// javascript-stringify's identifier test and reserved words, for the restore paths.
const IDENTIFIER = /^[A-Za-z_$][A-Za-z0-9_$]*$/;
const RESERVED = new Set(
  (
    'break else new var case finally return void catch for switch while continue function this with default if ' +
    'throw delete in try do instanceof typeof abstract enum int short boolean export interface static byte ' +
    'extends long super char final native synchronized class float package throws const goto private transient ' +
    'debugger implements protected volatile double import public let yield'
  ).split(' '),
);
const accessPath = (keys: Key[]): string =>
  keys
    .map((k) => (typeof k === 'string' && !RESERVED.has(k) && IDENTIFIER.test(k) ? `.${k}` : `[${JSON.stringify(k)}]`))
    .join('');

/**
 * `x<at> = x<from>`. An own `__proto__` key is defined, not assigned: an assignment to an
 * object without that own property would set its prototype.
 */
function restoreStatement(at: Key[], from: Key[]): string {
  const last = at.at(-1);
  if (last !== PROTO) return `x${accessPath(at)}=x${accessPath(from)};`;
  const parent = `x${accessPath(at.slice(0, -1))}`;
  return `Object.defineProperty(${parent},"__proto__",{value:x${accessPath(from)},enumerable:true,writable:true,configurable:true});`;
}

/** An object literal key. `"__proto__": v` would set the prototype; `["__proto__"]: v` defines an own property. */
const objectKey = (key: string): string => (key === PROTO ? '["__proto__"]' : JSON.stringify(key));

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

  // Shared and circular references inside one value, as javascript-stringify's
  // `references: true` (upstream): the first occurrence is written out, every later one
  // is written as `undefined` and restored after the value is built, in order:
  //   (function(){var x={"a":{…},"b":undefined};x.b=x.a;return x;}())
  // Each export and each argument of a serialized function is its own value.
  interface Refs {
    tracking: Map<unknown, Key[]>;
    unpack: Array<[Key[], Key[]]>;
  }

  function serialize(value: unknown, owner: string, path: string): string {
    const refs: Refs = { tracking: new Map(), unpack: [] };
    const body = stringify(value, owner, path, [], refs);
    if (!refs.unpack.length) return body;
    const restore = refs.unpack.map(([at, from]) => restoreStatement(at, from)).join('');
    return `(function(){var x=${body};${restore}return x;}())`;
  }

  function stringify(value: unknown, owner: string, path: string, at: Key[], refs: Refs): string {
    if (value !== null && (typeof value === 'object' || typeof value === 'function')) {
      const first = refs.tracking.get(value);
      if (first) {
        refs.unpack.push([at, first]);
        return 'undefined';
      }
      refs.tracking.set(value, at);
    }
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
        return `${alias}(${args.map((a, i) => serialize(a, owner, `${path}(${i})`)).join(',')})`;
      }
      case 'object': {
        const reused = lookup.get(value);
        if (reused && reused !== owner) {
          deps.get(owner)?.add(reused);
          return reused;
        }
        let target: object = value;
        if (!Array.isArray(target) && !isPlainObject(target)) {
          if (!(Symbol.toStringTag in target)) throw invalid(path);
          // Module namespace objects re-exported as values (tracked as the original value
          // above, so a namespace that contains itself is a reference, not a fresh copy).
          target = Object.fromEntries(Object.entries(target));
        }
        if (Array.isArray(target)) {
          // Holes stay holes (`[,"a",,]`): a trailing one needs its own comma.
          const items: string[] = [];
          for (let i = 0; i < target.length; i++)
            items.push(i in target ? stringify(target[i], owner, `${path}[${i}]`, [...at, i], refs) : '');
          const trailingHole = target.length > 0 && !(target.length - 1 in target);
          return `[${items.join(',')}${trailingHole ? ',' : ''}]`;
        }
        return `{${Object.entries(target)
          .map(([k, v]) => {
            const key = rename(k);
            return `${objectKey(key)}:${stringify(v, owner, `${path}.${k}`, [...at, key], refs)}`;
          })
          .join(',')}}`;
      }
      default:
        throw invalid(path);
    }
  }

  const code = new Map<string, string>();
  for (const [k, v] of entries) {
    const name = exportName(k);
    const body = serialize(v, name, k);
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
