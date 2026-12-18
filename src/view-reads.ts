import { useMemo } from 'react';
import { viewReadApi } from './bridge';
import { ReadCoordinator, type ViewRefresh } from './read-coordinator';

export { isReadCancelled, type ViewRefresh } from './read-coordinator';

export function useViewReads(scope: string | undefined, refresh: ViewRefresh) {
  return useMemo(() => new ReadCoordinator(viewReadApi), [scope, refresh.epoch]);
}
