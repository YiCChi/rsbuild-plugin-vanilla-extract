// Fresh per importModule execution (Rspack creates a new module cache each time).
// Each evaluated .css.ts registers its own exports so the debug rename can name them.
export const registry = [];
export function register(filePath, declared, locals, ns) {
  registry.push([filePath, ns, declared, locals]);
}
