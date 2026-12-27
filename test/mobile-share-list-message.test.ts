import { describe, it, expect, vi } from 'vitest';

vi.mock('react-native', () => ({
  View: 'View',
  Text: 'Text',
  TouchableOpacity: 'TouchableOpacity',
  Switch: 'Switch',
  StyleSheet: { create: <T>(styles: T) => styles },
  Share: { share: vi.fn() },
}));

vi.mock('@tanstack/react-query', () => ({
  skipToken: Symbol('skipToken'),
  useQuery: () => ({ data: undefined }),
}));

vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

vi.mock('lucide-react-native', () => ({
  Lock: 'Lock',
  Eye: 'Eye',
  Users: 'Users',
  Copy: 'Copy',
  Check: 'Check',
}));

vi.mock('../mobile/src/context/ThemeContext', () => ({
  useTheme: () => ({ theme: {}, hapticsEnabled: false }),
}));

vi.mock('../mobile/src/context/ToastContext', () => ({
  useToast: () => ({ showSuccess: vi.fn(), showError: vi.fn() }),
}));

vi.mock('../mobile/src/hooks/useListMutations', () => ({
  useListMutations: () => ({
    shareModeMutation: { mutate: vi.fn(), isPending: false },
    updateListMutation: { mutate: vi.fn(), isPending: false },
  }),
}));

vi.mock('../mobile/src/utils/clipboard', () => ({
  copyToClipboard: vi.fn(),
}));

vi.mock('../mobile/src/utils/appAlert', () => ({
  showAppAlert: vi.fn(),
}));

vi.mock('../mobile/src/components/MobileModal', () => ({
  MobileModal: 'MobileModal',
}));

import { buildShareListMessage } from '../mobile/src/components/ShareListModal';

describe('buildShareListMessage', () => {
  const url = 'https://synx.christran.io/list/abc-123';

  it('returns the custom wishlist share message when isWishlist is true', () => {
    expect(buildShareListMessage({ name: 'Holiday Gifts', isWishlist: true }, url)).toBe(
      `🎁 Check out my wishlist "Holiday Gifts" on sYnX! You can claim gifts right from the link (no sign-in required): ${url}`,
    );
  });

  it('returns the standard list share message when isWishlist is false or omitted', () => {
    expect(buildShareListMessage({ name: 'Groceries', isWishlist: false }, url)).toBe(
      `Check out my list "Groceries" on sYnX: ${url}`,
    );
    expect(buildShareListMessage({ name: 'Groceries' }, url)).toBe(
      `Check out my list "Groceries" on sYnX: ${url}`,
    );
  });
});
