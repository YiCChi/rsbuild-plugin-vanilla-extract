import type { Adapter } from '@vanilla-extract/css';

import type { Collector } from '../process';

export declare function createCollector(getIdentOption: Adapter['getIdentOption']): {
  collector: Collector;
  adapter: Adapter;
};
