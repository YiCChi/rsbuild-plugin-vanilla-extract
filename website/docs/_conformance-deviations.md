36 identifiers in 12 fixtures.

| Fixture | Identifier | Official | Ours | Rule | Source |
| --- | --- | --- | --- | --- | --- |
| `features` | `87f2ru6` | `features_styleCompositionInSelector__87f2ru6` | `features__87f2ru6` | not-exported | `style({ color })` nested in `style([...])` |
| `features` | `87f2ru7` | `features_styleCompositionInSelector__87f2ru7` | `features__87f2ru7` | not-exported | `style({ backgroundColor })` nested in `style([...])` |
| `features` | `87f2ru9` | `features_styleVariantsCompositionInSelector_variant__87f2ru9` | `features__87f2ru9` | not-exported | `style()` nested in a `styleVariants` value |
| `features` | `87f2rua` | `features_styleVariantsCompositionInSelector_variant__87f2rua` | `features__87f2rua` | not-exported | `style()` nested in a `styleVariants` value |
| `layers` | `18onbx40` | `styles_base__18onbx40` | `styles__18onbx40` | not-exported | local `const base = layer({ parent: lib })` |
| `layers` | `18onbx42` | `styles_utilities__18onbx42` | `styles__18onbx42` | not-exported | local `const utilities = layer({ parent: lib })` |
| `low-level` | `cj5d030` | `color__cj5d030` | `cj5d030` | not-exported | local `const color = createVar()` |
| `recipes` | `spi1fr2` | `styles_calm__spi1fr2` | `styles__spi1fr2` | not-exported | local `const calm = createTheme(...)`, used as a recipe variant (`tone: { calm }`) |
| `recipes` | `spi1fr3` | `styles_angry__spi1fr3` | `styles__spi1fr3` | not-exported | local `const angry = createTheme(...)` |
| `recipes` | `spi1fre` | `styles__spi1fre` | `styles_parentRecipe__spi1fre` | named-by-export | `export const parentRecipe = recipe({ variants })`: no `base` |
| `sprinkles` | `3nw5tz0` | `alpha__3nw5tz0` | `3nw5tz0` | not-exported | local `createVar()` |
| `sprinkles` | `3nw5tz1` | `textAlpha__3nw5tz1` | `3nw5tz1` | not-exported | local `createVar()` |
| `sprinkles` | `3nw5tz1u` | `styles__3nw5tz1u` | `styles_preComposedSprinklesUsedInSelector__3nw5tz1u` | named-by-export | `export const preComposedSprinklesUsedInSelector = sprinkles({...})` |
| `sprinkles` | `3nw5tz2` | `color__3nw5tz2` | `3nw5tz2` | not-exported | local `createVar()` |
| `sprinkles` | `3nw5tz3` | `styles_containerName__3nw5tz3` | `styles__3nw5tz3` | not-exported | local `createContainer()` |
| `themed` | `blj6yb0` | `styles_impact__blj6yb0` | `styles__blj6yb0` | not-exported | local `const impact = fontFace(...)` |
| `themed` | `blj6yb2` | `styles_iDunno__blj6yb2` | `styles__blj6yb2` | not-exported | local `const iDunno = style(...)` |
| `themed` | `blj6yb4` | `blankVar1__blj6yb4` | `blj6yb4` | not-exported | local `createVar({ syntax, ... })` |
| `themed` | `blj6yb5` | `blankVar2__blj6yb5` | `blj6yb5` | not-exported | local `createVar()` |
| `themed` | `blj6yb6` | `styles_opacity_1/2__blj6yb6` | `styles_opacity_1_2__blj6yb6` | escaped-key | `styleVariants({ '1/2': ... })` |
| `themed` | `blj6yb7` | `styles_opacity_1/4__blj6yb7` | `styles_opacity_1_4__blj6yb7` | escaped-key | `styleVariants({ '1/4': ... })` |
| `themed` | `cdwe0v7` | `themes_themeLayer__cdwe0v7` | `themes__cdwe0v7` | not-exported | local `const themeLayer = layer()` |
| `thirdparty` | `19mmd6u0` | `color__19mmd6u0` | `19mmd6u0` | not-exported | local `createVar()` |
| `unused-modules` | `13dn9qt0` | `reset_default__13dn9qt0` | `reset__13dn9qt0` | not-exported | `export default style(...)` |
| `unused-modules` | `1mtonhh0` | `shared_default__1mtonhh0` | `shared__1mtonhh0` | not-exported | `export default style(...)` |
| `unused-modules` | `ej6spg0` | `unused_className__ej6spg0` | `unused__ej6spg0` | not-exported | local `const className = style(...)` |
| `unused-modules` | `plqi3i0` | `used_className__plqi3i0` | `used__plqi3i0` | not-exported | local `const className = style(...)` |
| `supplemental/api` | `1f3vw6p7` | `recipes_list__1f3vw6p7` | `recipes_list_0__1f3vw6p7` | array-index | `export const list = [style(...), style(...)]` |
| `supplemental/api` | `1f3vw6p8` | `recipes_list__1f3vw6p8` | `recipes_list_1__1f3vw6p8` | array-index | `export const list = [style(...), style(...)]` |
| `supplemental/cjs` | `1wi4a0v1` | `styles__1wi4a0v1` | `styles_box__1wi4a0v1` | named-by-export | CommonJS `exports.box = style(...)`: Babel's debug ids name declarations only |
| `supplemental/cjs` | `1wi4a0v2` | `styles__1wi4a0v2` | `styles_label__1wi4a0v2` | named-by-export | CommonJS `exports.label = style(...)`: Babel's debug ids name declarations only |
| `compiler/empty-recipe-css` | `1vum5mn1` | `recipe__1vum5mn1` | `recipe_root__1vum5mn1` | named-by-export | `export const root = recipe({ variants })`: no `base` |
| `compiler/recipes` | `129pj252` | `recipeClassNames_basic_spaceWithDefault_large__129pj252` | `recipeClassNames_spaceWithDefault_large__129pj252` | not-exported | variant of the local `const basic = recipe(...)` (Babel sees the name `basic`; no export holds the recipe) |
| `compiler/recipes` | `129pj253` | `recipeClassNames_basic_spaceWithoutDefault_small__129pj253` | `recipeClassNames_spaceWithoutDefault_small__129pj253` | not-exported | variant of the local `const basic = recipe(...)` (Babel sees the name `basic`; no export holds the recipe) |
| `compiler/recipes` | `129pj255` | `recipeClassNames_basic_color_red__129pj255` | `recipeClassNames_color_red__129pj255` | not-exported | variant of the local `const basic = recipe(...)` (Babel sees the name `basic`; no export holds the recipe) |
| `compiler/recipes` | `129pj257` | `recipeClassNames_basic_rounded_true__129pj257` | `recipeClassNames_rounded_true__129pj257` | not-exported | variant of the local `const basic = recipe(...)` (Babel sees the name `basic`; no export holds the recipe) |
