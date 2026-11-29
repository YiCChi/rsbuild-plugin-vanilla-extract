import * as kit from 'ui-kit';

import { app } from './app.css.js';

document.body.className = app;
document.body.dataset.kit = Object.keys(kit).join(' ');
