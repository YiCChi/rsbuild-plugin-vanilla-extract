import { Layout as OriginalLayout } from '@rspress/core/theme-original';

import { footer, footerTheme } from './footer.css';

export * from '@rspress/core/theme-original';

function Footer() {
  return (
    <footer className={`${footerTheme} ${footer}`} data-testid="ve-footer">
      Built with <a href="https://vanilla-extract.style">vanilla-extract</a>
    </footer>
  );
}

export function Layout() {
  return <OriginalLayout bottom={<Footer />} />;
}
