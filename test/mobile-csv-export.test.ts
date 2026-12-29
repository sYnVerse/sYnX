import { beforeEach, describe, expect, it, vi } from 'vitest';
import { findFirst } from './helpers/jsxTree';

const mocks = vi.hoisted(() => {
  Object.defineProperty(globalThis, '__DEV__', {
    value: false,
    configurable: true,
    writable: true,
  });
  const jsx = (type: unknown, props: Record<string, unknown> | null, key?: unknown) => ({
    type,
    props: props ?? {},
    key: key ?? null,
  });
  const jsxRuntime = { jsx, jsxs: jsx, jsxDEV: jsx, Fragment: Symbol.for('react.fragment') };

  function isInitializer<T>(value: T | (() => T)): value is () => T {
    return typeof value === 'function';
  }

  const react: Record<string, unknown> = {
    ...jsxRuntime,
    useState: <T>(initial: T | (() => T)) => [
      isInitializer(initial) ? initial() : initial,
      vi.fn(),
    ],
    useEffect: () => {},
    useCallback: <T extends (...args: unknown[]) => unknown>(fn: T) => fn,
    useMemo: <T>(fn: () => T) => fn(),
    useRef: <T>(initial: T) => ({ current: initial }),
  };
  react.default = react;

  const apiGet = vi.fn();
  const isAvailableAsync = vi.fn();
  const shareAsync = vi.fn();
  const setStringAsync = vi.fn();
  const fileCreate = vi.fn();
  const fileWrite = vi.fn();
  const constructedFiles: Array<{ args: unknown[]; uri: string }> = [];

  class MockFile {
    uri: string;
    constructor(...args: unknown[]) {
      const lastArg = args[args.length - 1];
      const name = typeof lastArg === 'string' ? lastArg : 'file.csv';
      this.uri = `file:///cache/${name}`;
      constructedFiles.push({ args, uri: this.uri });
    }
    create = fileCreate;
    write = fileWrite;
  }

  const showSuccess = vi.fn();
  const showError = vi.fn();
  const showToast = vi.fn();

  const View = function View() {
    return null;
  };
  const Text = function Text() {
    return null;
  };
  const Switch = function Switch() {
    return null;
  };
  const TouchableOpacity = function TouchableOpacity() {
    return null;
  };
  const ActivityIndicator = function ActivityIndicator() {
    return null;
  };
  const IconMock = function IconMock() {
    return null;
  };

  return {
    jsxRuntime,
    react,
    apiGet,
    isAvailableAsync,
    shareAsync,
    setStringAsync,
    fileCreate,
    fileWrite,
    constructedFiles,
    MockFile,
    showSuccess,
    showError,
    showToast,
    View,
    Text,
    Switch,
    TouchableOpacity,
    ActivityIndicator,
    IconMock,
  };
});

vi.mock('react', () => mocks.react);
vi.mock('react/jsx-runtime', () => mocks.jsxRuntime);
vi.mock('react/jsx-dev-runtime', () => mocks.jsxRuntime);
vi.mock('react-native', () => ({
  View: mocks.View,
  Text: mocks.Text,
  Switch: mocks.Switch,
  TouchableOpacity: mocks.TouchableOpacity,
  ActivityIndicator: mocks.ActivityIndicator,
  StyleSheet: { create: <T>(styles: T) => styles },
}));
vi.mock('lucide-react-native', () => ({
  Archive: mocks.IconMock,
  Calendar: mocks.IconMock,
  Check: mocks.IconMock,
  Download: mocks.IconMock,
  Sparkles: mocks.IconMock,
}));
vi.mock('expo-file-system', () => ({
  File: mocks.MockFile,
  Paths: { cache: { uri: 'file:///cache' } },
}));
vi.mock('expo-sharing', () => ({
  isAvailableAsync: mocks.isAvailableAsync,
  shareAsync: mocks.shareAsync,
}));
vi.mock('expo-clipboard', () => ({
  setStringAsync: mocks.setStringAsync,
}));
vi.mock('../mobile/src/api/client', () => ({
  apiClient: { get: mocks.apiGet },
}));
vi.mock('../mobile/src/utils/feedback', () => ({
  getErrorMessage: (err: unknown, fallback: string) =>
    err instanceof Error && err.message ? err.message : fallback,
}));
vi.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({}),
}));
vi.mock('../mobile/src/context/AuthContext', () => ({
  useAuth: () => ({ user: { userId: 'user-1' } }),
}));
vi.mock('../mobile/src/context/ThemeContext', () => ({
  useTheme: () => ({
    theme: {
      accent: '#e11d48',
      accentLight: '#ffe4e6',
      cardBg: '#fff',
      cardBorder: '#e2e8f0',
      inputBg: '#f8fafc',
      inputBorder: '#cbd5e1',
      textPrimary: '#0f172a',
      textSecondary: '#475569',
      textMuted: '#64748b',
    },
  }),
}));
vi.mock('../mobile/src/context/ToastContext', () => ({
  useToast: () => ({
    showError: mocks.showError,
    showSuccess: mocks.showSuccess,
    showToast: mocks.showToast,
  }),
}));
vi.mock('../mobile/src/hooks/useTaskSortPreferences', () => ({
  useTaskSortPreferences: () => ({ appDefault: 'manual' }),
}));
vi.mock('../mobile/src/services/taskSortPreferences', () => ({
  setAppTaskSortMode: vi.fn(),
}));
vi.mock('../mobile/src/hooks/useQuickAddPreferences', () => ({
  useQuickAddPreferences: () => true,
}));
vi.mock('../mobile/src/services/quickAddPreferences', () => ({
  setSmartQuickAddEnabled: vi.fn(),
}));
vi.mock('../mobile/src/services/archivePreferences', () => ({
  useArchivePreferences: () => ({ archiveSuggestionsEnabled: true }),
  updateArchiveSuggestionsPreference: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../mobile/src/services/widgetPreferences', () => ({
  getAgendaIncludeSharedLists: vi.fn().mockResolvedValue(true),
  setAgendaIncludeSharedLists: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../mobile/src/services/widgetSync', () => ({
  syncAgendaWidget: vi.fn().mockResolvedValue(undefined),
}));

import {
  exportCompletionsCsv,
  formatCompletionExportFilename,
  hasCsvDataRows,
} from '../mobile/src/utils/exportCompletions';
import { TasksSettingsSection } from '../mobile/src/components/settings/TasksSettingsSection';

const SAMPLE_CSV =
  'id,todo_id,list_id,list_name,task_text,started_at,completed_at,duration_seconds,estimated_minutes,time_zone,source\r\n' +
  'c1,t1,l1,Work,Write tests,2026-12-15T10:00:00.000Z,2026-12-15T10:15:00.000Z,900,15,America/Los_Angeles,mobile\r\n';

const EMPTY_CSV =
  'id,todo_id,list_id,list_name,task_text,started_at,completed_at,duration_seconds,estimated_minutes,time_zone,source\r\n';

describe('mobile CSV completion log export (#400)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.constructedFiles.length = 0;
  });

  it('formats synx-completions-YYYY-MM-DD.csv using local calendar date', () => {
    expect(formatCompletionExportFilename(new Date(2026, 11, 15, 9, 30))).toBe(
      'synx-completions-2026-12-15.csv',
    );
    expect(formatCompletionExportFilename(new Date(2026, 0, 5, 9, 30))).toBe(
      'synx-completions-2026-01-05.csv',
    );
  });

  it('detects whether CSV has data rows beyond the header', () => {
    expect(hasCsvDataRows('')).toBe(false);
    expect(hasCsvDataRows(EMPTY_CSV)).toBe(false);
    expect(hasCsvDataRows('<html>\n<body>502 Bad Gateway</body>\n</html>')).toBe(false);
    expect(hasCsvDataRows(SAMPLE_CSV)).toBe(true);
  });

  it('writes CSV to cache and opens native Share Sheet with text/csv', async () => {
    mocks.apiGet.mockResolvedValue({ data: SAMPLE_CSV });
    mocks.isAvailableAsync.mockResolvedValue(true);
    mocks.shareAsync.mockResolvedValue(undefined);

    const result = await exportCompletionsCsv({
      now: new Date(2026, 11, 15, 12, 0),
    });

    expect(mocks.apiGet).toHaveBeenCalledWith('/api/v1/completions/export', {
      responseType: 'text',
    });
    expect(mocks.fileCreate).toHaveBeenCalledWith({ overwrite: true });
    expect(mocks.fileWrite).toHaveBeenCalledWith(SAMPLE_CSV);
    expect(mocks.shareAsync).toHaveBeenCalledWith('file:///cache/synx-completions-2026-12-15.csv', {
      mimeType: 'text/csv',
      dialogTitle: 'Export completion log',
      UTI: 'public.comma-separated-values-text',
    });
    expect(result).toEqual({
      status: 'shared',
      filename: 'synx-completions-2026-12-15.csv',
      uri: 'file:///cache/synx-completions-2026-12-15.csv',
    });
  });

  it('returns empty status without writing or sharing when history is empty', async () => {
    mocks.apiGet.mockResolvedValue({ data: EMPTY_CSV });

    const result = await exportCompletionsCsv();

    expect(result).toEqual({
      status: 'empty',
      message: 'No completed tasks to export yet.',
    });
    expect(mocks.fileCreate).not.toHaveBeenCalled();
    expect(mocks.shareAsync).not.toHaveBeenCalled();
  });

  it('falls back to clipboard when Sharing.isAvailableAsync() returns false', async () => {
    mocks.apiGet.mockResolvedValue({ data: SAMPLE_CSV });
    mocks.isAvailableAsync.mockResolvedValue(false);
    mocks.setStringAsync.mockResolvedValue(true);

    const result = await exportCompletionsCsv({
      now: new Date(2026, 11, 15, 12, 0),
    });

    expect(mocks.setStringAsync).toHaveBeenCalledWith(SAMPLE_CSV);
    expect(mocks.fileCreate).not.toHaveBeenCalled();
    expect(mocks.shareAsync).not.toHaveBeenCalled();
    expect(result).toEqual({
      status: 'copied',
      filename: 'synx-completions-2026-12-15.csv',
    });
  });

  it('returns typed error on network/API failure', async () => {
    mocks.apiGet.mockRejectedValue(new Error('Network Error'));

    const result = await exportCompletionsCsv();

    expect(result).toEqual({
      status: 'error',
      message: 'Network Error',
    });
  });

  it('wires Export completion log (CSV) button in TasksSettingsSection', async () => {
    mocks.apiGet.mockResolvedValue({ data: SAMPLE_CSV });
    mocks.isAvailableAsync.mockResolvedValue(true);
    mocks.shareAsync.mockResolvedValue(undefined);

    const triggerImpact = vi.fn();
    const tree = TasksSettingsSection({ triggerImpact });
    const btn = findFirst(
      tree,
      (node) => node.props.testID === 'settings-export-completions-csv-btn',
    );

    expect(btn).toBeTruthy();
    expect(typeof btn!.props.onPress).toBe('function');
    if (typeof btn!.props.onPress === 'function') btn!.props.onPress();
    await vi.waitFor(() => {
      expect(mocks.shareAsync).toHaveBeenCalledTimes(1);
    });
    expect(triggerImpact).toHaveBeenCalledTimes(1);
    expect(mocks.showError).not.toHaveBeenCalled();
    expect(mocks.showSuccess).not.toHaveBeenCalled();
  });
});
