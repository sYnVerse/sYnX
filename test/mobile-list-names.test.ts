import { describe, it, expect } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import { getCachedListName } from '../mobile/src/services/listNames';

describe('getCachedListName', () => {
  it('prefers the single-list query', () => {
    const qc = new QueryClient();
    qc.setQueryData(['list_meta', 'a'], { id: 'a', name: 'Groceries' });
    qc.setQueryData(['lists', 'all'], [{ id: 'a', name: 'Old name' }]);
    expect(getCachedListName(qc, 'a')).toBe('Groceries');
  });

  it('falls back to any cached lists query', () => {
    const qc = new QueryClient();
    qc.setQueryData(['lists', 'shared'], [{ id: 'b', name: 'Family' }]);
    expect(getCachedListName(qc, 'b')).toBe('Family');
  });

  it("returns null when the list isn't cached or has no id", () => {
    const qc = new QueryClient();
    expect(getCachedListName(qc, 'missing')).toBeNull();
    expect(getCachedListName(qc, undefined)).toBeNull();
  });
});
