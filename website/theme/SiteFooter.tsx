import { useLang } from '@rspress/core/runtime';

import zh from '../i18n/zh.json' with { type: 'json' };

import { footer, mark } from './footer.css';

const TEXT: Record<string, string> = {
  en: 'This site is built with Rspress and styled with vanilla-extract, compiled by rsbuild-plugin-vanilla-extract.',
  zh: zh.footer,
};

export function SiteFooter() {
  const lang = useLang();
  return (
    <footer className={footer} data-testid="site-footer">
      <span className={mark} aria-hidden="true" />
      {TEXT[lang] ?? TEXT.en}
    </footer>
  );
}
