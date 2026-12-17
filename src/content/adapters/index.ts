import type { CustomSelectors } from '../../core/settings';
import { heuristicAdapter } from './heuristic';
import { selectorAdapter, STREAM_SELECTORS } from './selector';
import type { Adapter, FoundPanel } from './types';

export type { Adapter, FoundPanel } from './types';

/**
 * The adapters in the sequence that the extension tries them:
 * 1. custom selectors from the options page,
 * 2. the built-in Stream selectors,
 * 3. the heuristic adapter.
 */
export function adapterChain(custom: CustomSelectors | null): Adapter[] {
  const chain: Adapter[] = [];
  if (custom) chain.push(selectorAdapter({ id: 'custom', ...custom }));
  chain.push(selectorAdapter(STREAM_SELECTORS), heuristicAdapter);
  return chain;
}

/** Finds the transcript panel with the first adapter that reads rows from it. */
export function findPanel(doc: Document, custom: CustomSelectors | null, force = false): FoundPanel | null {
  for (const adapter of adapterChain(custom)) {
    try {
      const root = adapter.find(doc, force);
      if (root && adapter.read(root).length > 0) return { adapter, root };
    } catch {
      // One adapter must not stop the others.
    }
  }
  return null;
}
