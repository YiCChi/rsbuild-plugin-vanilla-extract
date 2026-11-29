import { button, label, themeClass } from './button.css';

export interface ButtonProps {
  size?: 'sm' | 'lg';
  text: string;
}

export function Button({ size = 'sm', text }: ButtonProps) {
  return (
    <div className={themeClass}>
      <button type="button" className={button({ size })} data-testid="ve-button">
        <span className={label}>{text}</span>
      </button>
    </div>
  );
}
