const { buttonHtml, cardHtml, themeClass } = require('ve-kit');

document.body.innerHTML = `<main class="${themeClass}">${buttonHtml('Buy', 'lg')}${cardHtml('Card')}</main>`;
