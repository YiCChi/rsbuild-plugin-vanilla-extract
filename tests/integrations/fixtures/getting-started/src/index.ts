import { button } from './button.css';

const el = document.createElement('button');
el.className = button;
el.textContent = 'Hello vanilla-extract';
document.body.append(el);
