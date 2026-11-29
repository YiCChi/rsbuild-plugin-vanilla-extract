// Supplemental fixture (this repository, not upstream): a library published with its
// style source and an explicit file scope (as @vanilla-extract/babel-plugin used to
// emit). Bundler plugins re-point the scope to the file as the app sees it.

import { style } from '@vanilla-extract/css';
import { endFileScope, setFileScope } from '@vanilla-extract/css/fileScope';

setFileScope('src/button.css.ts', 'precompiled-lib');
export const button = style({ color: 'white', background: 'rebeccapurple', padding: 8 });
endFileScope();
