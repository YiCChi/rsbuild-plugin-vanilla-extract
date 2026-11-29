import { button, container, logoMark } from './app.css';
import { themeClass } from './theme.css';

export function App() {
  return (
    <main className={`${themeClass} ${container}`} data-testid="app">
      <div className={logoMark} data-testid="logo" />
      <button type="button" className={button({ size: 'sm' })} data-testid="button">
        Save
      </button>
    </main>
  );
}
