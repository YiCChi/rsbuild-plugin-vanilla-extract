import { createGlobalTheme, createGlobalThemeContract } from '@vanilla-extract/css';

// Site tokens, on top of Rspress's own variables. Rspress puts `dark` on <html> in dark mode.
export const tokens = createGlobalThemeContract(
  {
    surface: { main: 'surface-main', layer: 'surface-layer', output: 'surface-output' },
    border: { main: 'border-main', layer: 'border-layer', output: 'border-output' },
    text: { strong: 'text-strong', muted: 'text-muted' },
  },
  (name) => `ve-site-${name}`,
);

createGlobalTheme(':root', tokens, {
  surface: { main: '#f5f7fb', layer: '#f4f0ff', output: '#eefaf3' },
  border: { main: '#c9d2e3', layer: '#a78bfa', output: '#6cc596' },
  text: { strong: 'var(--rp-c-text-1)', muted: 'var(--rp-c-text-2)' },
});

createGlobalTheme('html.dark', tokens, {
  surface: { main: '#1c2230', layer: '#241d36', output: '#16271e' },
  border: { main: '#3b4558', layer: '#7c5cd6', output: '#3f8f63' },
  text: { strong: 'var(--rp-c-text-1)', muted: 'var(--rp-c-text-2)' },
});
