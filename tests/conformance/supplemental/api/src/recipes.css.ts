// Supplemental fixture (this repository, not upstream): recipes, re-exports, arrays,
// exported objects keyed by identifiers.
import { createVar, style } from '@vanilla-extract/css';
import { recipe } from '@vanilla-extract/recipes';

// No explicit debug id: the compound variant is named after the export.
export const card = recipe({
  base: { padding: 4 },
  variants: {
    tone: { info: { color: 'blue' }, warn: { color: 'darkorange' } },
    size: { sm: { fontSize: 12 }, lg: { fontSize: 20 } },
  },
  compoundVariants: [{ variants: { tone: 'warn', size: 'lg' }, style: { fontWeight: 'bold' } }],
  defaultVariants: { tone: 'info', size: 'sm' },
});

export const root = style({ margin: 2 });
// Declared after `root`, so the class keeps the name `root`.
export { root as alias };

export const list = [style({ color: 'crimson' }), style({ color: 'seagreen' })];

export const accent = createVar();
// Keys are identifiers too.
export const inlineVars = { [accent]: 'red' };
export const accented = style({ color: accent });
