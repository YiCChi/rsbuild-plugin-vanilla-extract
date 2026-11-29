import type { ReactNode } from 'react';

import { badge, dot } from './badge.css';

export function Badge({ tone, children }: { tone: 'info' | 'warn'; children: ReactNode }) {
  return (
    <span className={badge({ tone })} data-testid="badge">
      <span className={dot} />
      {children}
    </span>
  );
}
