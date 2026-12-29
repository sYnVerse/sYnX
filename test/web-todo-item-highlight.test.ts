import type { ReactElement } from 'react';
import { describe, expect, it } from 'vitest';
import { renderHighlightedText } from '../web/app/features/list/components/TodoItem';

describe('Web TodoItem renderHighlightedText', () => {
  it('highlights matching substrings safely via shared match-range helper', () => {
    const rendered = renderHighlightedText('Call [Ops]+ team', '[ops]+');
    expect(Array.isArray(rendered)).toBe(true);
    const parts = Array.isArray(rendered) ? rendered : [];
    const marks = parts.filter(
      (p): p is ReactElement<{ children?: string }> =>
        Boolean(p) && typeof p === 'object' && 'type' in p && p.type === 'mark',
    );
    expect(marks).toHaveLength(1);
    expect(marks[0].props.children).toBe('[Ops]+');

    // Empty or whitespace-only query returns plain string without wrapping elements
    expect(renderHighlightedText('Plain task', '   ')).toBe('Plain task');
  });
});
