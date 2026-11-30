// Rules added by any instance of the plugin, and the fences around foreign rules, carry a
// marker. One marker for all instances: with environment-level plugins
// (`environments.<name>.plugins`, Rstest projects) every instance sees the compilers of all
// environments, and must neither fence another instance's rules (its runtime rule would
// never apply) nor fence a fence again.
//
// A property, not the rule objects themselves: plugins may replace the rules with copies
// before the compiler is created. Rsdoctor does (`RSDOCTOR=true`): in afterPlugins, every
// rule with `use`, `loaders`, `oneOf` or `rules` becomes a copy. A copy made with spread or
// Object.assign keeps an enumerable symbol property; fencing such a copy as a foreign rule
// would keep the plugin's own rules off the eval layer and its runtime modules.
const OWN_RULE = Symbol.for('rsbuild-plugin-vanilla-extract.own-rule');

type Marked = { [OWN_RULE]?: true };

/** Marks `rule` as the plugin's own (or a fence); returns it. */
export function markOwnRule<T extends object>(rule: T): T {
  (rule as Marked)[OWN_RULE] = true;
  return rule;
}

/** Whether `rule` (or the copy it is) was marked by markOwnRule. */
export const isOwnRule = (rule: unknown): boolean =>
  !!rule && typeof rule === 'object' && (rule as Marked)[OWN_RULE] === true;
