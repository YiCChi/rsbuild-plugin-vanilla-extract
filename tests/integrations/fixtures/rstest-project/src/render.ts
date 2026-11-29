import { button, label } from './button.css';
import { themeClass } from './theme.css';

export function render(root: HTMLElement): HTMLButtonElement {
  root.className = themeClass;
  root.innerHTML = `<button class="${button({ size: 'lg' })}"><span class="${label}">Buy</span></button>`;
  return root.querySelector('button') as HTMLButtonElement;
}
