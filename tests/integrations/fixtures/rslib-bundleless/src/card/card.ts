import { card, logoUrl } from './card.css';

export { card, logoUrl };

export function cardHtml(text: string): string {
  return `<section class="${card}">${text}</section>`;
}
