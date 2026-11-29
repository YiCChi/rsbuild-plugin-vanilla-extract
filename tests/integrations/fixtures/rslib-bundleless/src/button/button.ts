import { button, label } from './button.css';

/** Markup of a button, so a consumer can render it without a framework. */
export function buttonHtml(text: string, size: 'sm' | 'lg' = 'sm'): string {
  return `<button class="${button({ size })}"><span class="${label}">${text}</span></button>`;
}
