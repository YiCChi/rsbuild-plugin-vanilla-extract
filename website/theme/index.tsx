import { Layout as BaseLayout } from '@rspress/core/theme-original';

import { SiteFooter } from './SiteFooter';

export * from '@rspress/core/theme-original';

export function Layout() {
  return <BaseLayout bottom={<SiteFooter />} />;
}
