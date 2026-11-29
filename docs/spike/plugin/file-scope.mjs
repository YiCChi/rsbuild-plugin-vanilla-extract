// Replaces @vanilla-extract/integration's addFileScope (no mlly / dedent).

const ESM_RE = /(?:^|[\s;])(?:import\s*[\w*{'"]|export\s*[\w*{])/m;
const CJS_RE = /\b(?:require\s*\(|module\.exports\b|exports\.\w)/;

export function detectSyntax(source) {
  const hasESM = ESM_RE.test(source);
  const hasCJS = CJS_RE.test(source);
  return { hasESM, isMixed: hasESM && hasCJS };
}

// Names declared with `export const/let/var/function/class`, in source order.
// A ranking hint for the debug rename, not a parser: anything it misses falls
// back to alphabetical order.
export function declaredExportNames(source) {
  const names = [];
  const re = /export\s+(?:const|let|var|function\*?|class)\s+(?:([A-Za-z_$][\w$]*)|\[([^\]]*)\]|\{([^}]*)\})/g;
  for (const m of source.matchAll(re)) {
    if (m[1]) names.push(m[1]);
    for (const group of [m[2], m[3]]) {
      if (!group) continue;
      for (const part of group.split(',')) {
        const id = part.split(':').pop().split('=')[0].trim();
        if (/^[A-Za-z_$][\w$]*$/.test(id)) names.push(id);
      }
    }
  }
  return names;
}

/**
 * @param {object} o
 * @param {string} o.source
 * @param {string} o.filePath     posix path relative to the project root
 * @param {string} [o.packageName]
 * @param {string} [o.footer]     ESM code appended after endFileScope()
 * @param {string} [o.cjsFooter]  CJS code appended after endFileScope()
 */
export function addFileScope({ source, filePath, packageName, footer = '', cjsFooter = '' }) {
  const scopeArgs = `${JSON.stringify(filePath)}, ${JSON.stringify(packageName ?? '')}`;
  const { hasESM, isMixed } = detectSyntax(source);
  const esm = hasESM && !isMixed;

  if (source.includes('@vanilla-extract/css/fileScope')) {
    // Pre-compiled VE output (e.g. a library in node_modules): re-point its scope.
    source = source.replace(/setFileScope\(((\n|.)*?)\)/, `setFileScope(${scopeArgs})`);
    return `${source}\n${esm ? footer : cjsFooter}`;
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
