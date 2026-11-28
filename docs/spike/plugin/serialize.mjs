// Replaces @vanilla-extract/integration's serializeVanillaModule (no javascript-stringify).
import hash from '@emotion/hash';

const DEFAULT_EXPORT = '__default__';

function isPlainObject(value) {
  if (typeof value !== 'object' || value === null) return false;
  if (Object.prototype.toString.call(value) !== '[object Object]') return false;
  const proto = Object.getPrototypeOf(value);
  return proto === null || proto === Object.prototype;
}

function invalid(path) {
  return new Error(
    `[vanilla-extract] Invalid export at "${path}". You can only export plain objects, arrays, strings, numbers, booleans, null/undefined and functions created by vanilla-extract (e.g. recipe()).`,
  );
}

/**
 * @param {string[]} cssImports
 * @param {Record<string, unknown>} exports
 * @param {object} [o]
 * @param {RegExp | null} [o.unusedCompositionRegex]
 * @param {(s: string) => string | { code: string }} [o.mapString] rename / asset rewrite hook
 */
export function serializeVanillaModule(cssImports, exports, { unusedCompositionRegex = null, mapString = (s) => s } = {}) {
  const fnImports = new Set();
  const entries = Object.entries(exports).filter(([k]) => k !== '__esModule');
  const exportName = (k) => (k === 'default' ? DEFAULT_EXPORT : k);
  const lookup = new Map();
  for (const [k, v] of entries) {
    if ((Array.isArray(v) || isPlainObject(v)) && !lookup.has(v)) lookup.set(v, exportName(k));
  }
  const deps = new Map(entries.map(([k]) => [exportName(k), new Set()]));

  function stringify(value, owner, path, stack, top) {
    if (value === null) return 'null';
    switch (typeof value) {
      case 'undefined':
        return 'undefined';
      case 'boolean':
        return String(value);
      case 'number':
        if (Object.is(value, -0)) return '-0';
        return Number.isFinite(value) ? String(value) : Number.isNaN(value) ? 'NaN' : value > 0 ? 'Infinity' : '-Infinity';
      case 'string': {
        const s = unusedCompositionRegex ? value.replace(unusedCompositionRegex, '') : value;
        const mapped = mapString(s);
        return typeof mapped === 'string' ? JSON.stringify(mapped) : mapped.code;
      }
      case 'function': {
        const ser = value.__function_serializer__ ?? value.__recipe__;
        if (!ser) throw invalid(path);
        const { importPath, importName, args } = ser;
        if (typeof importPath !== 'string' || typeof importName !== 'string' || !Array.isArray(args)) {
          throw new Error(`[vanilla-extract] Invalid function serialization params at "${path}"`);
        }
        const alias = `_${hash(`${importName}${importPath}`).slice(0, 5)}`;
        fnImports.add(`import { ${importName} as ${alias} } from ${JSON.stringify(importPath)};`);
        return `${alias}(${args.map((a, i) => stringify(a, owner, `${path}(${i})`, stack, false)).join(',')})`;
      }
      case 'object': {
        if (!top) {
          const reused = lookup.get(value);
          if (reused && reused !== owner) {
            deps.get(owner).add(reused);
            return reused;
          }
        }
        if (stack.has(value)) throw new Error(`[vanilla-extract] Circular reference in export at "${path}"`);
        if (!Array.isArray(value) && !isPlainObject(value)) {
          if (!(Symbol.toStringTag in value)) throw invalid(path);
          // Module namespace objects re-exported as values.
          value = Object.fromEntries(Object.entries(value));
        }
        stack.add(value);
        const out = Array.isArray(value)
          ? `[${value.map((v, i) => stringify(v, owner, `${path}[${i}]`, stack, false)).join(',')}]`
          : `{${Object.entries(value)
              .map(([k, v]) => `${JSON.stringify(k)}:${stringify(v, owner, `${path}.${k}`, stack, false)}`)
              .join(',')}}`;
        stack.delete(value);
        return out;
      }
      default:
        throw invalid(path);
    }
  }

  const code = new Map();
  for (const [k, v] of entries) {
    const name = exportName(k);
    const body = stringify(v, name, k, new Set(), true);
    code.set(
      name,
      k === 'default' ? `var ${DEFAULT_EXPORT} = ${body};\nexport default ${DEFAULT_EXPORT};` : `export var ${k} = ${body};`,
    );
  }

  // Topological order: an export referencing another export comes after it.
  const ordered = [];
  const state = new Map();
  const visit = (name) => {
    if (state.get(name) === 2) return;
    if (state.get(name) === 1) throw new Error(`[vanilla-extract] Circular reference between exports "${name}"`);
    state.set(name, 1);
    for (const d of deps.get(name)) visit(d);
    state.set(name, 2);
    ordered.push(code.get(name));
  };
  for (const name of code.keys()) visit(name);

  return [...cssImports, ...fnImports, ...ordered].join('\n');
}
