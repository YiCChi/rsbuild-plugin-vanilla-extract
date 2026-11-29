import { buttonHtml, cardHtml, themeClass } from 've-kit';

document.body.innerHTML = `<main class="${themeClass}">${buttonHtml('Buy', 'lg')}${cardHtml('Card')}</main>`;
