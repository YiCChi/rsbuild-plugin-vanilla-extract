// Supplemental fixture (this repository, not upstream).
import { marker } from 'side-effect-free-lib';

import { button, frame } from './styles.css';

document.body.innerHTML = `<div class="${frame}"><button class="${button}">${marker}</button></div>`;
