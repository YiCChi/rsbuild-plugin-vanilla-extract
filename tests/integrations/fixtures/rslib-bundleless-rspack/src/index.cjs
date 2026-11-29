// rslint-disable-next-line @typescript-eslint/no-require-imports -- the CommonJS entry of the consumer, by design.
const { buttonHtml, cardHtml, themeClass } = require('ve-kit');

document.body.innerHTML = `<main class="${themeClass}">${buttonHtml('Buy', 'lg')}${cardHtml('Card')}</main>`;
