import { describe, expect, it } from 'vitest';
import deepLinkRoutingRaw from '../mobile/src/navigation/useDeepLinkRouting.ts?raw';
import { parseDeepLinkUrl } from '../shared/deep-link';

describe('useDeepLinkRouting deep-link routing & cold-start pending resolution (#475)', () => {
  const routingSrc = deepLinkRoutingRaw.replace(/\r\n/g, '\n');

  it('switches to the lists tab when a list+view deep link opens Smart View or Time Insights', () => {
    expect(routingSrc).toMatch(
      /deps\.setActiveSmartView\(null\);\s*deps\.setActiveTimeInsights\(true\);\s*deps\.switchToTab\(['"]lists['"],\s*\{\s*resetHistory:\s*ctx\.resetHistory\s*\}\);/,
    );
    expect(routingSrc).toMatch(
      /deps\.setActiveTimeInsights\(false\);\s*deps\.setActiveSmartView\(view\);\s*deps\.switchToTab\(['"]lists['"],\s*\{\s*resetHistory:\s*ctx\.resetHistory\s*\}\);/,
    );
    expect(parseDeepLinkUrl('synx://list/list-1?view=today')).toEqual({
      listId: 'list-1',
      view: 'today',
      action: null,
    });
  });

  it('queues and resolves pending cold-start requests for timer, task-only, and wishlist links', () => {
    expect(routingSrc).toContain('pendingTimerTaskRequest');
    expect(routingSrc).toContain('pendingTaskOnlyRequest');
    expect(routingSrc).toContain('pendingWishlistRequest');
    expect(routingSrc).toContain('deps.setPendingTimerTaskRequest({');
    expect(routingSrc).toContain('deps.setPendingTaskOnlyRequest({');
    expect(routingSrc).toContain('deps.setPendingWishlistRequest({');
    expect(routingSrc).toContain(
      'if (!req || !opts.userId || opts.smartViewsLoading) return undefined;',
    );
    expect(routingSrc).toContain(
      'if (!req || !opts.userId || !opts.allListsFetched) return undefined;',
    );
  });
});
