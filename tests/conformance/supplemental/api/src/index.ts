// Supplemental fixture (this repository, not upstream): renders every style.
import { assignInlineVars } from '@vanilla-extract/dynamic';

import { section, sectionTitle } from './at-rules.css';
import { spinner } from './motion.css';
import { accented, alias, card, inlineVars, list } from './recipes.css';
import { box, dark, light, vars } from './theme.css';

const styleAttr = (o: Record<string, string>) =>
  Object.entries(o)
    .map(([k, v]) => `${k}: ${v}`)
    .join('; ');

document.body.innerHTML = `
  <div class="${light}"><div class="${box}">light box</div></div>
  <div class="${dark}"><div class="${box}">dark box</div></div>
  <div style="${styleAttr(assignInlineVars(vars, { color: 'green', space: '12px' }))}"><div class="${box}">inline vars</div></div>
  <div class="${card()}">card</div>
  <div class="${card({ tone: 'warn', size: 'lg' })}">warn lg card</div>
  <div class="${alias}">alias</div>
  ${list.map((c, i) => `<div class="${c}">list ${i}</div>`).join('')}
  <div class="${accented}" style="${styleAttr(inlineVars)}">accented</div>
  <div><div class="${spinner}"></div><span>spinner</span></div>
  <div class="${section}"><h2 class="${sectionTitle}">section</h2></div>
`;
