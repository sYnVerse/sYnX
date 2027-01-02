import * as Sentry from '@sentry/react-router';
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Await,
  Link,
  href,
  useFetcher,
  useLoaderData,
  useLocation,
  useNavigate,
  useRevalidator,
} from 'react-router';
import { readStoredValue, useStoredValue, writeStoredValue } from '~/client-storage';
import { GuestContext } from '~/guest-context';
import { getProfileLabel } from '~/profile-label';
import { WEB_VERSION } from '~/constants/changelog';
import { callWebApi } from '~/lib/api-client';
import {
  API_ENDPOINTS,
  ARCHIVE_PROMPT_DISMISSED_STORAGE_KEY,
  DEFAULT_TASK_SORT_MODE,
  QUICK_PICK_DURATION_MINUTES,
  applyOptimisticReorder,
  canArchiveList,
  canMoveTaskInDirection,
  clearArchivePromptDismissed,
  computeQuickScheduleReminderAt,
  describeDeleteTarget,
  formatCompletionDurationLabel,
  formatRescheduledToast,
  normalizeRecurrence,
  getCategoryTagEmoji,
  getIncompleteSubtasks,
  hasNonExpiredRecoveredDraftForTodo,
  isForgottenTimer,
  isListCompleted,
  isPresetCategory,
  isValidDeepLinkDate,
  getLocalTimeZone,
  markArchivePromptDismissed,
  parseDismissedArchivePrompts,
  resolveTaskSortMode,
  serializeDismissedArchivePrompts,
  shouldPromptSubtaskCompletion,
  shouldSuggestArchivingList,
  taskSortStorageKey,
  getEditableOverdueTasks,
  getSmartViewCounts,
  groupSmartViewTasks,
  groupSubtasksByParentId,
  type BatchOpenSubtasksConflict,
  type ListActivityEntry,
  type OverdueRescheduleTarget,
  type PendingDeleteRequest,
  type QuickScheduleTarget,
  type SmartViewTask,
  type SubtaskCompletionAction,
  type TimeStatsResponse,
} from '@synx/shared';
import { isValidSentryUserId } from '@synx/shared/sentry-scrub';
import { MAX_LIST_NAME_LENGTH } from '@synx/shared/write-limits';
import type { CompletionSummary, Todo } from '@synx/backend/services/to-do-manager';
import {
  completeSmartViewTask,
  saveSmartViewBatchEdit,
  toggleSmartViewTimer,
  type SmartViewBatchSaveInput,
} from './smart-view-actions';

import type { loader as listLoader } from './loader.server';
import { useEditTaskFetcherToasts, useFetcherToast } from './hooks/useFetcherToast';
import {
  BatchSaveRunners,
  resolveRecoveredTodoForModal,
  useEditTaskBatchSave,
} from './hooks/useEditTaskBatchSave';
import {
  OptimisticCreateRunners,
  isTempTodoId,
  mergeOptimisticSmartViewTasks,
  useOptimisticCreates,
} from './hooks/useOptimisticCreates';
import { useGuestLists } from './hooks/useGuestLists';
import { useProfileSettings } from './hooks/useProfileSettings';
import { useListDialogs } from './hooks/useListDialogs';
import { useVisibleTodos, type Filter } from './hooks/useVisibleTodos';
import { useBrowserReminders } from './hooks/useBrowserReminders';
import { useWebMcpTools } from './hooks/useWebMcpTools';
import { useSubtaskCompletionPrompt } from './hooks/useSubtaskCompletionPrompt';
import { useRealtimeSync } from './hooks/useRealtimeSync';
import { useGoogleTasksWebIntegration } from './hooks/useGoogleTasksWebIntegration';
import type { SettingsCategoryId } from './components/settings/types';

import { shouldAutoOpenChangelog } from './changelog-visibility';
import { UnsavedChangesModal } from '~/components/UnsavedChangesModal';
import { WebModal } from '~/components/WebModal';
import { lazyWithRetry } from '~/utils/lazyWithRetry';

const CalendarView = lazyWithRetry(() =>
  import('~/components/calendar-view').then((m) => ({ default: m.CalendarView })),
);
const EditTaskModal = lazyWithRetry(() =>
  import('~/components/calendar/EditTaskModal').then((m) => ({ default: m.EditTaskModal })),
);
const ProfileModal = lazyWithRetry(() =>
  import('./components/ProfileModal').then((m) => ({ default: m.ProfileModal })),
);
const ActivityLogModal = lazyWithRetry(() =>
  import('./components/ActivityLogModal').then((m) => ({ default: m.ActivityLogModal })),
);
const WhatsNewModal = lazyWithRetry(() =>
  import('./components/WhatsNewModal').then((m) => ({ default: m.WhatsNewModal })),
);
const KeyboardShortcutsModal = lazyWithRetry(() =>
  import('./components/KeyboardShortcutsModal').then((m) => ({
    default: m.KeyboardShortcutsModal,
  })),
);
const GlobalSearchModal = lazyWithRetry(() =>
  import('./components/GlobalSearchModal').then((m) => ({ default: m.GlobalSearchModal })),
);
const SmartViewPanel = lazyWithRetry(() =>
  import('./components/SmartViewPanel').then((m) => ({ default: m.SmartViewPanel })),
);
const TimeInsightsPanel = lazyWithRetry(() =>
  import('./components/TimeInsightsPanel').then((m) => ({ default: m.TimeInsightsPanel })),
);
const ListDialogs = lazyWithRetry(() =>
  import('./components/ListDialogs').then((m) => ({ default: m.ListDialogs })),
);
const WishlistItemModal = lazyWithRetry(() =>
  import('./components/WishlistItemModal').then((m) => ({ default: m.WishlistItemModal })),
);
const GuestImportModal = lazyWithRetry(() =>
  import('./components/GuestImportModal').then((m) => ({ default: m.GuestImportModal })),
);
const SubtaskCompletionModal = lazyWithRetry(() =>
  import('./components/SubtaskCompletionModal').then((m) => ({
    default: m.SubtaskCompletionModal,
  })),
);
const BulkDeleteConfirmModal = lazyWithRetry(() =>
  import('./components/BulkDeleteConfirmModal').then((m) => ({
    default: m.BulkDeleteConfirmModal,
  })),
);
import {
  UnsavedChangesProvider,
  useHasUnsavedChanges,
  useIsCurrentlyDirty,
  useUnsavedChangesBlocker,
  useUnsavedChangesWarning,
} from '~/hooks/useUnsavedChangesGuard';
import {
  CompletedSectionToggle,
  Confetti,
  EmptyState,
  ProgressRing,
  Toast,
  type WebToastAction,
} from './components/ui-bits';
import { TodoItem } from './components/TodoItem';
import { Sidebar } from './components/Sidebar';
import { CreateTaskForm } from './components/CreateTaskForm';
import { TaskToolbar } from './components/TaskToolbar';
import { ChristmasSnowOverlay, FrostSnowdriftTrim } from './components/ChristmasDecorations';
import {
  CHRISTMAS_THEME_ID,
  FESTIVE_ANIMATIONS_STORAGE_KEY,
  resolveFestiveAnimationsEnabled,
  resolveWebTheme,
  shouldRunFestiveAnimations,
  useDocumentHidden,
  usePrefersReducedMotion,
} from './christmas-theme';
import { StickyActiveTimerBar } from './components/StickyActiveTimerBar';
import { useKeyboardShortcuts } from './hooks/useKeyboardShortcuts';
import { WishlistItemCard } from './components/WishlistItemCard';
import type { WishlistItemDraft } from './components/WishlistItemModal';
import { BulkActionBar } from './components/BulkActionBar';
import type { BulkDeleteSummary } from './components/BulkDeleteConfirmModal';
import { useTaskSelection } from './hooks/useTaskSelection';
import {
  createPendingBulkDeleteController,
  executeBatchTodoAction,
  formatBatchResultToast,
  type AggregatedBatchResult,
  type BatchActionPayload,
} from './batch-actions';
import { GUEST_STORAGE_KEY } from './guest-lists';
import {
  GUEST_COMPLETIONS_STORAGE_KEY,
  computeUsageStatsFromLists,
  parseGuestCompletions,
  removeGuestCompletionsForImport,
  serializeGuestCompletions,
} from './guest-completions';
import {
  GUEST_IMPORT_DISMISSED_KEY,
  computeGuestListsSignature,
  getDismissedImportSignature,
  parseImportableGuestLists,
  removeImportedGuestLists,
  shouldSuppressGuestImportPromptForSearch,
  withDismissedImportSignature,
} from './guest-import-dismissal';
import {
  buildOpenInAppHref,
  buildUrlWithView,
  parseUrlView,
  type UrlViewParam,
} from './url-view-state';

function TodoPageNavigationGuard() {
  const hasUnsavedChanges = useHasUnsavedChanges();
  const isCurrentlyDirty = useIsCurrentlyDirty();
  useUnsavedChangesWarning(hasUnsavedChanges);
  const { isBlocked, proceed, reset } = useUnsavedChangesBlocker(isCurrentlyDirty);
  return (
    <UnsavedChangesModal
      open={isBlocked}
      title="Unsaved changes"
      message="You have unsaved changes. Leave this page and discard them?"
      onCancel={reset}
      onDiscard={proceed}
    />
  );
}

export default function TodoPage({
  isIndexRedirecting = false,
}: {
  isIndexRedirecting?: boolean;
} = {}) {
  return (
    <UnsavedChangesProvider>
      <TodoPageContent isIndexRedirecting={isIndexRedirecting} />
    </UnsavedChangesProvider>
  );
}

export function syncWebSentryUser(isLoggedIn: boolean, userId: string | null | undefined): void {
  Sentry.setUser(isLoggedIn && isValidSentryUserId(userId) ? { id: userId } : null);
}

function TodoPageContent({ isIndexRedirecting = false }: { isIndexRedirecting?: boolean }) {
  const {
    userId,
    email,
    isLoggedIn,
    settings,
    signedInAccounts,
    lists: serverLists,
    activeListId,
    stats: serverStats,
    completionStatsByTodoId: serverCompletionStatsByTodoId,
    pendingDeleteRequests,
    ownedPendingDeleteRequests,
    providerProfile,
    listActivity: loaderListActivity,
  } = useLoaderData<typeof listLoader>();

  useEffect(() => {
    syncWebSentryUser(isLoggedIn, userId);
  }, [isLoggedIn, userId]);

  const profileLabel = getProfileLabel({
    email,
    displayName: settings?.displayName,
    displayNameSet: settings?.displayNameSet,
  });

  const navigate = useNavigate();
  const revalidator = useRevalidator();
  const createFetcher = useFetcher<{
    success?: boolean;
    deletedId?: string;
    pendingApproval?: boolean;
    message?: string;
    error?: string;
  }>();
  const clearFetcher = useFetcher<{
    success?: boolean;
    pendingApproval?: boolean;
    message?: string;
    error?: string;
  }>();
  const listFetcher = useFetcher<{
    success?: boolean;
    pendingApproval?: boolean;
    message?: string;
    error?: string;
  }>();
  const deleteRequestFetcher = useFetcher();
  const activityFetcher = useFetcher<{
    success?: boolean;
    entries?: ListActivityEntry[];
    listName?: string;
    error?: string;
  }>();
  const settingsFetcher = useFetcher();
  const suggestionFetcher = useFetcher();
  const timeZoneFetcher = useFetcher();
  const completionActionFetcher = useFetcher<{
    success?: boolean;
    todo?: Todo;
    error?: string;
  }>();
  const reorderFetcher = useFetcher<{
    success?: boolean;
    todos?: Todo[];
    error?: string;
  }>();
  const guestImportFetcher = useFetcher<{
    success?: boolean;
    importedIds?: string[];
    error?: string;
  }>();
  const initTimeZoneSent = useRef(false);
  const pendingGuestImportUserRef = useRef<string | null>(null);
  const prevGuestImportBusyRef = useRef(false);

  // Fill in the home time zone (used by repeating reminders) once from this
  // browser when the account has none. Never changed silently afterwards;
  // the user changes it under Profile → Home time zone.
  const submitTimeZoneFetcher = timeZoneFetcher.submit;
  useEffect(() => {
    if (!isLoggedIn || isIndexRedirecting || settings?.timeZone || initTimeZoneSent.current) return;
    const zone = getLocalTimeZone();
    if (!zone) return;
    initTimeZoneSent.current = true;
    void submitTimeZoneFetcher({ intent: 'initTimeZone', timeZone: zone }, { method: 'post' });
  }, [isLoggedIn, isIndexRedirecting, settings?.timeZone, submitTimeZoneFetcher]);

  const {
    hydrated,
    guestLists,
    guestCompletionStatsByTodoId,
    importableGuestLists,
    lists: rawLists,
    activeListMeta: rawActiveListMeta,
    effectiveActiveListId,
    isSharedServerList,
    todos,
    canSetReminders,
    guestContextValue,
    handleGuestAction,
    rescheduleOverdue,
    batchAction,
    setGuestCompletionDuration,
  } = useGuestLists({
    isLoggedIn,
    userId,
    serverLists,
    activeListId,
    isIndexRedirecting,
  });

  const completionStatsByTodoId =
    isLoggedIn || isSharedServerList ? serverCompletionStatsByTodoId : guestCompletionStatsByTodoId;

  const usageStats = useMemo(
    () => (!isLoggedIn ? computeUsageStatsFromLists(guestLists) : serverStats),
    [isLoggedIn, guestLists, serverStats],
  );

  const inputRef = useRef<HTMLInputElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const location = useLocation();
  const taskParam = location.search ? new URLSearchParams(location.search).get('task') : null;
  const initialTaskParam =
    !isIndexRedirecting && taskParam && todos.some((t) => t.id === taskParam) ? taskParam : null;
  const urlDeepLinkParams = useMemo(() => {
    if (isIndexRedirecting || !location.search) {
      return {
        q: null as string | null,
        date: null as string | null,
        action: null as string | null,
      };
    }
    const params = new URLSearchParams(location.search);
    return {
      q: params.get('q'),
      date: params.get('date'),
      action: params.get('action'),
    };
  }, [isIndexRedirecting, location.search]);
  const currentDeepLinkKey =
    urlDeepLinkParams.q !== null ||
    urlDeepLinkParams.date !== null ||
    urlDeepLinkParams.action === 'newTask'
      ? `${location.pathname}|${location.search}`
      : null;
  const initialDeepLinkDate =
    urlDeepLinkParams.date && isValidDeepLinkDate(urlDeepLinkParams.date)
      ? `${urlDeepLinkParams.date.trim()}T09:00`
      : '';
  const [showKeyboardShortcuts, setShowKeyboardShortcuts] = useState(false);
  const [showGlobalSearch, setShowGlobalSearch] = useState(false);
  const { activeSmartView, activeTimeInsights } = useMemo(
    () => parseUrlView(location.search),
    [location.search],
  );
  const setUrlView = useCallback(
    (nextView: UrlViewParam | null) => {
      const targetUrl = buildUrlWithView(
        location.pathname,
        location.search,
        nextView,
        location.hash,
      );
      if (targetUrl === `${location.pathname}${location.search}${location.hash}`) return;
      void navigate(targetUrl);
    },
    [location.hash, location.pathname, location.search, navigate],
  );
  const [loggedTodaySeconds, setLoggedTodaySeconds] = useState(0);
  const [forgottenTimerPrompt, setForgottenTimerPrompt] = useState<{
    completionId: string;
    taskText: string;
    elapsedSeconds: number;
    estimatedMinutes: number | null;
  } | null>(null);
  const [forgottenTimerSaving, setForgottenTimerSaving] = useState(false);
  const [editingSmartViewTodo, setEditingSmartViewTodo] = useState<SmartViewTask | null>(null);
  const [serverSmartViewTodos, setServerSmartViewTodos] = useState<SmartViewTask[]>([]);
  const [smartViewLoading, setSmartViewLoading] = useState(false);
  const [smartViewRefreshSeq, setSmartViewRefreshSeq] = useState(0);
  const [isReschedulingOverdue, setIsReschedulingOverdue] = useState(false);
  const [quickSchedulingIds, setQuickSchedulingIds] = useState<Set<string>>(() => new Set());
  const [smartViewSubtaskPrompt, setSmartViewSubtaskPrompt] = useState<{
    task: SmartViewTask;
    openSubtaskCount: number;
    pendingDeleteCount?: number;
  } | null>(null);
  const listNameInputRef = useRef<HTMLInputElement>(null);

  const [filter, setFilter] = useState<Filter>('all');
  // The list's Completed section starts collapsed, isn't remembered, and
  // collapses again when another list is opened.
  const [completedOpenListId, setCompletedOpenListId] = useState<string | null>(null);
  const [newPriority, setNewPriority] = useState<'low' | 'medium' | 'high' | 'none'>('none');
  const [newDurationMinutes, setNewDurationMinutes] = useState<number | null>(null);
  const [showDurationPicker, setShowDurationPicker] = useState<boolean>(false);
  const [reminderMode, setReminderMode] = useState<'none' | 'duration' | 'specific'>(() =>
    initialDeepLinkDate ? 'specific' : 'none',
  );
  const [reminderDuration, setReminderDuration] = useState<number>(5);
  const [reminderDateTime, setReminderDateTime] = useState<string>(() => initialDeepLinkDate);
  const [showReminderPanel, setShowReminderPanel] = useState<boolean>(false);

  const [toast, setToast] = useState<{
    message: string;
    visible: boolean;
    actions?: WebToastAction[];
  }>({ message: '', visible: false });
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const [isProfileOpen, setIsProfileOpen] = useState(false);
  const [initialSettingsCategory, setInitialSettingsCategory] = useState<
    SettingsCategoryId | undefined
  >(undefined);
  const handleInitialCategoryApplied = useCallback(() => {
    setInitialSettingsCategory(undefined);
  }, []);

  // The changelog opens by itself once per new version for returning users
  // (after hydration), or when the user opens it from the menu.
  const [lastSeenChangelog, setLastSeenChangelog] = useStoredValue('last_seen_changelog_version');
  const [isChangelogOpenedManually, setIsChangelogOpenedManually] = useState(false);
  const isChangelogOpen =
    isChangelogOpenedManually ||
    shouldAutoOpenChangelog({
      hydrated,
      isIndexRedirecting,
      lastSeenVersion: lastSeenChangelog,
      currentVersion: WEB_VERSION,
    });

  // Seed last_seen_changelog_version on first visit so future version bumps
  // automatically show What's New without flashing the modal on initial load.
  useEffect(() => {
    if (hydrated && !isIndexRedirecting && !lastSeenChangelog) {
      setLastSeenChangelog(WEB_VERSION);
    }
  }, [hydrated, isIndexRedirecting, lastSeenChangelog, setLastSeenChangelog]);

  const [dismissedGuestImportsRaw, setDismissedGuestImportsRaw] = useStoredValue(
    GUEST_IMPORT_DISMISSED_KEY,
  );
  const [suppressGuestImportOnSwitch] = useState(() =>
    shouldSuppressGuestImportPromptForSearch(location.search),
  );

  const guestImportSignature = useMemo(
    () => computeGuestListsSignature(importableGuestLists),
    [importableGuestLists],
  );
  const dismissedGuestImportSig = useMemo(
    () => (isLoggedIn ? getDismissedImportSignature(dismissedGuestImportsRaw, userId) : null),
    [dismissedGuestImportsRaw, isLoggedIn, userId],
  );
  const isGuestImportOpen =
    hydrated &&
    isLoggedIn &&
    !isIndexRedirecting &&
    !isChangelogOpen &&
    !suppressGuestImportOnSwitch &&
    importableGuestLists.length > 0 &&
    dismissedGuestImportSig !== guestImportSignature;

  const handleSkipGuestImport = () => {
    if (!userId || !guestImportSignature) return;
    setDismissedGuestImportsRaw(
      withDismissedImportSignature(
        readStoredValue(GUEST_IMPORT_DISMISSED_KEY),
        userId,
        guestImportSignature,
      ),
    );
  };

  const handleImportSelectedGuestLists = (selectedIds: string[]) => {
    if (!isLoggedIn || guestImportFetcher.state !== 'idle') return;
    const selectedSet = new Set(selectedIds);
    const chosen = importableGuestLists.filter((g) => selectedSet.has(g.id));
    if (chosen.length === 0) return;

    const chosenTodoIds = new Set<string>();
    for (const gList of chosen) {
      if (!Array.isArray(gList.todos)) continue;
      for (const todo of gList.todos) {
        if (typeof todo.id === 'string' && todo.id) {
          chosenTodoIds.add(todo.id);
        }
      }
    }
    const storedCompletions = parseGuestCompletions(readStoredValue(GUEST_COMPLETIONS_STORAGE_KEY));
    const selectedCompletions = storedCompletions.filter(
      (record) => selectedSet.has(record.listId) || chosenTodoIds.has(record.todoId),
    );

    pendingGuestImportUserRef.current = userId;
    const form = new FormData();
    form.append('intent', 'migrateGuestLists');
    form.append('guestLists', JSON.stringify(chosen));
    if (selectedCompletions.length > 0) {
      form.append('guestCompletions', JSON.stringify(selectedCompletions));
    }
    void guestImportFetcher.submit(form, { method: 'post' });
  };

  const handleCloseChangelog = () => {
    setLastSeenChangelog(WEB_VERSION);
    setIsChangelogOpenedManually(false);
  };

  const [savedViewMode, setSavedViewMode] = useStoredValue('synx_view_mode');
  const viewMode: 'list' | 'calendar' = savedViewMode === 'calendar' ? 'calendar' : 'list';

  const changeViewMode = (mode: 'list' | 'calendar') => {
    setSavedViewMode(mode);
  };

  // UX additions: theme, search, sort, share popup
  const [savedTheme, setSavedTheme] = useStoredValue('synx_theme');
  const theme = resolveWebTheme(savedTheme);
  const isChristmasTheme = theme === CHRISTMAS_THEME_ID;
  const [savedFestiveAnimations, setSavedFestiveAnimations] = useStoredValue(
    FESTIVE_ANIMATIONS_STORAGE_KEY,
  );
  const festiveAnimationsEnabled = resolveFestiveAnimationsEnabled(savedFestiveAnimations);
  const setFestiveAnimationsEnabled = useCallback(
    (enabled: boolean) => {
      setSavedFestiveAnimations(enabled ? 'true' : 'false');
    },
    [setSavedFestiveAnimations],
  );
  const prefersReducedMotion = usePrefersReducedMotion();
  const isDocumentHidden = useDocumentHidden();
  const festiveAnimationsActive = shouldRunFestiveAnimations({
    theme,
    festiveAnimationsEnabled,
    prefersReducedMotion,
  });
  const [snowmanBounceSeq, setSnowmanBounceSeq] = useState(0);
  const triggerSnowmanBounce = useCallback(() => {
    if (festiveAnimationsActive) {
      setSnowmanBounceSeq((s) => s + 1);
    }
  }, [festiveAnimationsActive]);
  const [searchQuery, setSearchQuery] = useState(() => urlDeepLinkParams.q?.trim() || '');
  // Each list remembers its "Sort by" choice in this browser (Reminder Time
  // until one is picked). The server render and hydration use the default.
  const [savedSortBy, setSavedSortBy] = useStoredValue(
    taskSortStorageKey(effectiveActiveListId || ''),
  );
  const sortBy = resolveTaskSortMode(DEFAULT_TASK_SORT_MODE, savedSortBy);
  const [showSharePopover, setShowSharePopover] = useState(false);
  const sharePopoverRef = useRef<HTMLDivElement>(null);

  const [showActivityModal, setShowActivityModal] = useState(false);
  const [detailsTodoId, setDetailsTodoId] = useState<string | null>(() => initialTaskParam);
  const [reopenInlineDraft, setReopenInlineDraft] = useState<{
    todoId: string;
    text: string;
    seq: number;
  } | null>(null);

  // Apply the saved theme to the page once it is read from localStorage.
  // Skip while routes/_index is transiently redirecting to /$id so tests wait for the settled route.
  useEffect(() => {
    if (!hydrated || isIndexRedirecting) return;
    document.documentElement.setAttribute('data-theme', theme);
    document.documentElement.setAttribute('data-hydrated', 'true');
  }, [hydrated, isIndexRedirecting, theme]);

  const changeTheme = (newTheme: string) => {
    setSavedTheme(newTheme);
  };

  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (
        sharePopoverRef.current &&
        e.target instanceof Node &&
        !sharePopoverRef.current.contains(e.target)
      ) {
        setShowSharePopover(false);
      }
    }
    if (showSharePopover) document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [showSharePopover]);

  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const toastOnCloseRef = useRef<(() => void) | undefined>(undefined);
  const dismissToast = useCallback(() => {
    if (toastTimerRef.current) {
      clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
    toastOnCloseRef.current = undefined;
    setToast((t) => ({ ...t, visible: false }));
  }, []);

  const showToast = useCallback(
    (
      message: string,
      options?: {
        actions?: WebToastAction[];
        durationMs?: number | null;
        onClose?: () => void;
      },
    ) => {
      toastOnCloseRef.current = options?.onClose;
      setToast({ message, visible: true, actions: options?.actions });
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      if (options?.durationMs === null) {
        toastTimerRef.current = null;
        return;
      }
      const duration = options?.durationMs ?? (message.startsWith("Couldn't save") ? 4000 : 2200);
      toastTimerRef.current = setTimeout(() => {
        toastTimerRef.current = null;
        const onClose = toastOnCloseRef.current;
        toastOnCloseRef.current = undefined;
        setToast((t) => ({ ...t, visible: false }));
        onClose?.();
      }, duration);
    },
    [],
  );

  const [optimisticallyUnarchivedLists, setOptimisticallyUnarchivedLists] = useState<
    Map<string, number>
  >(() => new Map());
  const rawListsRef = useRef(rawLists);
  useEffect(() => {
    rawListsRef.current = rawLists;
  });

  const lists = useMemo(() => {
    if (optimisticallyUnarchivedLists.size === 0) return rawLists;
    return rawLists.map((l) => {
      const recorded = optimisticallyUnarchivedLists.get(l.id);
      return recorded !== undefined && l.archived_at === recorded ? { ...l, archived_at: null } : l;
    });
  }, [rawLists, optimisticallyUnarchivedLists]);

  const activeListMeta = useMemo(() => {
    if (!rawActiveListMeta) return rawActiveListMeta;
    const recorded = optimisticallyUnarchivedLists.get(rawActiveListMeta.id);
    return recorded !== undefined && rawActiveListMeta.archived_at === recorded
      ? { ...rawActiveListMeta, archived_at: null }
      : rawActiveListMeta;
  }, [rawActiveListMeta, optimisticallyUnarchivedLists]);

  const handleListUnarchivedOptimistically = useCallback((listId: string) => {
    const currentArchivedAt = rawListsRef.current.find((l) => l.id === listId)?.archived_at;
    if (!currentArchivedAt) return;
    setOptimisticallyUnarchivedLists((prev) => {
      let changed = false;
      const next = new Map(prev);
      for (const [id, archivedAtWhenUnarchived] of prev.entries()) {
        const match = rawListsRef.current.find((l) => l.id === id);
        if (!match || !match.archived_at || match.archived_at !== archivedAtWhenUnarchived) {
          next.delete(id);
          changed = true;
        }
      }
      if (next.get(listId) !== currentArchivedAt) {
        next.set(listId, currentArchivedAt);
        changed = true;
      }
      return changed ? next : prev;
    });
  }, []);

  const showToastRef = useRef(showToast);
  useEffect(() => {
    showToastRef.current = showToast;
  });

  const {
    entries: optimisticCreateEntries,
    seenOrDismissedIds: optimisticSeenOrDismissedIds,
    mergedTodos: todosWithOptimisticCreates,
    pendingSubmissions: pendingCreateSubmissions,
    submitOptimisticCreate,
    handleCreateSettled,
    dismissOptimisticCreateById,
  } = useOptimisticCreates({
    serverTodos: todos,
    activeListId: effectiveActiveListId,
    activeListRevision: activeListMeta?.revision,
    showToast,
    onListUnarchived: handleListUnarchivedOptimistically,
  });

  const handleOptimisticCreateSubtask = useCallback(
    ({ parentId, text }: { parentId: string; text: string }) => {
      if (!effectiveActiveListId) return;
      submitOptimisticCreate({
        listId: effectiveActiveListId,
        formPayload: {
          intent: 'create',
          text,
          parentId,
          priority: 'none',
        },
        tempTodo: {
          text,
          parentId,
          priority: 'none',
          recurrence: 'none',
        },
      });
    },
    [effectiveActiveListId, submitOptimisticCreate],
  );

  useEffect(() => {
    if (isIndexRedirecting || typeof window === 'undefined') return;
    const params = new URLSearchParams(location.search);
    const hasSwitched = shouldSuppressGuestImportPromptForSearch(location.search);
    const hasAccountLimit = params.get('accountLimit') === '1';
    if (!hasSwitched && !hasAccountLimit) return;

    if (hasAccountLimit) {
      showToastRef.current('You can sign in to up to 5 accounts at once.', { durationMs: 4000 });
    }
    params.delete('switched');
    params.delete('accountLimit');
    const qs = params.toString();
    const nextUrl = `${window.location.pathname}${qs ? `?${qs}` : ''}${window.location.hash}`;
    window.history.replaceState(window.history.state, '', nextUrl);
  }, [isIndexRedirecting, location.search]);

  useEffect(() => {
    const isBusy = guestImportFetcher.state !== 'idle';
    const wasBusy = prevGuestImportBusyRef.current;
    prevGuestImportBusyRef.current = isBusy;
    if (!wasBusy || isBusy) return;

    const submittedUserId = pendingGuestImportUserRef.current;
    if (!submittedUserId) return;
    pendingGuestImportUserRef.current = null;

    const data = guestImportFetcher.data;
    if (data?.success) {
      const confirmedIds = Array.isArray(data.importedIds) ? data.importedIds : [];
      const currentRaw = readStoredValue(GUEST_STORAGE_KEY);
      const confirmedSet = new Set(confirmedIds);
      const confirmedTodoIds: string[] = [];
      for (const gList of parseImportableGuestLists(currentRaw)) {
        if (!confirmedSet.has(gList.id) || !Array.isArray(gList.todos)) continue;
        for (const todo of gList.todos) {
          if (typeof todo.id === 'string' && todo.id) confirmedTodoIds.push(todo.id);
        }
      }
      const nextRaw = removeImportedGuestLists(currentRaw, confirmedIds);
      writeStoredValue(GUEST_STORAGE_KEY, nextRaw);

      if (confirmedIds.length > 0 || confirmedTodoIds.length > 0) {
        const currentCompletions = parseGuestCompletions(
          readStoredValue(GUEST_COMPLETIONS_STORAGE_KEY),
        );
        const remainingCompletions = removeGuestCompletionsForImport(currentCompletions, {
          listIds: confirmedIds,
          todoIds: confirmedTodoIds,
        });
        writeStoredValue(
          GUEST_COMPLETIONS_STORAGE_KEY,
          serializeGuestCompletions(remainingCompletions),
        );
      }

      const remaining = parseImportableGuestLists(nextRaw);
      if (remaining.length > 0) {
        const nextSig = computeGuestListsSignature(remaining);
        setDismissedGuestImportsRaw(
          withDismissedImportSignature(
            readStoredValue(GUEST_IMPORT_DISMISSED_KEY),
            submittedUserId,
            nextSig,
          ),
        );
      }
      showToastRef.current(
        confirmedIds.length === 1
          ? '✓ Imported 1 guest list'
          : `✓ Imported ${confirmedIds.length} guest lists`,
      );
    } else {
      showToastRef.current(data?.error || "Couldn't import your guest lists. Please try again.", {
        durationMs: 4000,
      });
    }
  }, [guestImportFetcher.state, guestImportFetcher.data, setDismissedGuestImportsRaw]);

  const {
    emailEnabled,
    setEmailEnabled,
    smsEnabled,
    setSmsEnabled,
    phoneInput,
    setPhoneInput,
    phoneCarrier,
    setPhoneCarrier,
    discordEnabled,
    setDiscordEnabled,
    discordInput,
    setDiscordInput,
    displayNameInput,
    setDisplayNameInput,
    homeTimeZoneInput,
    setHomeTimeZoneInput,
    pendingNameSuggestion,
    acceptNameSuggestion,
    dismissNameSuggestion,
    timeZoneOptions,
    browserTimeZone,
    showUnsavedPrompt,
    setShowUnsavedPrompt,
    resetSettings,
    handleSaveSettings,
    requestCloseProfile,
    smartQuickAddEnabled,
    setSmartQuickAddEnabled,
    archiveSuggestionsEnabled,
    setArchiveSuggestionsEnabled,
  } = useProfileSettings({
    settings,
    providerProfile,
    hydrated,
    isProfileOpen,
    setIsProfileOpen,
    settingsFetcher,
    suggestionFetcher,
    timeZoneFetcher,
    showToast,
  });

  const {
    listToDelete,
    setListToDelete,
    listToRename,
    setListToRename,
    renameInput,
    setRenameInput,
    isCreateListOpen,
    setIsCreateListOpen,
    newListInput,
    setNewListInput,
    newListCategory,
    setNewListCategory,
    customCategoryInput,
    setCustomCategoryInput,
    listToEditCategory,
    setListToEditCategory,
    editCategorySelection,
    setEditCategorySelection,
    editCustomCategoryInput,
    setEditCustomCategoryInput,
    renameListInputRef,
    createListInputRef,
    editCategoryInputRef,
    isAnyModalOpen,
  } = useListDialogs({
    showUnsavedPrompt,
    setShowUnsavedPrompt,
    showActivityModal,
    setShowActivityModal,
    isChangelogOpen,
    handleCloseChangelog,
    isProfileOpen,
    requestCloseProfile,
  });

  // Inline List Title Edit State (Main Panel Header)
  const activeListName = activeListMeta?.name || 'My Tasks';
  const activeListShareMode: 'private' | 'public_read' | 'public_edit' =
    activeListMeta?.share_mode === 'public_read' || activeListMeta?.share_mode === 'public_edit'
      ? activeListMeta.share_mode
      : 'private';
  const isOwner = activeListMeta ? activeListMeta.owner_id === userId : false;
  const activeIsWishlist = Boolean(activeListMeta?.is_wishlist);
  const effectiveViewMode: 'list' | 'calendar' = activeIsWishlist ? 'list' : viewMode;
  const effectiveFilter: Filter = activeIsWishlist ? 'all' : filter;
  const activeHideClaimsFromOwner =
    activeListMeta?.hide_claims_from_owner === undefined ||
    activeListMeta?.hide_claims_from_owner === null
      ? true
      : Boolean(activeListMeta.hide_claims_from_owner);
  const [wishlistModalOpen, setWishlistModalOpen] = useState(false);
  const [editingWishlistTodo, setEditingWishlistTodo] = useState<Todo | null>(null);
  const pendingWishlistToastRef = useRef<string | null>(null);
  const lastDeletedCreateDataRef = useRef<typeof createFetcher.data>(undefined);

  useEffect(() => {
    if (createFetcher.state !== 'idle' || !createFetcher.data) return;
    if (lastDeletedCreateDataRef.current !== createFetcher.data) {
      lastDeletedCreateDataRef.current = createFetcher.data;
      if (
        createFetcher.data.success === true &&
        !createFetcher.data.pendingApproval &&
        createFetcher.data.deletedId
      ) {
        dismissOptimisticCreateById(createFetcher.data.deletedId);
      }
    }
    if (!pendingWishlistToastRef.current) return;
    const msg = pendingWishlistToastRef.current;
    pendingWishlistToastRef.current = null;
    if (!createFetcher.data?.error && !createFetcher.data?.pendingApproval) {
      showToast(msg);
    }
  }, [createFetcher.state, createFetcher.data, showToast, dismissOptimisticCreateById]);
  // Name others see on this user's shared lists (saved value, not unsaved edits).
  const ownDisplayName = settings?.displayNameSet ? settings?.displayName : null;
  const canEdit =
    isOwner ||
    (isLoggedIn && activeListShareMode === 'public_edit') ||
    (!isLoggedIn && !isSharedServerList) ||
    !activeListMeta;

  const handleSaveWishlistItem = useCallback(
    (draft: WishlistItemDraft) => {
      if (draft.id && isTempTodoId(draft.id)) return;
      if (!isLoggedIn && !isSharedServerList) {
        if (draft.id) {
          showToast('Sign in to edit wishlist gift details across devices.');
        } else {
          handleGuestAction('create', {
            text: draft.text,
            itemUrl: draft.itemUrl || null,
            itemPrice: draft.itemPrice || null,
            itemImageUrl: draft.itemImageUrl || null,
            itemNotes: draft.itemNotes || null,
          });
        }
        return;
      }
      const payload: Record<string, string> = draft.id
        ? {
            intent: 'updateTodo',
            id: draft.id,
            text: draft.text,
            itemUrl: draft.itemUrl,
            itemPrice: draft.itemPrice,
            itemImageUrl: draft.itemImageUrl,
            itemNotes: draft.itemNotes,
          }
        : {
            intent: 'create',
            text: draft.text,
            priority: 'none',
            recurrence: 'none',
            itemUrl: draft.itemUrl,
            itemPrice: draft.itemPrice,
            itemImageUrl: draft.itemImageUrl,
            itemNotes: draft.itemNotes,
          };
      if (!draft.id && effectiveActiveListId) {
        submitOptimisticCreate({
          listId: effectiveActiveListId,
          formPayload: payload,
          tempTodo: {
            text: draft.text,
            priority: 'none',
            recurrence: 'none',
            itemUrl: draft.itemUrl || null,
            itemPrice: draft.itemPrice || null,
            itemImageUrl: draft.itemImageUrl || null,
            itemNotes: draft.itemNotes || null,
            isClaimed: false,
            claimedByName: null,
            claimedAt: null,
            claimedByMe: false,
          },
          onSuccessMessage: '✓ Gift added',
        });
        return;
      }
      pendingWishlistToastRef.current = draft.id ? '✓ Gift updated' : '✓ Gift added';
      void createFetcher.submit(payload, { method: 'post' });
    },
    [
      createFetcher,
      effectiveActiveListId,
      handleGuestAction,
      isLoggedIn,
      isSharedServerList,
      showToast,
      submitOptimisticCreate,
    ],
  );

  const handleClaimWishlistItem = useCallback(
    async (todoId: string, name: string | null): Promise<{ ok: boolean; error?: string }> => {
      if (isTempTodoId(todoId)) {
        return { ok: false, error: 'Please wait until this gift finishes saving.' };
      }
      try {
        const res = await fetch(`/api/v1/todos/${encodeURIComponent(todoId)}/claim`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify({ name }),
        });
        const rawData: unknown = await res.json().catch(() => null);
        const errorMsg =
          typeof rawData === 'object' &&
          rawData !== null &&
          'error' in rawData &&
          typeof rawData.error === 'string'
            ? rawData.error
            : undefined;
        if (!res.ok) {
          if (res.status === 409) {
            void revalidator.revalidate();
          }
          return { ok: false, error: errorMsg || 'Could not claim gift' };
        }
        showToast('✓ Gift claimed!');
        void revalidator.revalidate();
        return { ok: true };
      } catch {
        return { ok: false, error: 'Network error — please try again.' };
      }
    },
    [revalidator, showToast],
  );

  const handleUnclaimWishlistItem = useCallback(
    async (todoId: string): Promise<{ ok: boolean; error?: string }> => {
      if (isTempTodoId(todoId)) {
        return { ok: false, error: 'Please wait until this gift finishes saving.' };
      }
      try {
        const res = await fetch(`/api/v1/todos/${encodeURIComponent(todoId)}/claim`, {
          method: 'DELETE',
          credentials: 'include',
        });
        const rawData: unknown = await res.json().catch(() => null);
        const errorMsg =
          typeof rawData === 'object' &&
          rawData !== null &&
          'error' in rawData &&
          typeof rawData.error === 'string'
            ? rawData.error
            : undefined;
        if (!res.ok) {
          return { ok: false, error: errorMsg || 'Could not unclaim gift' };
        }
        showToast('Gift unclaimed');
        void revalidator.revalidate();
        return { ok: true };
      } catch {
        return { ok: false, error: 'Network error — please try again.' };
      }
    },
    [revalidator, showToast],
  );

  const handleDeleteWishlistItem = useCallback(
    (todo: Todo) => {
      if (isTempTodoId(todo.id)) return;
      if (!isLoggedIn && !isSharedServerList) {
        handleGuestAction('delete', { id: todo.id });
        return;
      }
      if (todo.pendingDelete) {
        showToast('A delete request is already waiting for the owner.');
        return;
      }
      const needsApproval =
        isLoggedIn && !isOwner && isSharedServerList && todo.canDeleteDirectly === false;
      pendingWishlistToastRef.current = needsApproval ? null : 'Gift removed';
      void createFetcher.submit({ intent: 'delete', id: todo.id }, { method: 'post' });
    },
    [createFetcher, handleGuestAction, isLoggedIn, isOwner, isSharedServerList, showToast],
  );

  const activeListPendingDeletes = useMemo(
    () =>
      (pendingDeleteRequests as PendingDeleteRequest[]).filter((r) => r.listId === activeListId),
    [pendingDeleteRequests, activeListId],
  );
  const pendingClearCompleted = activeListPendingDeletes.some(
    (r) => r.targetType === 'clear_completed',
  );
  const pendingListDelete = activeListPendingDeletes.some((r) => r.targetType === 'list');

  const [isEditingTitle, setIsEditingTitle] = useState(false);
  const [titleInput, setTitleInput] = useState(activeListName);
  const titleEditInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (isEditingTitle && isOwner) {
      titleEditInputRef.current?.focus();
    }
  }, [isEditingTitle, isOwner]);

  // Follow the list name when it changes (switching lists, renames).
  const [syncedListName, setSyncedListName] = useState(activeListName);
  if (syncedListName !== activeListName) {
    setSyncedListName(activeListName);
    setTitleInput(activeListName);
  }

  // Sync to-do create fetcher
  const isCreating = createFetcher.state !== 'idle';
  const prevIsCreating = useRef(isCreating);
  const keepFocusAfterCreateRef = useRef(false);
  useEffect(() => {
    if (prevIsCreating.current && !isCreating) {
      if (inputRef.current) inputRef.current.value = '';
      const shouldKeepFocus = keepFocusAfterCreateRef.current;
      keepFocusAfterCreateRef.current = false;
      if (shouldKeepFocus) {
        // Only return focus to the main create input if the user hasn't moved
        // focus elsewhere (e.g., into an inline subtask composer while creating).
        const activeEl = document.activeElement;
        const shouldRefocus =
          !activeEl ||
          activeEl === document.body ||
          activeEl === inputRef.current ||
          Boolean(inputRef.current?.form?.contains(activeEl));
        if (shouldRefocus) {
          inputRef.current?.focus();
        }
      } else {
        inputRef.current?.blur();
      }
      // Reset reminder & duration states
      setReminderMode('none');
      setReminderDuration(5);
      setReminderDateTime('');
      setShowReminderPanel(false);
      setNewDurationMinutes(null);
      setShowDurationPicker(false);
    }
    prevIsCreating.current = isCreating;
  }, [isCreating]);

  // Sync new list fetcher
  const isCreatingList =
    listFetcher.state !== 'idle' && listFetcher.formData?.get('intent') === 'createList';
  const prevIsCreatingList = useRef(isCreatingList);
  useEffect(() => {
    if (prevIsCreatingList.current && !isCreatingList) {
      if (listNameInputRef.current) listNameInputRef.current.value = '';
    }
    prevIsCreatingList.current = isCreatingList;
  }, [isCreatingList]);

  const lastSmartViewTodosRef = useRef<Todo[]>(todos);
  const lastSmartViewRefreshSeqRef = useRef(-1);
  useEffect(() => {
    if (!isLoggedIn) return undefined;
    lastSmartViewTodosRef.current = todos;
    lastSmartViewRefreshSeqRef.current = smartViewRefreshSeq;
    let cancelled = false;
    callWebApi(API_ENDPOINTS.todos.listAll())
      .then(async (res) => {
        if (!res.ok) return null;
        return res.json<{ todos?: SmartViewTask[] }>();
      })
      .then((data) => {
        if (!cancelled && data && Array.isArray(data.todos)) {
          setServerSmartViewTodos(data.todos);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setSmartViewLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isLoggedIn, smartViewRefreshSeq, todos]);

  const smartViewSourceTodos: SmartViewTask[] = useMemo(() => {
    if (isLoggedIn) {
      return mergeOptimisticSmartViewTasks(
        serverSmartViewTodos,
        optimisticCreateEntries,
        lists,
        optimisticSeenOrDismissedIds,
      );
    }
    return lists.flatMap((l) =>
      (l.todos || []).map((t) => ({
        id: t.id,
        listId: l.id,
        listName: l.name,
        text: t.text,
        completed: t.completed,
        priority: t.priority,
        recurrence: t.recurrence,
        reminderAt: t.reminderAt ?? null,
        durationMinutes: t.durationMinutes ?? null,
        startedAt: t.startedAt ?? null,
        parentId: t.parentId ?? null,
        createdAt: t.createdAt,
        canEdit: true,
      })),
    );
  }, [
    isLoggedIn,
    lists,
    serverSmartViewTodos,
    optimisticCreateEntries,
    optimisticSeenOrDismissedIds,
  ]);

  const [smartViewNow, setSmartViewNow] = useState(() => Date.now());
  const smartViewTimeZone = settings?.timeZone || getLocalTimeZone();
  useEffect(() => {
    const updateNow = () => setSmartViewNow(Date.now());
    const intervalId = window.setInterval(updateNow, 60_000);
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        updateNow();
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, []);
  const smartViewCounts = useMemo(
    () => getSmartViewCounts(smartViewSourceTodos, smartViewNow, smartViewTimeZone),
    [smartViewNow, smartViewSourceTodos, smartViewTimeZone],
  );
  const smartViewGroups = useMemo(
    () => groupSmartViewTasks(smartViewSourceTodos, smartViewNow, smartViewTimeZone),
    [smartViewNow, smartViewSourceTodos, smartViewTimeZone],
  );

  const runSignedInSmartViewComplete = async (
    task: SmartViewTask,
    subtaskAction?: SubtaskCompletionAction,
  ) => {
    await completeSmartViewTask(
      task,
      {
        onSuccess: () => {
          if (!task.completed) {
            triggerSnowmanBounce();
          }
          setSmartViewRefreshSeq((s) => s + 1);
          void revalidator.revalidate();
        },
        onError: (message) => {
          showToast(message);
        },
        onForgottenTimer: (details) => {
          setForgottenTimerPrompt(details);
        },
        onOpenSubtasksError: (conflictTask, openSubtaskCount, pendingDeleteCount) => {
          setSmartViewSubtaskPrompt({
            task: conflictTask,
            openSubtaskCount,
            pendingDeleteCount,
          });
        },
      },
      subtaskAction,
    );
  };

  const handleSmartViewToggleComplete = async (task: SmartViewTask) => {
    if (task.canEdit === false) return;
    if (!isLoggedIn) {
      if (!task.completed && shouldPromptSubtaskCompletion(task, true, smartViewSourceTodos)) {
        const incompleteSubtasks = getIncompleteSubtasks(task, smartViewSourceTodos);
        const pendingDeleteCount = incompleteSubtasks.filter((s) => s.pendingDelete).length;
        setSmartViewSubtaskPrompt({
          task,
          openSubtaskCount: incompleteSubtasks.length,
          ...(pendingDeleteCount > 0 ? { pendingDeleteCount } : {}),
        });
        return;
      }
      if (!task.completed) {
        triggerSnowmanBounce();
      }
      handleGuestAction('setCompleted', {
        id: task.id,
        listId: task.listId,
        completed: !task.completed,
      });
      return;
    }
    await runSignedInSmartViewComplete(task);
  };

  const handleConfirmSmartViewSubtaskCompletion = async (
    subtaskAction: SubtaskCompletionAction,
  ) => {
    const prompt = smartViewSubtaskPrompt;
    if (!prompt) return;
    setSmartViewSubtaskPrompt(null);
    if (!isLoggedIn) {
      triggerSnowmanBounce();
      handleGuestAction('setCompleted', {
        id: prompt.task.id,
        listId: prompt.task.listId,
        completed: true,
        subtaskAction,
      });
      return;
    }
    await runSignedInSmartViewComplete(prompt.task, subtaskAction);
  };

  const handleSmartViewQuickSchedule = async (task: SmartViewTask, target: QuickScheduleTarget) => {
    if (task.canEdit === false || !canSetReminders) return;
    if (quickSchedulingIds.has(task.id)) return;
    const reminderAt = computeQuickScheduleReminderAt(target, Date.now(), smartViewTimeZone);
    const targetLabel =
      target === 'today' ? 'Today' : target === 'tomorrow' ? 'Tomorrow' : 'Next week';
    if (!isLoggedIn) {
      handleGuestAction('updateReminder', {
        id: task.id,
        listId: task.listId,
        reminderAt,
      });
      showToast(`⏰ Scheduled for ${targetLabel}`);
      return;
    }
    setQuickSchedulingIds((prev) => new Set(prev).add(task.id));
    try {
      const res = await callWebApi(API_ENDPOINTS.todos.update(task.id), {
        body: { reminderAt },
      });
      if (!res.ok) {
        showToast("Couldn't schedule task");
        return;
      }
      setServerSmartViewTodos((prev) =>
        prev.map((t) => (t.id === task.id ? { ...t, reminderAt } : t)),
      );
      setSmartViewRefreshSeq((s) => s + 1);
      void revalidator.revalidate();
      showToast(`⏰ Scheduled for ${targetLabel}`);
    } catch {
      showToast("Couldn't schedule task");
    } finally {
      setQuickSchedulingIds((prev) => {
        const next = new Set(prev);
        next.delete(task.id);
        return next;
      });
    }
  };

  const handleSmartViewToggleTimer = async (task: SmartViewTask, nowMs: number) => {
    if (task.canEdit === false) return;
    setTimerNow(nowMs);
    if (!isLoggedIn) {
      if (task.startedAt != null) {
        handleGuestAction('cancelStart', { id: task.id, listId: task.listId });
      } else {
        handleGuestAction('start', { id: task.id, listId: task.listId, startedAt: nowMs });
      }
      return;
    }
    await toggleSmartViewTimer(task, nowMs, {
      onSuccess: () => {
        setSmartViewRefreshSeq((s) => s + 1);
        void revalidator.revalidate();
      },
      onError: (message) => {
        showToast(message);
      },
    });
  };

  const handleSmartViewBatchSave = async (input: SmartViewBatchSaveInput) => {
    await saveSmartViewBatchEdit(input, {
      isLoggedIn,
      handleGuestAction,
      onSuccess: () => {
        setSmartViewRefreshSeq((s) => s + 1);
        void revalidator.revalidate();
      },
      onError: (message) => {
        showToast(message);
      },
    });
  };

  const handleRescheduleOverdue = async (
    target: OverdueRescheduleTarget,
    scopedListId?: string,
  ) => {
    if (isReschedulingOverdue) return;
    const targetLabel = target === 'today' ? 'Today' : 'Tomorrow';

    if (!isLoggedIn) {
      if (isSharedServerList) return;
      const count = rescheduleOverdue(target, scopedListId);
      showToast(
        count > 0
          ? `Rescheduled ${count} overdue task${count === 1 ? '' : 's'} to ${targetLabel}`
          : 'No overdue tasks to reschedule',
      );
      return;
    }

    setIsReschedulingOverdue(true);
    try {
      const res = await callWebApi(API_ENDPOINTS.todos.rescheduleOverdue(), {
        body: {
          target,
          timeZone: smartViewTimeZone,
          ...(scopedListId ? { listId: scopedListId } : {}),
        },
      });
      if (!res.ok) {
        const rawErr: unknown = await res.json().catch(() => null);
        const errMsg =
          typeof rawErr === 'object' &&
          rawErr !== null &&
          'error' in rawErr &&
          typeof rawErr.error === 'string'
            ? rawErr.error
            : undefined;
        showToast(errMsg || "Couldn't reschedule overdue tasks");
        return;
      }
      const rawData: unknown = await res.json().catch(() => null);
      const count =
        typeof rawData === 'object' &&
        rawData !== null &&
        'updatedCount' in rawData &&
        typeof rawData.updatedCount === 'number'
          ? rawData.updatedCount
          : 0;
      setSmartViewRefreshSeq((s) => s + 1);
      void revalidator.revalidate();
      showToast(
        count > 0
          ? `Rescheduled ${count} overdue task${count === 1 ? '' : 's'} to ${targetLabel}`
          : 'No overdue tasks to reschedule',
      );
    } catch {
      showToast("Couldn't reschedule overdue tasks");
    } finally {
      setIsReschedulingOverdue(false);
    }
  };

  // Reminders and WebMCP hooks
  useBrowserReminders({ lists, userId });
  useWebMcpTools({ activeListId, todos, createFetcher });

  const [handledTaskParam, setHandledTaskParam] = useState<string | null>(() => initialTaskParam);
  if (!taskParam && handledTaskParam !== null) {
    setHandledTaskParam(null);
  } else if (taskParam && taskParam !== handledTaskParam && todos.some((t) => t.id === taskParam)) {
    setHandledTaskParam(taskParam);
    setDetailsTodoId(taskParam);
  }

  useEffect(() => {
    if (!taskParam || handledTaskParam !== taskParam) return;
    const params = new URLSearchParams(location.search);
    params.delete('task');
    const nextSearch = params.toString();
    void navigate(`${location.pathname}${nextSearch ? `?${nextSearch}` : ''}`, {
      replace: true,
    });
  }, [handledTaskParam, location.pathname, location.search, navigate, taskParam]);

  const [handledDeepLinkKey, setHandledDeepLinkKey] = useState<string | null>(
    () => currentDeepLinkKey,
  );

  if (!currentDeepLinkKey && handledDeepLinkKey !== null) {
    setHandledDeepLinkKey(null);
  } else if (currentDeepLinkKey && currentDeepLinkKey !== handledDeepLinkKey) {
    setHandledDeepLinkKey(currentDeepLinkKey);
    if (urlDeepLinkParams.q?.trim()) {
      setSearchQuery(urlDeepLinkParams.q.trim());
    }
    if (urlDeepLinkParams.date && isValidDeepLinkDate(urlDeepLinkParams.date)) {
      setReminderMode('specific');
      setReminderDateTime(`${urlDeepLinkParams.date.trim()}T09:00`);
    }
  }

  useEffect(() => {
    if (!currentDeepLinkKey || handledDeepLinkKey !== currentDeepLinkKey) return;
    const params = new URLSearchParams(location.search);
    let changed = false;

    if (params.has('q')) {
      params.delete('q');
      changed = true;
    }
    if (params.has('date')) {
      params.delete('date');
      changed = true;
    }
    if (params.get('action') === 'newTask') {
      setTimeout(() => {
        inputRef.current?.focus();
      }, 0);
      params.delete('action');
      changed = true;
    }

    if (changed) {
      const nextSearch = params.toString();
      void navigate(`${location.pathname}${nextSearch ? `?${nextSearch}` : ''}${location.hash}`, {
        replace: true,
      });
    }
  }, [
    currentDeepLinkKey,
    handledDeepLinkKey,
    location.hash,
    location.pathname,
    location.search,
    navigate,
  ]);

  const openInAppHref = useMemo(
    () =>
      buildOpenInAppHref({
        activeListId: effectiveActiveListId,
        activeSmartView,
        activeTimeInsights,
        detailsTodoId,
      }),
    [activeSmartView, activeTimeInsights, detailsTodoId, effectiveActiveListId],
  );

  const handleAdjustForgottenDuration = useCallback(
    async (durationMinutes: number | null) => {
      if (!forgottenTimerPrompt || forgottenTimerSaving) return;
      setForgottenTimerSaving(true);
      try {
        const res = await callWebApi(
          API_ENDPOINTS.completions.updateDuration(forgottenTimerPrompt.completionId),
          { body: { durationMinutes } },
        );
        if (!res.ok) {
          showToast("Couldn't update logged duration");
          return;
        }
        setForgottenTimerPrompt(null);
        setSmartViewRefreshSeq((s) => s + 1);
        void revalidator.revalidate();
        showToast(
          durationMinutes === null
            ? 'Cleared logged duration'
            : `Updated logged duration to ${durationMinutes}m`,
        );
      } catch {
        showToast("Couldn't update logged duration");
      } finally {
        setForgottenTimerSaving(false);
      }
    },
    [forgottenTimerPrompt, forgottenTimerSaving, revalidator, showToast],
  );

  const submitCompletionAction = completionActionFetcher.submit;
  const handleTaskCompletedFeedback = useCallback(
    ({
      todo,
      rescheduled,
      completion,
    }: {
      todo: Todo;
      rescheduled: boolean;
      completion?: CompletionSummary | null;
    }) => {
      triggerSnowmanBounce();
      if (
        isLoggedIn &&
        completion &&
        completion.durationSeconds != null &&
        isForgottenTimer(completion.durationSeconds, todo.durationMinutes)
      ) {
        setForgottenTimerPrompt({
          completionId: completion.id,
          taskText: todo.text,
          elapsedSeconds: completion.durationSeconds,
          estimatedMinutes: todo.durationMinutes ?? null,
        });
      }
      const actions: WebToastAction[] = [];
      const needsQuickPick = Boolean(
        (isLoggedIn || !isSharedServerList) && completion && completion.durationSeconds === null,
      );
      if (needsQuickPick && completion) {
        for (const mins of QUICK_PICK_DURATION_MINUTES) {
          const label = mins === 60 ? '1h' : `${mins}m`;
          actions.push({
            label,
            testId: `toast-duration-${mins}`,
            variant: 'primary',
            onClick: () => {
              if (!isLoggedIn) {
                setGuestCompletionDuration(completion.id, mins);
              } else {
                void submitCompletionAction(
                  {
                    intent: 'setCompletionDuration',
                    completionId: completion.id,
                    durationMinutes: String(mins),
                  },
                  { method: 'post' },
                );
              }
              showToast(`✓ Logged ${label}`);
            },
          });
        }
        actions.push({
          label: 'Skip',
          testId: 'toast-duration-skip',
          variant: 'ghost',
          onClick: () => dismissToast(),
        });
      }
      if (rescheduled && isLoggedIn && completion) {
        actions.push({
          label: 'Undo',
          testId: 'toast-undo-repeat',
          variant: 'ghost',
          onClick: () => {
            void submitCompletionAction(
              {
                intent: 'undoRepeat',
                id: todo.id,
                completionId: completion.id,
              },
              { method: 'post' },
            );
            showToast('↩ Undid completion');
          },
        });
      }

      if (rescheduled && todo.reminderAt) {
        const baseMsg = formatRescheduledToast(todo.reminderAt);
        const message = needsQuickPick ? `${baseMsg} · How long did it take?` : baseMsg;
        showToast(message, actions.length > 0 ? { actions, durationMs: 6500 } : undefined);
      } else if (needsQuickPick) {
        showToast('How long did it take?', { actions, durationMs: 6500 });
      }
    },
    [
      isLoggedIn,
      isSharedServerList,
      setGuestCompletionDuration,
      submitCompletionAction,
      showToast,
      dismissToast,
      triggerSnowmanBounce,
    ],
  );

  const {
    optimisticTodos: listTodosWithSubtaskAction,
    promptState: subtaskPromptState,
    isSlowPending: isSubtaskCompletionSlowPending,
    maybePromptForCompletion,
    promptForOpenSubtasks,
    confirmSubtaskCompletion,
    cancelSubtaskCompletion,
  } = useSubtaskCompletionPrompt({
    todos: todosWithOptimisticCreates,
    isLoggedIn,
    handleGuestAction,
    onNotify: showToast,
    onTaskCompleted: handleTaskCompletedFeedback,
  });

  const todosWithOptimisticReorder = useMemo(() => {
    if (
      reorderFetcher.state === 'idle' ||
      reorderFetcher.formData?.get('intent') !== 'reorderTasks'
    ) {
      return listTodosWithSubtaskAction;
    }
    const rawIds = reorderFetcher.formData.get('orderedIds');
    if (typeof rawIds !== 'string') return listTodosWithSubtaskAction;
    try {
      const parsedIds = JSON.parse(rawIds) as unknown;
      if (!Array.isArray(parsedIds)) return listTodosWithSubtaskAction;
      const parentIdRaw = reorderFetcher.formData.get('parentId');
      const targetParentId =
        typeof parentIdRaw === 'string' && parentIdRaw.trim() !== '' ? parentIdRaw.trim() : null;
      return (
        applyOptimisticReorder(
          listTodosWithSubtaskAction,
          parsedIds.filter((x): x is string => typeof x === 'string'),
          targetParentId,
        ) ?? listTodosWithSubtaskAction
      );
    } catch {
      return listTodosWithSubtaskAction;
    }
  }, [listTodosWithSubtaskAction, reorderFetcher.state, reorderFetcher.formData]);

  const [pendingBulkDeleteHiddenIds, setPendingBulkDeleteHiddenIds] = useState<Set<string>>(
    () => new Set(),
  );
  const [pendingBulkDeleteController] = useState(() => createPendingBulkDeleteController());
  const pendingBulkDeleteControllerRef = useRef(pendingBulkDeleteController);
  const committedBulkDeleteIdsRef = useRef<Set<string>>(new Set());

  const todosWithoutPendingBulkDelete = useMemo(() => {
    if (pendingBulkDeleteHiddenIds.size === 0) return todosWithOptimisticReorder;
    return todosWithOptimisticReorder.filter(
      (t) =>
        !pendingBulkDeleteHiddenIds.has(t.id) &&
        (!t.parentId || !pendingBulkDeleteHiddenIds.has(t.parentId)),
    );
  }, [todosWithOptimisticReorder, pendingBulkDeleteHiddenIds]);

  // Visible todos and counts
  const {
    optimisticTodos,
    visibleParents,
    activeParents,
    completedParents,
    subtasksMap,
    totalCount,
    completedCount,
    activeCount,
    progress,
    clearCompletedNeedsApproval,
  } = useVisibleTodos({
    todos: todosWithoutPendingBulkDelete,
    filter: effectiveFilter,
    searchQuery,
    sortBy,
  });

  const completedSectionOpen = completedOpenListId === effectiveActiveListId;
  const isActiveListArchived = Boolean(isLoggedIn && activeListMeta?.archived_at);

  const visibleSmartViewTasks = useMemo(() => {
    if (!activeSmartView) return [];
    const group = smartViewGroups[activeSmartView];
    if (pendingBulkDeleteHiddenIds.size === 0) return group;
    return group.filter(
      (t) =>
        !pendingBulkDeleteHiddenIds.has(t.id) &&
        (!t.parentId || !pendingBulkDeleteHiddenIds.has(t.parentId)),
    );
  }, [activeSmartView, smartViewGroups, pendingBulkDeleteHiddenIds]);

  const subtasksByParentId = useMemo(() => {
    const filtered =
      pendingBulkDeleteHiddenIds.size === 0
        ? smartViewSourceTodos
        : smartViewSourceTodos.filter(
            (t) =>
              !pendingBulkDeleteHiddenIds.has(t.id) &&
              (!t.parentId || !pendingBulkDeleteHiddenIds.has(t.parentId)),
          );
    return groupSubtasksByParentId(filtered);
  }, [smartViewSourceTodos, pendingBulkDeleteHiddenIds]);

  const selectableVisibleIds = useMemo(() => {
    if (activeSmartView) {
      return visibleSmartViewTasks.filter((t) => t.canEdit !== false).map((t) => t.id);
    }
    if (
      activeIsWishlist ||
      activeTimeInsights ||
      effectiveViewMode !== 'list' ||
      !canEdit ||
      isActiveListArchived
    ) {
      return [];
    }
    const ids: string[] = [];
    const appendParentWithSubtasks = (parent: Todo) => {
      ids.push(parent.id);
      const children = subtasksMap[parent.id] || [];
      for (const sub of children) {
        ids.push(sub.id);
      }
    };
    for (const parent of activeParents) {
      appendParentWithSubtasks(parent);
    }
    if (completedSectionOpen) {
      for (const parent of completedParents) {
        appendParentWithSubtasks(parent);
      }
    }
    return ids;
  }, [
    activeSmartView,
    visibleSmartViewTasks,
    activeTimeInsights,
    activeIsWishlist,
    effectiveViewMode,
    canEdit,
    isActiveListArchived,
    activeParents,
    completedParents,
    completedSectionOpen,
    subtasksMap,
  ]);

  const {
    isSelectionMode,
    selectedIds,
    selectedIdList,
    selectedCount,
    isAllSelected,
    enterSelectionMode,
    exitSelectionMode,
    toggleSelect,
    selectAll,
    deselectAll,
  } = useTaskSelection(selectableVisibleIds);

  useKeyboardShortcuts({
    isCheatSheetOpen: showKeyboardShortcuts,
    isGlobalSearchOpen: showGlobalSearch,
    isSelectionMode,
    onFocusSearch: () => {
      if (!searchInputRef.current) return false;
      searchInputRef.current.focus();
      return true;
    },
    onFocusQuickAdd: () => {
      if (!inputRef.current) return false;
      inputRef.current.focus();
      return true;
    },
    onNavigateTask: (direction) => {
      if (typeof document === 'undefined') return;
      const items = Array.from(
        document.querySelectorAll<HTMLElement>('[data-task-nav-item="true"]'),
      );
      if (items.length === 0) return;
      const activeEl =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
      const currentIndex = activeEl
        ? items.findIndex((el) => el === activeEl || el.contains(activeEl))
        : -1;
      const nextIndex =
        direction === 'next'
          ? currentIndex < 0 || currentIndex >= items.length - 1
            ? 0
            : currentIndex + 1
          : currentIndex <= 0
            ? items.length - 1
            : currentIndex - 1;
      const target = items[nextIndex];
      target?.focus();
      target?.scrollIntoView?.({ block: 'nearest' });
    },
    onToggleCheatSheet: () => {
      setShowKeyboardShortcuts((prev) => !prev);
    },
    onCloseCheatSheet: () => {
      setShowKeyboardShortcuts(false);
    },
    onToggleGlobalSearch: () => {
      setShowGlobalSearch((prev) => !prev);
    },
    onExitSelectionMode: exitSelectionMode,
  });

  const detailsTodo = detailsTodoId
    ? (optimisticTodos.find((t) => t.id === detailsTodoId) ?? null)
    : null;
  const detailsSubtasks = detailsTodo
    ? detailsTodo.parentId
      ? []
      : subtasksMap[detailsTodo.id] || optimisticTodos.filter((t) => t.parentId === detailsTodo.id)
    : [];

  const [timerNow, setTimerNow] = useState(0);
  const activeOverdueCount =
    canEdit && canSetReminders && !isActiveListArchived
      ? getEditableOverdueTasks(optimisticTodos, smartViewNow, smartViewTimeZone).length
      : 0;
  const runningTimers = useMemo(() => {
    const byId = new Map<string, SmartViewTask & { startedAt: number }>();
    const listNameById = new Map(lists.map((l) => [l.id, l.name]));
    for (const t of optimisticTodos) {
      if (t.startedAt != null && !t.completed) {
        byId.set(t.id, {
          ...t,
          startedAt: t.startedAt,
          listName: listNameById.get(t.listId) ?? '',
        });
      }
    }
    for (const t of smartViewSourceTodos) {
      if (t.listId === effectiveActiveListId) continue;
      if (t.startedAt != null && !t.completed && !byId.has(t.id)) {
        byId.set(t.id, {
          ...t,
          startedAt: t.startedAt,
        });
      }
    }
    return Array.from(byId.values()).sort((a, b) => b.startedAt - a.startedAt);
  }, [effectiveActiveListId, lists, optimisticTodos, smartViewSourceTodos]);
  const hasRunningTimer = runningTimers.length > 0;
  useEffect(() => {
    if (!hasRunningTimer) return undefined;
    let timerId: number;
    const tick = () => {
      const now = Date.now();
      setTimerNow(now);
      const delay = 1_000 - (now % 1_000) + 50;
      timerId = window.setTimeout(tick, delay);
    };
    timerId = window.setTimeout(tick, 0);
    return () => {
      window.clearTimeout(timerId);
    };
  }, [hasRunningTimer, setTimerNow]);

  const lastTodayStatsSeqRef = useRef(-1);
  useEffect(() => {
    if (!isLoggedIn || activeSmartView !== 'today') return undefined;
    lastTodayStatsSeqRef.current = smartViewRefreshSeq;
    const controller = new AbortController();
    let cancelled = false;
    const tz = getLocalTimeZone();
    const params = new URLSearchParams({ range: '7d' });
    if (tz) params.set('tz', tz);
    callWebApi(API_ENDPOINTS.stats.time(params), { signal: controller.signal })
      .then(async (res) => (res.ok ? res.json<TimeStatsResponse>() : null))
      .then((data) => {
        if (cancelled || !data?.dailySeries?.length) return;
        const last = data.dailySeries[data.dailySeries.length - 1];
        setLoggedTodaySeconds(last?.totalSeconds ?? 0);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [isLoggedIn, activeSmartView, smartViewRefreshSeq]);

  // Surface server-side rejections (too long, list full, rate limited) and pending-approval notices.
  useFetcherToast(createFetcher, showToast, { surfacePendingApproval: true });
  useFetcherToast(clearFetcher, showToast, { surfacePendingApproval: true });
  useFetcherToast(listFetcher, showToast, { surfacePendingApproval: true });
  useFetcherToast(completionActionFetcher, showToast);
  useFetcherToast(reorderFetcher, showToast);
  useEditTaskFetcherToasts(showToast, dismissOptimisticCreateById);

  const handleDismissInlineDraft = useCallback((todoId: string) => {
    setReopenInlineDraft((prev) => (prev && prev.todoId === todoId ? null : prev));
  }, []);

  const {
    pendingSubmissions,
    handleSubmissionSettled,
    recoveredDraft,
    recoveredDrafts,
    draftCountsByList,
    submitBatchSave,
    upsertActiveDraft,
    clearRecoveredDraft,
    notifyReopenedEditorClosed,
    reportInlineRenameFailure,
  } = useEditTaskBatchSave({
    activeListId: effectiveActiveListId,
    userId,
    isLoggedIn,
    isSharedServerList,
    hydrated,
    todos: optimisticTodos,
    showToast,
    dismissToast,
    onReopenModal: (todoId) => setDetailsTodoId(todoId),
    onReopenInline: (todoId, text) =>
      setReopenInlineDraft((prev) => ({
        todoId,
        text,
        seq: (prev?.seq ?? 0) + 1,
      })),
    onDismissDraft: handleDismissInlineDraft,
    onGuestAction: handleGuestAction,
  });

  const handleExternalSyncReason = useGoogleTasksWebIntegration({
    hydrated,
    isIndexRedirecting,
    isLoggedIn,
    userId,
    search: location.search,
    activeListId: effectiveActiveListId,
    setIsProfileOpen,
    setInitialSettingsCategory,
    showToastRef,
  });

  const { syncStatusText } = useRealtimeSync({
    enabled: hydrated && !isIndexRedirecting,
    isLoggedIn,
    userId,
    activeListId: effectiveActiveListId,
    activeListRevision: activeListMeta?.revision,
    isSharedServerList,
    hasQueuedSaves: pendingSubmissions.length > 0 || Object.keys(recoveredDrafts).length > 0,
    onExternalSyncReason: handleExternalSyncReason,
  });

  const handleInlineRenameSettledOrCanceled = useCallback(
    (todoId: string) => {
      clearRecoveredDraft(todoId);
      notifyReopenedEditorClosed(todoId);
      setReopenInlineDraft((prev) => (prev && prev.todoId === todoId ? null : prev));
    },
    [clearRecoveredDraft, notifyReopenedEditorClosed],
  );

  const handleInlineRenameFailure = useCallback(
    (payload: Parameters<typeof reportInlineRenameFailure>[0]) => {
      setReopenInlineDraft((prev) => (prev && prev.todoId === payload.todo.id ? null : prev));
      reportInlineRenameFailure(payload);
    },
    [reportInlineRenameFailure],
  );

  const handleReorderTasks = useCallback(
    (orderedIds: string[], parentId?: string | null) => {
      if (!canEdit || orderedIds.length === 0 || orderedIds.some(isTempTodoId)) return;
      if (!isLoggedIn && !isSharedServerList) {
        handleGuestAction('reorderTasks', { orderedIds, parentId: parentId ?? null });
        return;
      }
      const submitData: Record<string, string> = {
        intent: 'reorderTasks',
        orderedIds: JSON.stringify(orderedIds),
      };
      if (parentId) {
        submitData.parentId = parentId;
      }
      void reorderFetcher.submit(submitData, { method: 'post' });
    },
    [canEdit, isLoggedIn, isSharedServerList, handleGuestAction, reorderFetcher],
  );

  const handleExportData = () => {
    const dataStr =
      'data:text/json;charset=utf-8,' + encodeURIComponent(JSON.stringify(lists, null, 2));
    const downloadAnchor = document.createElement('a');
    downloadAnchor.setAttribute('href', dataStr);
    downloadAnchor.setAttribute('download', `synx_backup_${userId}.json`);
    document.body.appendChild(downloadAnchor);
    downloadAnchor.click();
    downloadAnchor.remove();
    showToast('✓ Exported all list data!');
  };

  const handleExportCompletionsCsv = async () => {
    try {
      const response = await callWebApi(API_ENDPOINTS.completions.export());
      if (!response.ok) {
        showToast("Couldn't export completions");
        return;
      }
      const csvText = await response.text();
      const blob = new Blob([csvText], { type: 'text/csv;charset=utf-8' });
      const blobUrl = URL.createObjectURL(blob);
      const downloadAnchor = document.createElement('a');
      downloadAnchor.setAttribute('href', blobUrl);
      downloadAnchor.setAttribute('download', `synx_completions_${userId}.csv`);
      document.body.appendChild(downloadAnchor);
      downloadAnchor.click();
      downloadAnchor.remove();
      URL.revokeObjectURL(blobUrl);
      showToast('✓ Exported completion log (CSV)!');
    } catch (err) {
      console.error('Failed to export completion CSV:', err);
      showToast("Couldn't export completions");
    }
  };

  const handleTitleSubmit = () => {
    if (titleInput.trim() && titleInput.trim() !== activeListName) {
      if (!isLoggedIn && !isSharedServerList) {
        // Guest lists live in localStorage, same as the sidebar rename.
        handleGuestAction('renameList', {
          listId: effectiveActiveListId,
          newName: titleInput.trim(),
        });
        setIsEditingTitle(false);
        return;
      }
      void listFetcher.submit(
        { intent: 'renameList', listId: activeListId || '', newName: titleInput.trim() },
        { method: 'post' },
      );
    }
    setIsEditingTitle(false);
  };

  // Confetti trigger
  const [showConfetti, setShowConfetti] = useState(false);
  const prevCompletedCount = useRef(completedCount);
  const prevTotalTodos = useRef(totalCount);
  const prevActiveListId = useRef(effectiveActiveListId);

  useEffect(() => {
    if (prevActiveListId.current !== effectiveActiveListId) {
      prevActiveListId.current = effectiveActiveListId;
      prevCompletedCount.current = completedCount;
      prevTotalTodos.current = totalCount;
      setIsEditingTitle(false);
      setShowSharePopover(false);
      return undefined;
    }

    if (
      totalCount > 0 &&
      completedCount === totalCount &&
      (prevCompletedCount.current < prevTotalTodos.current ||
        prevCompletedCount.current !== completedCount)
    ) {
      setShowConfetti(true);
      const timer = setTimeout(() => setShowConfetti(false), 3000);
      return () => clearTimeout(timer);
    }
    prevCompletedCount.current = completedCount;
    prevTotalTodos.current = totalCount;
    return undefined;
  }, [completedCount, totalCount, effectiveActiveListId]);

  const canArchive = canArchiveList({
    isLoggedIn,
    isOwner,
    hasSharedAccess: isLoggedIn && isSharedServerList,
  });
  const [savedDismissedArchivePrompts, setSavedDismissedArchivePrompts] = useStoredValue(
    ARCHIVE_PROMPT_DISMISSED_STORAGE_KEY,
  );
  const dismissedArchivePrompts = useMemo(
    () => parseDismissedArchivePrompts(savedDismissedArchivePrompts),
    [savedDismissedArchivePrompts],
  );
  const isListNowCompleted = useMemo(() => isListCompleted(optimisticTodos), [optimisticTodos]);
  const archiveStateSettled = Boolean(hydrated && !isIndexRedirecting && effectiveActiveListId);
  const [archivePromptListId, setArchivePromptListId] = useState<string | null>(null);
  const [prevArchiveCheck, setPrevArchiveCheck] = useState<{
    listId: string | undefined;
    completed: boolean;
    settled: boolean;
  }>({
    listId: effectiveActiveListId,
    completed: isListNowCompleted,
    settled: archiveStateSettled,
  });

  if (
    prevArchiveCheck.listId !== effectiveActiveListId ||
    prevArchiveCheck.completed !== isListNowCompleted ||
    prevArchiveCheck.settled !== archiveStateSettled
  ) {
    const wasSettledSameList =
      archiveStateSettled &&
      prevArchiveCheck.settled &&
      prevArchiveCheck.listId === effectiveActiveListId;
    const wasCompleted = prevArchiveCheck.completed;

    setPrevArchiveCheck({
      listId: effectiveActiveListId,
      completed: isListNowCompleted,
      settled: archiveStateSettled,
    });

    if (!wasSettledSameList || !isListNowCompleted || !effectiveActiveListId) {
      if (archivePromptListId !== null) {
        setArchivePromptListId(null);
      }
    } else if (
      shouldSuggestArchivingList({
        wasCompleted,
        isNowCompleted: isListNowCompleted,
        isArchived: isActiveListArchived,
        canArchive,
        suggestionsEnabled: archiveSuggestionsEnabled,
        dismissedForCycle: dismissedArchivePrompts.has(effectiveActiveListId),
      })
    ) {
      setArchivePromptListId(effectiveActiveListId);
    }
  }

  useEffect(() => {
    if (!archiveStateSettled || !effectiveActiveListId || isListNowCompleted) return;
    if (dismissedArchivePrompts.has(effectiveActiveListId)) {
      setSavedDismissedArchivePrompts(
        serializeDismissedArchivePrompts(
          clearArchivePromptDismissed(dismissedArchivePrompts, effectiveActiveListId),
        ),
      );
    }
  }, [
    archiveStateSettled,
    effectiveActiveListId,
    isListNowCompleted,
    dismissedArchivePrompts,
    setSavedDismissedArchivePrompts,
  ]);

  const handleDismissArchivePrompt = () => {
    if (!effectiveActiveListId) return;
    setArchivePromptListId(null);
    setSavedDismissedArchivePrompts(
      serializeDismissedArchivePrompts(
        markArchivePromptDismissed(dismissedArchivePrompts, effectiveActiveListId),
      ),
    );
  };

  const handleArchiveList = (targetListId: string) => {
    if (!isLoggedIn || !targetListId) return;
    if (targetListId === effectiveActiveListId) {
      setArchivePromptListId(null);
    }
    if (dismissedArchivePrompts.has(targetListId)) {
      setSavedDismissedArchivePrompts(
        serializeDismissedArchivePrompts(
          clearArchivePromptDismissed(dismissedArchivePrompts, targetListId),
        ),
      );
    }
    void listFetcher.submit({ intent: 'archiveList', listId: targetListId }, { method: 'post' });
    showToast('✓ List archived');
  };

  const handleUnarchiveList = (targetListId: string) => {
    if (!isLoggedIn || !targetListId) return;
    void listFetcher.submit({ intent: 'unarchiveList', listId: targetListId }, { method: 'post' });
    showToast('✓ List unarchived');
  };

  const showArchivePrompt =
    archivePromptListId === effectiveActiveListId &&
    isListNowCompleted &&
    !isActiveListArchived &&
    canArchive &&
    archiveSuggestionsEnabled &&
    !dismissedArchivePrompts.has(effectiveActiveListId);

  const editableLists = lists
    .filter(
      (l) =>
        !l.archived_at && (!isLoggedIn || l.owner_id === userId || l.share_mode === 'public_edit'),
    )
    .map((l) => ({ id: l.id, name: l.name }));

  const bulkMoveDestinations = useMemo(() => {
    if (!isSelectionMode || selectedIdList.length === 0) return editableLists;
    if (!activeSmartView) {
      return editableLists.filter((l) => l.id !== effectiveActiveListId);
    }
    const selectedListIds = new Set<string>();
    for (const task of visibleSmartViewTasks) {
      if (selectedIds.has(task.id)) {
        selectedListIds.add(task.listId);
      }
    }
    if (selectedListIds.size === 1) {
      const onlyListId = Array.from(selectedListIds)[0];
      return editableLists.filter((l) => l.id !== onlyListId);
    }
    return editableLists;
  }, [
    isSelectionMode,
    selectedIdList.length,
    editableLists,
    activeSmartView,
    effectiveActiveListId,
    visibleSmartViewTasks,
    selectedIds,
  ]);

  const [isBulkSubmitting, setIsBulkSubmitting] = useState(false);
  const [bulkDeleteConfirmState, setBulkDeleteConfirmState] = useState<{
    ids: string[];
    summary: BulkDeleteSummary;
  } | null>(null);
  const [pendingBulkSubtaskConflicts, setPendingBulkSubtaskConflicts] = useState<{
    conflicts: BatchOpenSubtasksConflict[];
    partialResult: AggregatedBatchResult;
  } | null>(null);

  const prevSelectionContextRef = useRef<string>(
    `${effectiveActiveListId ?? ''}|${activeSmartView ?? ''}|${activeTimeInsights}|${viewMode}`,
  );
  useEffect(() => {
    const nextKey = `${effectiveActiveListId ?? ''}|${activeSmartView ?? ''}|${activeTimeInsights}|${viewMode}`;
    if (prevSelectionContextRef.current !== nextKey) {
      prevSelectionContextRef.current = nextKey;
      exitSelectionMode();
      if (pendingBulkDeleteControllerRef.current?.hasPending()) {
        void pendingBulkDeleteControllerRef.current.flush({ keepalive: false });
      }
    }
  }, [effectiveActiveListId, activeSmartView, activeTimeInsights, viewMode, exitSelectionMode]);

  useEffect(() => {
    const flushPendingBulkDelete = () => {
      if (pendingBulkDeleteControllerRef.current?.hasPending()) {
        void pendingBulkDeleteControllerRef.current.flush({ keepalive: true });
      }
    };
    if (typeof window === 'undefined') {
      return flushPendingBulkDelete;
    }
    window.addEventListener('beforeunload', flushPendingBulkDelete);
    window.addEventListener('pagehide', flushPendingBulkDelete);
    return () => {
      window.removeEventListener('beforeunload', flushPendingBulkDelete);
      window.removeEventListener('pagehide', flushPendingBulkDelete);
      flushPendingBulkDelete();
    };
  }, []);

  const executeBatchMutation = useCallback(
    async (
      payload: BatchActionPayload,
      options?: { keepalive?: boolean },
    ): Promise<AggregatedBatchResult> => {
      if (!isLoggedIn && !isSharedServerList) {
        return batchAction(payload);
      }
      return executeBatchTodoAction(payload, { keepalive: options?.keepalive });
    },
    [isLoggedIn, isSharedServerList, batchAction],
  );

  const refreshAfterBatch = useCallback(() => {
    if (isLoggedIn || isSharedServerList) {
      void revalidator.revalidate();
    }
    setSmartViewRefreshSeq((s) => s + 1);
  }, [isLoggedIn, isSharedServerList, revalidator]);

  const handleBulkComplete = useCallback(async () => {
    if (selectedIdList.length === 0 || isBulkSubmitting) return;
    setIsBulkSubmitting(true);
    try {
      const result = await executeBatchMutation({
        action: 'complete',
        ids: selectedIdList,
        completed: true,
        source: 'web',
      });

      if (result.openSubtasksConflicts.length > 0 && !result.failedError) {
        setPendingBulkSubtaskConflicts({
          conflicts: result.openSubtasksConflicts,
          partialResult: result,
        });
        if (result.completedIds.length > 0 || result.rescheduledIds.length > 0) {
          refreshAfterBatch();
        }
        return;
      }

      refreshAfterBatch();
      showToast(formatBatchResultToast(result));
      if (!result.failedError) {
        exitSelectionMode();
      }
    } finally {
      setIsBulkSubmitting(false);
    }
  }, [
    selectedIdList,
    isBulkSubmitting,
    executeBatchMutation,
    refreshAfterBatch,
    showToast,
    exitSelectionMode,
  ]);

  const handleBulkSubtaskConflictConfirm = useCallback(
    async (subtaskAction: SubtaskCompletionAction) => {
      const pending = pendingBulkSubtaskConflicts;
      if (!pending) return;
      setPendingBulkSubtaskConflicts(null);
      setIsBulkSubmitting(true);
      try {
        const conflictIds = pending.conflicts.map((c) => c.id);
        const followUp = await executeBatchMutation({
          action: 'complete',
          ids: conflictIds,
          completed: true,
          subtaskAction,
          source: 'web',
        });

        const merged: AggregatedBatchResult = {
          ...pending.partialResult,
          completedIds: [...pending.partialResult.completedIds, ...followUp.completedIds],
          rescheduledIds: [...pending.partialResult.rescheduledIds, ...followUp.rescheduledIds],
          alreadyCompletedIds: [
            ...pending.partialResult.alreadyCompletedIds,
            ...followUp.alreadyCompletedIds,
          ],
          skipped: [...pending.partialResult.skipped, ...followUp.skipped],
          openSubtasksConflicts: followUp.openSubtasksConflicts,
          failedError: followUp.failedError,
          remainingCount: followUp.failedError ? followUp.remainingCount : 0,
        };
        refreshAfterBatch();
        showToast(formatBatchResultToast(merged));
        exitSelectionMode();
      } finally {
        setIsBulkSubmitting(false);
      }
    },
    [
      pendingBulkSubtaskConflicts,
      executeBatchMutation,
      refreshAfterBatch,
      showToast,
      exitSelectionMode,
    ],
  );

  const handleBulkSubtaskConflictCancel = useCallback(() => {
    const pending = pendingBulkSubtaskConflicts;
    setPendingBulkSubtaskConflicts(null);
    if (!pending) return;
    const { partialResult } = pending;
    if (partialResult.completedIds.length > 0 || partialResult.rescheduledIds.length > 0) {
      showToast(formatBatchResultToast(partialResult));
      exitSelectionMode();
    }
  }, [pendingBulkSubtaskConflicts, showToast, exitSelectionMode]);

  const handleBulkReschedule = useCallback(
    async (reminderAt: number | null) => {
      if (selectedIdList.length === 0 || isBulkSubmitting) return;
      setIsBulkSubmitting(true);
      try {
        const result = await executeBatchMutation({
          action: 'reschedule',
          ids: selectedIdList,
          reminderAt,
          updateRecurrenceAnchor: false,
        });
        refreshAfterBatch();
        showToast(formatBatchResultToast(result));
        if (!result.failedError) {
          exitSelectionMode();
        }
      } finally {
        setIsBulkSubmitting(false);
      }
    },
    [
      selectedIdList,
      isBulkSubmitting,
      executeBatchMutation,
      refreshAfterBatch,
      showToast,
      exitSelectionMode,
    ],
  );

  const handleBulkMoveToList = useCallback(
    async (targetListId: string) => {
      if (selectedIdList.length === 0 || isBulkSubmitting) return;
      setIsBulkSubmitting(true);
      try {
        const result = await executeBatchMutation({
          action: 'move',
          ids: selectedIdList,
          targetListId,
        });
        refreshAfterBatch();
        showToast(formatBatchResultToast(result));
        if (!result.failedError) {
          exitSelectionMode();
        }
      } finally {
        setIsBulkSubmitting(false);
      }
    },
    [
      selectedIdList,
      isBulkSubmitting,
      executeBatchMutation,
      refreshAfterBatch,
      showToast,
      exitSelectionMode,
    ],
  );

  const handleRequestBulkDelete = useCallback(() => {
    if (selectedIdList.length === 0) return;
    let directDeleteCount = 0;
    let requestDeleteCount = 0;
    let parentWithSubtasksCount = 0;

    if (activeSmartView) {
      const taskById = new Map(visibleSmartViewTasks.map((t) => [t.id, t]));
      for (const id of selectedIdList) {
        const task = taskById.get(id);
        const canDirect = !isLoggedIn || Boolean(task?.canDeleteDirectly ?? task?.isOwner);
        if (canDirect) {
          directDeleteCount += 1;
        } else {
          requestDeleteCount += 1;
        }
        if (
          task &&
          !task.parentId &&
          smartViewSourceTodos.some((other) => other.parentId === task.id)
        ) {
          parentWithSubtasksCount += 1;
        }
      }
    } else {
      const todoById = new Map(optimisticTodos.map((t) => [t.id, t]));
      for (const id of selectedIdList) {
        const todo = todoById.get(id);
        const canDirect =
          !isLoggedIn || !isSharedServerList || isOwner || Boolean(todo?.canDeleteDirectly);
        if (canDirect) {
          directDeleteCount += 1;
        } else {
          requestDeleteCount += 1;
        }
        if (todo && !todo.parentId && optimisticTodos.some((other) => other.parentId === todo.id)) {
          parentWithSubtasksCount += 1;
        }
      }
    }

    setBulkDeleteConfirmState({
      ids: [...selectedIdList],
      summary: {
        totalCount: selectedIdList.length,
        directDeleteCount,
        requestDeleteCount,
        parentWithSubtasksCount,
      },
    });
  }, [
    selectedIdList,
    activeSmartView,
    visibleSmartViewTasks,
    smartViewSourceTodos,
    isLoggedIn,
    optimisticTodos,
    isSharedServerList,
    isOwner,
  ]);

  const handleConfirmBulkDelete = useCallback(() => {
    const confirmState = bulkDeleteConfirmState;
    if (!confirmState) return;
    setBulkDeleteConfirmState(null);

    const idsToDelete = confirmState.ids;
    const idSet = new Set(idsToDelete);

    const idsToPrune: string[] = [];
    const committed = committedBulkDeleteIdsRef.current;
    if (committed.size > 0) {
      const presentIds = new Set<string>();
      for (const t of todosWithOptimisticReorder) {
        presentIds.add(t.id);
      }
      for (const group of Object.values(smartViewGroups)) {
        for (const t of group) {
          presentIds.add(t.id);
        }
      }
      for (const id of committed) {
        if (!presentIds.has(id)) {
          committed.delete(id);
          idsToPrune.push(id);
        }
      }
    }

    setPendingBulkDeleteHiddenIds((prev) => {
      const next = new Set(prev);
      for (const id of idsToPrune) next.delete(id);
      for (const id of idsToDelete) next.add(id);
      return next;
    });
    exitSelectionMode();

    const restoreHidden = () => {
      setPendingBulkDeleteHiddenIds((prev) => {
        const next = new Set(prev);
        for (const id of idSet) next.delete(id);
        return next;
      });
    };

    pendingBulkDeleteControllerRef.current?.schedule({
      ids: idsToDelete,
      durationMs: 5000,
      onRestore: restoreHidden,
      onCommit: async (commitIds, { keepalive }) => {
        const result = await executeBatchMutation(
          { action: 'delete', ids: commitIds },
          { keepalive },
        );
        if (keepalive) return;

        if (result.failedError) {
          restoreHidden();
          if (!pendingBulkDeleteControllerRef.current?.hasPending()) {
            showToast(formatBatchResultToast(result));
          }
          return;
        }

        const deletedIdSet = new Set(result.deletedIds);
        if (result.deletedIds.length > 0) {
          for (const id of result.deletedIds) {
            dismissOptimisticCreateById(id);
            committedBulkDeleteIdsRef.current.add(id);
          }
        }
        const nonDeletedIds = commitIds.filter((id) => !deletedIdSet.has(id));
        if (nonDeletedIds.length > 0) {
          setPendingBulkDeleteHiddenIds((prev) => {
            const next = new Set(prev);
            for (const id of nonDeletedIds) next.delete(id);
            return next;
          });
        }
        refreshAfterBatch();
        if (
          !pendingBulkDeleteControllerRef.current?.hasPending() &&
          (result.requestedIds.length > 0 ||
            result.alreadyRequestedIds.length > 0 ||
            result.skipped.length > 0)
        ) {
          showToast(formatBatchResultToast(result));
        }
      },
    });

    const { directDeleteCount, requestDeleteCount } = confirmState.summary;
    const undoToastMessage =
      directDeleteCount > 0 && requestDeleteCount > 0
        ? `Deleting ${directDeleteCount} ${directDeleteCount === 1 ? 'task' : 'tasks'} and sending ${requestDeleteCount} delete ${requestDeleteCount === 1 ? 'request' : 'requests'}`
        : requestDeleteCount > 0
          ? `Sending ${requestDeleteCount} delete ${requestDeleteCount === 1 ? 'request' : 'requests'}`
          : `Deleted ${directDeleteCount} ${directDeleteCount === 1 ? 'task' : 'tasks'}`;

    showToast(undoToastMessage, {
      durationMs: 5000,
      actions: [
        {
          label: 'Undo',
          testId: 'toast-undo-bulk-delete',
          onClick: () => {
            pendingBulkDeleteControllerRef.current?.undo();
            dismissToast();
            showToast('↩ Restored tasks');
          },
        },
      ],
    });
  }, [
    bulkDeleteConfirmState,
    todosWithOptimisticReorder,
    smartViewGroups,
    exitSelectionMode,
    executeBatchMutation,
    refreshAfterBatch,
    showToast,
    dismissToast,
    dismissOptimisticCreateById,
  ]);

  return (
    <GuestContext.Provider value={guestContextValue}>
      <div className="min-h-screen docked:h-screen bg-themeBg text-slate-100 flex flex-col docked:grid docked:grid-cols-[minmax(0,240px)_minmax(0,1fr)] docked-lg:grid-cols-[minmax(0,280px)_minmax(0,1fr)] relative overflow-x-hidden overflow-y-auto docked:overflow-hidden font-sans w-full max-w-[100vw]">
        {/* Confetti Celebration */}
        {showConfetti && <Confetti />}

        {/* Winter Night Falling Snow */}
        <ChristmasSnowOverlay active={festiveAnimationsActive} paused={isDocumentHidden} />

        {/* ── Ambient Gradient Blobs ─────────────────────────── */}
        <div className="pointer-events-none absolute inset-0 overflow-hidden">
          <div className="absolute -top-32 -left-32 w-96 h-96 bg-themeAccentFrom/10 rounded-full blur-[120px]" />
          <div className="absolute top-1/3 -right-24 w-80 h-80 bg-themeAccentTo/10 rounded-full blur-[100px]" />
        </div>

        {/* ── Mobile Header Bar ─────────────────────────────── */}
        <header
          data-testid="mobile-topbar"
          className={`docked:hidden shrink-0 flex items-center justify-between px-4 py-2 full:py-3 bg-themeSidebar border-b border-themeBorder relative z-20 ${
            isChristmasTheme
              ? 'backdrop-blur-md border-sky-200/20 shadow-[inset_0_1px_0_rgba(186,230,253,0.18)]'
              : ''
          }`}
        >
          {isChristmasTheme && (
            <FrostSnowdriftTrim className="absolute top-0 left-0 right-0 z-20" />
          )}
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-lg bg-gradient-to-tr from-themeAccentFrom to-themeAccentTo flex items-center justify-center shadow-lg">
              <svg
                className="w-4 h-4 text-white"
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
                strokeWidth="2.5"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-6 9l2 2 4-4"
                />
              </svg>
            </div>
            <span className="font-extrabold text-lg text-slate-200 tracking-tight font-display">
              sYnX
            </span>
          </div>
          <div className="flex items-center gap-2">
            <a
              href={openInAppHref}
              className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-themeAccentFrom/20 border border-themeAccentFrom/40 text-themeAccentText hover:bg-themeAccentFrom/30 text-xs font-semibold transition-all shadow-sm"
            >
              <svg
                className="w-3.5 h-3.5"
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
                strokeWidth="2.5"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M12 18h.01M8 21h8a2 2 0 002-2V5a2 2 0 00-2-2H8a2 2 0 00-2 2v14a2 2 0 002 2z"
                />
              </svg>
              Open in App
            </a>
            <button
              type="button"
              onClick={() => setIsSidebarOpen((o) => !o)}
              aria-label={isSidebarOpen ? 'Close sidebar' : 'Open sidebar'}
              aria-expanded={isSidebarOpen}
              className="text-slate-300 p-1.5 rounded-lg bg-white/[0.04] border border-white/[0.08]"
            >
              <svg
                className="w-5 h-5"
                fill="none"
                viewBox="0 0 24 24"
                stroke="currentColor"
                strokeWidth="2"
              >
                {isSidebarOpen ? (
                  <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                ) : (
                  <path strokeLinecap="round" strokeLinejoin="round" d="M4 6h16M4 12h16M4 18h16" />
                )}
              </svg>
            </button>
          </div>
        </header>

        {/* ── Sidebar Component (Desktop and Mobile drawer) ──── */}
        <Sidebar
          isSidebarOpen={isSidebarOpen}
          setIsSidebarOpen={setIsSidebarOpen}
          isCreatingList={isCreatingList}
          lists={lists}
          activeListId={activeListId}
          userId={userId}
          pendingDeleteRequests={pendingDeleteRequests}
          ownedPendingDeleteRequests={ownedPendingDeleteRequests}
          providerProfile={providerProfile}
          setListToDelete={setListToDelete}
          setListToRename={setListToRename}
          setRenameInput={setRenameInput}
          settingsFetcher={settingsFetcher}
          setIsCreateListOpen={setIsCreateListOpen}
          isLoggedIn={isLoggedIn}
          settings={settings}
          profileLabel={profileLabel}
          setIsProfileOpen={setIsProfileOpen}
          archiveSuggestionsEnabled={archiveSuggestionsEnabled}
          onArchiveList={handleArchiveList}
          onUnarchiveList={handleUnarchiveList}
          draftCountsByList={draftCountsByList}
          onOpenGlobalSearch={() => setShowGlobalSearch(true)}
          activeSmartView={activeSmartView}
          onSelectSmartView={(kind) => {
            if (kind && isLoggedIn && serverSmartViewTodos.length === 0) {
              setSmartViewLoading(true);
            }
            setUrlView(kind);
          }}
          smartViewCounts={smartViewCounts}
          activeTimeInsights={activeTimeInsights}
          onSelectTimeInsights={(active) => {
            setUrlView(active ? 'insights' : null);
          }}
          isChristmasTheme={isChristmasTheme}
          festiveAnimationsActive={festiveAnimationsActive}
          isDocumentHidden={isDocumentHidden}
          snowmanBounceSeq={snowmanBounceSeq}
        />

        {/* ── Main Area ─────────────────────────────────────── */}
        <main className="relative z-10 flex flex-col py-3 px-4 full:py-6 full:px-5 docked:px-6 docked-lg:px-8 max-w-2xl compact:max-w-none mx-auto w-full min-w-0 docked:max-w-none docked:h-screen docked:overflow-x-hidden docked:overflow-y-auto">
          {isLoggedIn && (
            <Suspense fallback={null}>
              <Await resolve={ownedPendingDeleteRequests}>
                {(resolvedOwnedRequests: PendingDeleteRequest[] | undefined) => {
                  const requests = resolvedOwnedRequests || [];
                  if (requests.length === 0) return null;
                  return (
                    <section
                      className="mb-5 rounded-2xl border border-amber-400/25 bg-amber-500/10 px-4 py-3"
                      aria-label="Pending delete requests"
                    >
                      <div className="flex items-center justify-between gap-2 mb-2">
                        <h2 className="text-xs font-bold uppercase tracking-wider text-amber-200">
                          Delete requests
                        </h2>
                        <span className="text-[10px] font-semibold text-amber-300/80">
                          {requests.length} pending
                        </span>
                      </div>
                      <ul className="space-y-2">
                        {requests.map((req) => {
                          const summary = describeDeleteTarget(req.targetType, req.targetLabel);
                          const onThisList = req.listId === activeListId;
                          return (
                            <li
                              key={req.id}
                              className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 rounded-xl bg-black/20 border border-white/[0.04] px-3 py-2"
                            >
                              <div className="min-w-0 text-xs text-slate-200">
                                <span className="font-semibold">Delete {summary}</span>
                                {!onThisList && (
                                  <span className="text-slate-400">
                                    {' '}
                                    on &ldquo;{req.listName}&rdquo;
                                  </span>
                                )}
                              </div>
                              <div className="flex items-center gap-2 shrink-0">
                                <button
                                  type="button"
                                  disabled={deleteRequestFetcher.state !== 'idle'}
                                  onClick={() =>
                                    deleteRequestFetcher.submit(
                                      { intent: 'approveDeleteRequest', requestId: req.id },
                                      { method: 'post' },
                                    )
                                  }
                                  className="text-[11px] font-semibold px-2.5 py-1 rounded-lg bg-themeAccentFrom/90 hover:bg-themeAccentTo text-white transition-colors disabled:opacity-50"
                                >
                                  Approve
                                </button>
                                <button
                                  type="button"
                                  disabled={deleteRequestFetcher.state !== 'idle'}
                                  onClick={() =>
                                    deleteRequestFetcher.submit(
                                      { intent: 'declineDeleteRequest', requestId: req.id },
                                      { method: 'post' },
                                    )
                                  }
                                  className="text-[11px] font-semibold px-2.5 py-1 rounded-lg bg-white/[0.06] hover:bg-white/[0.1] text-slate-300 transition-colors disabled:opacity-50"
                                >
                                  Decline
                                </button>
                              </div>
                            </li>
                          );
                        })}
                      </ul>
                    </section>
                  );
                }}
              </Await>
            </Suspense>
          )}

          {!isOwner && pendingListDelete && (
            <div className="shrink-0 mb-4 text-xs text-amber-200/90 bg-amber-500/10 border border-amber-400/20 rounded-xl px-3 py-2">
              A request to delete this list is waiting for the owner&apos;s approval.
            </div>
          )}

          {/* Header (Active list title + Progress) */}
          <header
            data-testid="list-header"
            className={`shrink-0 mb-3 full:mb-6 flex flex-row items-center justify-between gap-3 full:gap-4 min-w-0 relative ${
              isChristmasTheme
                ? 'rounded-2xl bg-[#122533]/75 backdrop-blur-md border border-sky-200/20 px-4 py-3 full:px-5 full:py-4 overflow-hidden shadow-[inset_0_1px_0_rgba(186,230,253,0.18)]'
                : 'border-b border-white/[0.04] pb-3 full:pb-6'
            }`}
          >
            {isChristmasTheme && (
              <FrostSnowdriftTrim className="absolute top-0 left-0 right-0 z-10" />
            )}
            <div className="min-w-0 flex-1 overflow-hidden">
              {isEditingTitle && isOwner ? (
                <div className="flex items-center gap-2 max-w-md">
                  <input
                    ref={titleEditInputRef}
                    type="text"
                    value={titleInput}
                    maxLength={MAX_LIST_NAME_LENGTH}
                    onChange={(e) => setTitleInput(e.target.value)}
                    onBlur={handleTitleSubmit}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') handleTitleSubmit();
                      if (e.key === 'Escape') {
                        setTitleInput(activeListName);
                        setIsEditingTitle(false);
                      }
                    }}
                    className="text-2xl sm:text-3xl font-extrabold bg-transparent border-b-2 border-themeAccentFrom text-slate-100 focus:outline-none py-0.5 w-full font-display"
                  />
                  <button
                    type="button"
                    aria-label="Save list name"
                    onClick={handleTitleSubmit}
                    className="bg-themeAccentFrom hover:bg-themeAccentTo text-white rounded-lg p-1.5"
                  >
                    <svg
                      className="w-4 h-4"
                      fill="none"
                      viewBox="0 0 24 24"
                      stroke="currentColor"
                      strokeWidth="2.5"
                    >
                      <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                    </svg>
                  </button>
                </div>
              ) : (
                <div className="flex flex-wrap items-center gap-2 group">
                  <h1 className="text-2xl sm:text-3xl font-extrabold bg-gradient-to-r from-white via-slate-100 to-slate-350 bg-clip-text text-transparent font-display truncate pr-2">
                    {isOwner ? (
                      <button
                        onClick={() => {
                          setTitleInput(activeListName);
                          setIsEditingTitle(true);
                        }}
                        className="text-left hover:text-themeAccentText transition-colors flex items-center gap-2 cursor-pointer bg-transparent border-none p-0 font-inherit"
                        title="Click to rename"
                      >
                        <span>{activeListName}</span>
                        {/* Always shown on touch screens; revealed on hover or keyboard focus elsewhere. */}
                        <svg
                          className="w-4 h-4 text-slate-500 opacity-100 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity"
                          fill="none"
                          viewBox="0 0 24 24"
                          stroke="currentColor"
                          strokeWidth="2"
                        >
                          <path
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z"
                          />
                        </svg>
                      </button>
                    ) : (
                      <span>{activeListName}</span>
                    )}
                  </h1>

                  {activeListMeta?.category &&
                    (() => {
                      const cat = activeListMeta.category;
                      return (
                        <button
                          type="button"
                          onClick={() => {
                            if (isOwner && cat) {
                              setListToEditCategory({
                                id: activeListMeta.id,
                                name: activeListMeta.name,
                                category: cat,
                                is_wishlist: activeListMeta.is_wishlist,
                                hide_claims_from_owner: activeListMeta.hide_claims_from_owner,
                              });
                              const isPreset = isPresetCategory(cat);
                              setEditCategorySelection(isPreset ? cat : 'Custom');
                              setEditCustomCategoryInput(isPreset ? '' : cat);
                            }
                          }}
                          className={`text-xs px-2.5 py-0.5 rounded-full border border-themeAccentRing/30 bg-themeAccentBg text-themeAccentText font-semibold flex items-center gap-1 transition-all ${
                            isOwner
                              ? 'hover:border-themeAccentRing cursor-pointer'
                              : 'cursor-default'
                          }`}
                          title={isOwner ? 'Edit Category Tag' : undefined}
                        >
                          <span>
                            {getCategoryTagEmoji(cat)} {cat}
                          </span>
                        </button>
                      );
                    })()}

                  {!activeListMeta?.category && isOwner && (
                    <button
                      type="button"
                      onClick={() => {
                        setListToEditCategory({
                          id: activeListMeta.id,
                          name: activeListMeta.name,
                          is_wishlist: activeListMeta.is_wishlist,
                          hide_claims_from_owner: activeListMeta.hide_claims_from_owner,
                        });
                        setEditCategorySelection('');
                        setEditCustomCategoryInput('');
                      }}
                      className="text-[10px] px-2 py-0.5 rounded-full border border-dashed border-white/10 text-slate-400 hover:text-slate-200 hover:border-white/20 transition-all cursor-pointer opacity-100 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100 group-focus-within:opacity-100"
                    >
                      + Add Tag
                    </button>
                  )}
                  {activeIsWishlist && (
                    <div className="inline-flex items-center gap-1.5">
                      <span
                        data-testid="wishlist-header-badge"
                        className="text-[11px] px-2.5 py-0.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 text-emerald-300 font-semibold"
                      >
                        🎁 Wishlist
                        {isOwner && activeHideClaimsFromOwner ? ' · Surprise Mode ON' : ''}
                      </span>
                      {isOwner && (
                        <button
                          type="button"
                          onClick={() => setShowSharePopover(true)}
                          className="text-[11px] px-2.5 py-0.5 rounded-full border border-white/10 bg-white/[0.04] hover:bg-white/[0.08] text-slate-200 font-semibold transition-colors cursor-pointer"
                        >
                          Share
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}
              <p className="text-xs text-slate-500 mt-1">
                {!isOwner && activeListMeta?.owner_display_name
                  ? `Shared by ${activeListMeta.owner_display_name}`
                  : activeCount === 0 && totalCount > 0
                    ? '🎉 All tasks completed!'
                    : `${activeCount} task${activeCount !== 1 ? 's' : ''} remaining`}
                {!isOwner && activeListMeta?.owner_display_name
                  ? ` · ${activeCount} task${activeCount !== 1 ? 's' : ''} remaining`
                  : null}
              </p>
            </div>

            <div className="flex items-center gap-2 full:gap-3 flex-shrink-0 self-center full:self-auto">
              {canArchive &&
                effectiveActiveListId &&
                (isActiveListArchived ? (
                  <button
                    type="button"
                    data-testid="active-list-unarchive-button"
                    onClick={() => handleUnarchiveList(effectiveActiveListId)}
                    className="text-xs font-semibold px-3 py-1.5 rounded-xl border border-emerald-500/30 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25 transition-colors cursor-pointer"
                  >
                    Unarchive
                  </button>
                ) : (
                  <button
                    type="button"
                    data-testid="active-list-archive-button"
                    aria-label="Archive list"
                    title="Archive list"
                    onClick={() => handleArchiveList(effectiveActiveListId)}
                    className="flex items-center gap-1.5 text-xs font-semibold px-2.5 py-1.5 rounded-xl border border-white/[0.08] bg-white/[0.03] text-slate-300 hover:text-themeAccentText hover:border-themeAccentRing/40 transition-colors cursor-pointer"
                  >
                    <svg
                      className="w-3.5 h-3.5"
                      fill="none"
                      viewBox="0 0 24 24"
                      stroke="currentColor"
                      strokeWidth="2"
                    >
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        d="M5 8h14M5 8a2 2 0 110-4h14a2 2 0 110 4M5 8v10a2 2 0 002 2h10a2 2 0 002-2V8m-9 4h4"
                      />
                    </svg>
                    <span className="hidden full:inline">Archive</span>
                  </button>
                ))}
              <ProgressRing percent={progress.percent} />
            </div>
          </header>

          {canArchive && effectiveActiveListId && isActiveListArchived && (
            <div
              data-testid="archived-list-banner"
              className="shrink-0 mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-400/25 bg-amber-500/10 px-4 py-3 text-xs text-amber-100"
            >
              <span>This list is archived — adding a task unarchives it for you.</span>
              <button
                type="button"
                data-testid="archived-banner-unarchive"
                onClick={() => handleUnarchiveList(effectiveActiveListId)}
                className="px-3 py-1 rounded-lg bg-amber-400/20 hover:bg-amber-400/30 text-amber-100 font-semibold border border-amber-300/30 transition-colors cursor-pointer"
              >
                Unarchive
              </button>
            </div>
          )}

          {showArchivePrompt && effectiveActiveListId && (
            <div
              data-testid="archive-suggestion-prompt"
              className="shrink-0 mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-emerald-500/25 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-100"
            >
              <span>All tasks done! Archive this list?</span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  data-testid="archive-prompt-archive"
                  onClick={() => handleArchiveList(effectiveActiveListId)}
                  className="px-3 py-1 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold transition-colors cursor-pointer"
                >
                  Archive
                </button>
                <button
                  type="button"
                  data-testid="archive-prompt-not-now"
                  onClick={handleDismissArchivePrompt}
                  className="px-3 py-1 rounded-lg bg-white/[0.06] hover:bg-white/[0.1] text-slate-200 font-semibold transition-colors cursor-pointer"
                >
                  Not now
                </button>
              </div>
            </div>
          )}

          {activeTimeInsights ? (
            <Suspense fallback={null}>
              <TimeInsightsPanel
                isLoggedIn={isLoggedIn}
                lists={lists.map((l) => ({ id: l.id, name: l.name }))}
                onBack={() => setUrlView(null)}
                onExportCsv={handleExportCompletionsCsv}
                onJumpToList={(targetId) => {
                  void navigate(href('/:id', { id: targetId }));
                }}
                refreshSignal={smartViewRefreshSeq}
              />
            </Suspense>
          ) : activeSmartView ? (
            <Suspense fallback={null}>
              <SmartViewPanel
                kind={activeSmartView}
                tasks={visibleSmartViewTasks}
                subtasksByParentId={subtasksByParentId}
                isLoading={smartViewLoading}
                timerNow={timerNow || undefined}
                nowMs={smartViewNow}
                timeZone={smartViewTimeZone}
                canSetReminders={canSetReminders}
                loggedTodaySeconds={loggedTodaySeconds}
                onBack={() => setUrlView(null)}
                onJumpToList={(targetId) => {
                  void navigate(href('/:id', { id: targetId }));
                }}
                onToggleComplete={(task) => void handleSmartViewToggleComplete(task)}
                onToggleTimer={(task, nowMs) => void handleSmartViewToggleTimer(task, nowMs)}
                onEditTask={(task) => setEditingSmartViewTodo(task)}
                onQuickSchedule={(task, target) => void handleSmartViewQuickSchedule(task, target)}
                quickSchedulingIds={quickSchedulingIds}
                onRescheduleOverdue={
                  canSetReminders ? (target) => void handleRescheduleOverdue(target) : undefined
                }
                isReschedulingOverdue={isReschedulingOverdue}
                isSelectionMode={isSelectionMode}
                selectedIds={selectedIds}
                selectedCount={selectedCount}
                isAllSelected={isAllSelected}
                onEnterSelectionMode={() => enterSelectionMode()}
                onExitSelectionMode={exitSelectionMode}
                onSelectAll={selectAll}
                onDeselectAll={deselectAll}
                onToggleSelect={toggleSelect}
                recoveredDrafts={recoveredDrafts}
                festiveSparklesEnabled={festiveAnimationsActive}
              />
            </Suspense>
          ) : (
            <>
              {/* Create Task Form / View Only Banner */}
              {activeIsWishlist ? (
                !canEdit &&
                !isLoggedIn &&
                isSharedServerList &&
                activeListShareMode === 'public_edit' ? (
                  <p className="shrink-0 mb-2.5 text-xs text-slate-400">
                    Want to add or edit gifts on this wishlist?{' '}
                    <a
                      href={
                        activeListMeta?.id && !activeListMeta.id.startsWith('guest_')
                          ? `${href('/login')}?redirectTo=${encodeURIComponent(href('/:id', { id: activeListMeta.id }))}`
                          : href('/login')
                      }
                      className="font-semibold text-indigo-300 hover:text-white underline"
                    >
                      Sign in
                    </a>
                  </p>
                ) : null
              ) : (
                <CreateTaskForm
                  canEdit={canEdit}
                  isLoggedIn={isLoggedIn}
                  isSharedServerList={isSharedServerList}
                  activeListMeta={activeListMeta}
                  createFetcher={createFetcher}
                  inputRef={inputRef}
                  keepFocusAfterCreateRef={keepFocusAfterCreateRef}
                  isCreating={isCreating}
                  newPriority={newPriority}
                  setNewPriority={setNewPriority}
                  newDurationMinutes={newDurationMinutes}
                  setNewDurationMinutes={setNewDurationMinutes}
                  showDurationPicker={showDurationPicker}
                  setShowDurationPicker={setShowDurationPicker}
                  reminderMode={reminderMode}
                  setReminderMode={setReminderMode}
                  reminderDuration={reminderDuration}
                  setReminderDuration={setReminderDuration}
                  reminderDateTime={reminderDateTime}
                  setReminderDateTime={setReminderDateTime}
                  showReminderPanel={showReminderPanel}
                  setShowReminderPanel={setShowReminderPanel}
                  canSetReminders={canSetReminders}
                  smartQuickAddEnabled={smartQuickAddEnabled}
                  availableLists={editableLists}
                  handleGuestAction={handleGuestAction}
                  showToast={showToast}
                  onOptimisticCreate={submitOptimisticCreate}
                />
              )}

              {/* Toolbar (Filters, Search, Sort & Actions) */}
              <TaskToolbar
                searchQuery={searchQuery}
                setSearchQuery={setSearchQuery}
                sortBy={sortBy}
                setSavedSortBy={setSavedSortBy}
                filter={effectiveFilter}
                setFilter={setFilter}
                totalCount={totalCount}
                activeCount={activeCount}
                completedCount={completedCount}
                viewMode={effectiveViewMode}
                changeViewMode={changeViewMode}
                pendingClearCompleted={pendingClearCompleted}
                clearFetcher={clearFetcher}
                isLoggedIn={isLoggedIn}
                isSharedServerList={isSharedServerList}
                handleGuestAction={handleGuestAction}
                isOwner={isOwner}
                canEdit={canEdit}
                clearCompletedNeedsApproval={clearCompletedNeedsApproval}
                activeListShareMode={activeListShareMode}
                setShowActivityModal={setShowActivityModal}
                showSharePopover={showSharePopover}
                setShowSharePopover={setShowSharePopover}
                sharePopoverRef={sharePopoverRef}
                listFetcher={listFetcher}
                activeListId={activeListId}
                ownDisplayName={ownDisplayName}
                showToast={showToast}
                searchInputRef={searchInputRef}
                isSelectionMode={activeIsWishlist ? false : isSelectionMode}
                hasSelectableTasks={activeIsWishlist ? false : selectableVisibleIds.length > 0}
                selectedCount={selectedCount}
                isAllSelected={isAllSelected}
                onEnterSelectionMode={() => enterSelectionMode()}
                onExitSelectionMode={exitSelectionMode}
                onSelectAll={selectAll}
                onDeselectAll={deselectAll}
                isWishlist={activeIsWishlist}
                hideClaimsFromOwner={activeHideClaimsFromOwner}
                onAddWishlistItem={
                  activeIsWishlist && canEdit && !isActiveListArchived
                    ? () => {
                        setEditingWishlistTodo(null);
                        setWishlistModalOpen(true);
                      }
                    : undefined
                }
              />

              {/* Inline Overdue Triage Banner */}
              {!activeIsWishlist && activeOverdueCount > 0 && (
                <div
                  data-testid="list-overdue-triage-banner"
                  className="shrink-0 mb-2.5 full:mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-500/25 bg-rose-500/10 px-3 py-1.5 full:px-3.5 full:py-2 text-xs"
                >
                  <span className="font-semibold text-rose-200">{activeOverdueCount} overdue</span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={isReschedulingOverdue}
                      onClick={() => void handleRescheduleOverdue('today', effectiveActiveListId)}
                      data-testid="list-overdue-move-today"
                      className="font-semibold px-2.5 py-1 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 text-rose-100 border border-rose-500/30 disabled:opacity-50 transition-colors cursor-pointer"
                    >
                      Move to Today
                    </button>
                    <button
                      type="button"
                      disabled={isReschedulingOverdue}
                      onClick={() =>
                        void handleRescheduleOverdue('tomorrow', effectiveActiveListId)
                      }
                      data-testid="list-overdue-move-tomorrow"
                      className="font-semibold px-2.5 py-1 rounded-lg bg-white/[0.06] hover:bg-white/[0.1] text-slate-200 border border-white/[0.1] disabled:opacity-50 transition-colors cursor-pointer"
                    >
                      Tomorrow
                    </button>
                  </div>
                </div>
              )}

              {/* Todo List Area */}
              <div className="flex-1 min-h-0 mb-6 flex flex-col">
                {effectiveViewMode === 'calendar' ? (
                  <Suspense fallback={null}>
                    <CalendarView
                      todos={optimisticTodos}
                      activeListId={activeListId || ''}
                      canEdit={canEdit}
                      onNotify={showToast}
                      onBeforeSetCompleted={maybePromptForCompletion}
                      onOpenSubtasksError={promptForOpenSubtasks}
                      onTaskCompleted={handleTaskCompletedFeedback}
                      completionStatsByTodoId={completionStatsByTodoId}
                      timerNow={timerNow}
                      onTimerTick={setTimerNow}
                      smartQuickAddEnabled={smartQuickAddEnabled}
                      onBatchSave={submitBatchSave}
                      recoveredDraft={recoveredDraft}
                      recoveredDrafts={recoveredDrafts}
                      onAutoSaveDraft={upsertActiveDraft}
                      onDiscardDraft={clearRecoveredDraft}
                      availableLists={editableLists}
                      allListsUnscheduledCount={smartViewCounts.unscheduled}
                      onOpenAllListsUnscheduled={() => {
                        if (isLoggedIn && serverSmartViewTodos.length === 0) {
                          setSmartViewLoading(true);
                        }
                        setUrlView('unscheduled');
                      }}
                    />
                  </Suspense>
                ) : visibleParents.length === 0 && totalCount === 0 ? (
                  <div className="flex-1 overflow-y-auto scrollbar-thin flex flex-col justify-center">
                    {activeIsWishlist ? (
                      <div className="flex flex-col items-center justify-center text-center py-14 px-6 gap-2">
                        <span className="text-3xl select-none" aria-hidden="true">
                          🎁
                        </span>
                        <p className="text-sm font-semibold text-slate-300">
                          No gifts on this wishlist yet.
                        </p>
                        {canEdit && !isActiveListArchived && (
                          <p className="text-xs text-slate-500">
                            Tap Add Gift above to add your first idea.
                          </p>
                        )}
                      </div>
                    ) : (
                      <EmptyState />
                    )}
                  </div>
                ) : visibleParents.length === 0 ? (
                  <div className="text-center py-12 text-slate-500 text-xs">
                    {activeIsWishlist
                      ? 'No matching gifts in this wishlist.'
                      : `No ${filter === 'active' ? 'active' : 'completed'} tasks in this list.`}
                  </div>
                ) : (
                  <ul className="space-y-2 flex-1 overflow-y-auto pr-1 scrollbar-thin">
                    {activeParents.map((todo) => {
                      if (activeIsWishlist) {
                        return (
                          <WishlistItemCard
                            key={todo.id}
                            todo={todo}
                            isOwner={isOwner}
                            canEdit={canEdit && !isActiveListArchived}
                            isWishlistSurpriseMode={activeHideClaimsFromOwner}
                            onEdit={(t) => {
                              setEditingWishlistTodo(t);
                              setWishlistModalOpen(true);
                            }}
                            onDelete={(t) => handleDeleteWishlistItem(t)}
                            onClaim={handleClaimWishlistItem}
                            onUnclaim={handleUnclaimWishlistItem}
                          />
                        );
                      }
                      const upInfo = canMoveTaskInDirection(activeParents, todo.id, 'up', sortBy);
                      const downInfo = canMoveTaskInDirection(
                        activeParents,
                        todo.id,
                        'down',
                        sortBy,
                      );
                      return (
                        <TodoItem
                          key={todo.id}
                          todo={todo}
                          subtasks={subtasksMap[todo.id] || []}
                          canEdit={canEdit}
                          hasUnsavedDraft={hasNonExpiredRecoveredDraftForTodo(
                            recoveredDrafts,
                            todo.id,
                          )}
                          recoveredDrafts={recoveredDrafts}
                          onAutoSaveInlineDraft={upsertActiveDraft}
                          onNotify={showToast}
                          onBeforeSetCompleted={maybePromptForCompletion}
                          onOpenSubtasksError={promptForOpenSubtasks}
                          onTaskCompleted={handleTaskCompletedFeedback}
                          onOpenDetails={(t) => setDetailsTodoId(t.id)}
                          reopenInlineDraft={reopenInlineDraft}
                          onInlineRenameFailure={handleInlineRenameFailure}
                          onInlineRenameSuccess={handleInlineRenameSettledOrCanceled}
                          onInlineRenameCancel={handleInlineRenameSettledOrCanceled}
                          completionStatsByTodoId={completionStatsByTodoId}
                          timerNow={timerNow}
                          onTimerTick={setTimerNow}
                          nowMs={smartViewNow}
                          timeZone={smartViewTimeZone}
                          searchQuery={searchQuery}
                          sortBy={sortBy}
                          canMoveUp={upInfo.canMove}
                          canMoveDown={downInfo.canMove}
                          onMoveUp={() =>
                            upInfo.orderedIds && handleReorderTasks(upInfo.orderedIds)
                          }
                          onMoveDown={() =>
                            downInfo.orderedIds && handleReorderTasks(downInfo.orderedIds)
                          }
                          onReorderSubtasks={(parentId, orderedIds) =>
                            handleReorderTasks(orderedIds, parentId)
                          }
                          onCreateSubtask={handleOptimisticCreateSubtask}
                          onTaskDeleted={dismissOptimisticCreateById}
                          isSelectionMode={isSelectionMode}
                          isSelected={selectedIds.has(todo.id)}
                          selectedIds={selectedIds}
                          onToggleSelect={toggleSelect}
                          festiveSparklesEnabled={festiveAnimationsActive}
                          onFestiveCelebrate={triggerSnowmanBounce}
                        />
                      );
                    })}
                    {activeIsWishlist ? (
                      completedParents.map((todo) => (
                        <WishlistItemCard
                          key={todo.id}
                          todo={todo}
                          isOwner={isOwner}
                          canEdit={canEdit && !isActiveListArchived}
                          isWishlistSurpriseMode={activeHideClaimsFromOwner}
                          onEdit={(t) => {
                            setEditingWishlistTodo(t);
                            setWishlistModalOpen(true);
                          }}
                          onDelete={(t) => handleDeleteWishlistItem(t)}
                          onClaim={handleClaimWishlistItem}
                          onUnclaim={handleUnclaimWishlistItem}
                        />
                      ))
                    ) : (
                      <>
                        {completedParents.length > 0 && (
                          <li className="list-none flex">
                            <CompletedSectionToggle
                              count={completedParents.length}
                              expanded={completedSectionOpen}
                              onToggle={() =>
                                setCompletedOpenListId(
                                  completedSectionOpen ? null : (effectiveActiveListId ?? null),
                                )
                              }
                              itemLabel="tasks"
                            />
                          </li>
                        )}
                        {completedSectionOpen &&
                          completedParents.map((todo) => (
                            <TodoItem
                              key={todo.id}
                              todo={todo}
                              subtasks={subtasksMap[todo.id] || []}
                              canEdit={canEdit}
                              hasUnsavedDraft={hasNonExpiredRecoveredDraftForTodo(
                                recoveredDrafts,
                                todo.id,
                              )}
                              recoveredDrafts={recoveredDrafts}
                              onAutoSaveInlineDraft={upsertActiveDraft}
                              onNotify={showToast}
                              onBeforeSetCompleted={maybePromptForCompletion}
                              onOpenSubtasksError={promptForOpenSubtasks}
                              onTaskCompleted={handleTaskCompletedFeedback}
                              onOpenDetails={(t) => setDetailsTodoId(t.id)}
                              reopenInlineDraft={reopenInlineDraft}
                              onInlineRenameFailure={handleInlineRenameFailure}
                              onInlineRenameSuccess={handleInlineRenameSettledOrCanceled}
                              onInlineRenameCancel={handleInlineRenameSettledOrCanceled}
                              onTaskDeleted={dismissOptimisticCreateById}
                              completionStatsByTodoId={completionStatsByTodoId}
                              timerNow={timerNow}
                              onTimerTick={setTimerNow}
                              nowMs={smartViewNow}
                              timeZone={smartViewTimeZone}
                              searchQuery={searchQuery}
                              isSelectionMode={isSelectionMode}
                              isSelected={selectedIds.has(todo.id)}
                              selectedIds={selectedIds}
                              onToggleSelect={toggleSelect}
                              festiveSparklesEnabled={festiveAnimationsActive}
                              onFestiveCelebrate={triggerSnowmanBounce}
                            />
                          ))}
                      </>
                    )}
                  </ul>
                )}
              </div>
            </>
          )}

          {isSelectionMode && !activeIsWishlist && (
            <BulkActionBar
              selectedCount={selectedCount}
              isAllSelected={isAllSelected}
              isSubmitting={isBulkSubmitting}
              hasRunningTimer={runningTimers.length > 0}
              canSetReminders={canSetReminders}
              timeZone={smartViewTimeZone}
              moveDestinations={bulkMoveDestinations}
              onSelectAll={selectAll}
              onDeselectAll={deselectAll}
              onCancelSelection={exitSelectionMode}
              onComplete={() => void handleBulkComplete()}
              onReschedule={(reminderAt) => void handleBulkReschedule(reminderAt)}
              onMoveToList={(targetListId) => void handleBulkMoveToList(targetListId)}
              onRequestDelete={handleRequestBulkDelete}
            />
          )}

          <StickyActiveTimerBar
            runningTimers={runningTimers}
            nowMs={timerNow}
            onComplete={(task) => void handleSmartViewToggleComplete(task)}
            onStop={(task) => void handleSmartViewToggleTimer(task, Date.now())}
            onOpenTask={(task) => setEditingSmartViewTodo(task)}
          />

          {/* Footer */}
          <footer className="mt-auto pt-6 border-t border-white/[0.04] text-center max-w-lg mx-auto w-full flex flex-col items-center gap-1">
            <p className="text-slate-500 text-[11px] font-medium flex items-center gap-1.5 justify-center">
              <span>sYnX • Sync your tasks. Execute your day.</span>
              <span className="text-slate-600">•</span>
              <a
                href="https://christran.io"
                target="_blank"
                rel="noopener noreferrer"
                className="text-slate-400 hover:text-themeAccentText transition-colors duration-200"
              >
                christran.io
              </a>
            </p>
            <div className="flex gap-2 text-[10px] text-slate-600">
              <Link
                to="/features"
                className="hover:text-themeAccentText transition-colors duration-200"
              >
                Features
              </Link>
              <span>•</span>
              <Link
                to="/privacy"
                className="hover:text-themeAccentText transition-colors duration-200"
              >
                Privacy Policy
              </Link>
              <span>•</span>
              <a
                href="https://christran.io/terms"
                target="_blank"
                rel="noopener noreferrer"
                className="hover:text-themeAccentText transition-colors duration-200"
              >
                Terms of Service
              </a>
            </div>
          </footer>
        </main>

        {/* ── Profile and Statistics Modal ─────────────────── */}
        {isProfileOpen && (
          <Suspense fallback={null}>
            <ProfileModal
              isProfileOpen={isProfileOpen}
              initialCategory={initialSettingsCategory}
              onInitialCategoryApplied={handleInitialCategoryApplied}
              requestCloseProfile={requestCloseProfile}
              profileLabel={profileLabel}
              settings={settings}
              providerProfile={providerProfile}
              displayNameInput={displayNameInput}
              setDisplayNameInput={setDisplayNameInput}
              email={email}
              userId={userId}
              showToast={showToast}
              pendingNameSuggestion={pendingNameSuggestion}
              acceptNameSuggestion={acceptNameSuggestion}
              dismissNameSuggestion={dismissNameSuggestion}
              isLoggedIn={isLoggedIn}
              signedInAccounts={signedInAccounts}
              homeTimeZoneInput={homeTimeZoneInput}
              setHomeTimeZoneInput={setHomeTimeZoneInput}
              timeZoneOptions={timeZoneOptions}
              browserTimeZone={browserTimeZone || ''}
              stats={usageStats}
              theme={theme}
              changeTheme={changeTheme}
              festiveAnimationsEnabled={festiveAnimationsEnabled}
              setFestiveAnimationsEnabled={setFestiveAnimationsEnabled}
              prefersReducedMotion={prefersReducedMotion}
              emailEnabled={emailEnabled}
              setEmailEnabled={setEmailEnabled}
              smsEnabled={smsEnabled}
              setSmsEnabled={setSmsEnabled}
              phoneInput={phoneInput}
              setPhoneInput={setPhoneInput}
              phoneCarrier={phoneCarrier}
              setPhoneCarrier={setPhoneCarrier}
              discordEnabled={discordEnabled}
              setDiscordEnabled={setDiscordEnabled}
              discordInput={discordInput}
              setDiscordInput={setDiscordInput}
              handleSaveSettings={handleSaveSettings}
              setIsProfileOpen={setIsProfileOpen}
              setIsChangelogOpenedManually={setIsChangelogOpenedManually}
              handleExportData={handleExportData}
              handleExportCompletionsCsv={handleExportCompletionsCsv}
              smartQuickAddEnabled={smartQuickAddEnabled}
              setSmartQuickAddEnabled={setSmartQuickAddEnabled}
              archiveSuggestionsEnabled={archiveSuggestionsEnabled}
              setArchiveSuggestionsEnabled={setArchiveSuggestionsEnabled}
              onOpenKeyboardShortcuts={() => {
                setIsProfileOpen(false);
                setShowKeyboardShortcuts(true);
              }}
              onOpenTimeInsights={() => {
                setUrlView('insights');
              }}
            />
          </Suspense>
        )}

        {showKeyboardShortcuts && (
          <Suspense fallback={null}>
            <KeyboardShortcutsModal
              open={showKeyboardShortcuts}
              onClose={() => setShowKeyboardShortcuts(false)}
            />
          </Suspense>
        )}

        <WebModal
          open={Boolean(forgottenTimerPrompt)}
          onRequestClose={() => {
            if (!forgottenTimerSaving) {
              setForgottenTimerPrompt(null);
            }
          }}
          dismissible={!forgottenTimerSaving}
          asDialog
          aria-modal="true"
          aria-labelledby="forgotten-timer-title"
          panelClassName="max-w-md w-full p-5"
        >
          {forgottenTimerPrompt && (
            <div data-testid="forgotten-timer-modal" className="space-y-4">
              <div>
                <h3 id="forgotten-timer-title" className="text-base font-bold text-white">
                  Timer ran for {formatCompletionDurationLabel(forgottenTimerPrompt.elapsedSeconds)}
                </h3>
                <p className="text-xs text-slate-400 mt-1">
                  Adjust logged time for{' '}
                  <strong className="text-slate-200">{forgottenTimerPrompt.taskText}</strong> if you
                  left the timer running.
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={forgottenTimerSaving}
                  onClick={() => setForgottenTimerPrompt(null)}
                  className="text-xs font-semibold px-3 py-2 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] text-slate-200 cursor-pointer"
                >
                  Keep actual ({formatCompletionDurationLabel(forgottenTimerPrompt.elapsedSeconds)})
                </button>
                {forgottenTimerPrompt.estimatedMinutes != null &&
                  forgottenTimerPrompt.estimatedMinutes > 0 && (
                    <button
                      type="button"
                      disabled={forgottenTimerSaving}
                      onClick={() =>
                        void handleAdjustForgottenDuration(forgottenTimerPrompt.estimatedMinutes)
                      }
                      className="text-xs font-semibold px-3 py-2 rounded-xl bg-themeAccentBg text-themeAccentText border border-themeAccentRing/30 cursor-pointer"
                    >
                      Use estimate ({forgottenTimerPrompt.estimatedMinutes}m)
                    </button>
                  )}
                {QUICK_PICK_DURATION_MINUTES.map((mins) => (
                  <button
                    key={mins}
                    type="button"
                    disabled={forgottenTimerSaving}
                    onClick={() => void handleAdjustForgottenDuration(mins)}
                    className="text-xs font-semibold px-3 py-2 rounded-xl bg-white/[0.04] hover:bg-white/[0.09] border border-white/[0.08] text-slate-200 cursor-pointer"
                  >
                    {mins === 60 ? '1h' : `${mins}m`}
                  </button>
                ))}
                <button
                  type="button"
                  disabled={forgottenTimerSaving}
                  onClick={() => void handleAdjustForgottenDuration(null)}
                  className="text-xs font-semibold px-3 py-2 rounded-xl bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/20 text-rose-300 cursor-pointer"
                >
                  Clear duration
                </button>
              </div>
            </div>
          )}
        </WebModal>

        {showGlobalSearch && (
          <Suspense fallback={null}>
            <GlobalSearchModal
              open={showGlobalSearch}
              onClose={() => setShowGlobalSearch(false)}
              isLoggedIn={isLoggedIn}
              lists={lists.filter((l) => !l.archived_at).map((l) => ({ id: l.id, name: l.name }))}
              guestTodos={
                !isLoggedIn
                  ? lists.flatMap((l) =>
                      (l.todos || []).map((t) => ({
                        id: t.id,
                        listId: l.id,
                        listName: l.name,
                        text: t.text,
                        completed: t.completed,
                        priority: t.priority,
                        parentId: t.parentId,
                        reminderAt: t.reminderAt,
                      })),
                    )
                  : []
              }
              activeListName={activeListName}
              canQuickAdd={canEdit && Boolean(effectiveActiveListId)}
              onSelectList={(targetId) => {
                void navigate(href('/:id', { id: targetId }));
              }}
              onSelectTask={(todo) => {
                if (todo.listId === effectiveActiveListId) {
                  if (activeSmartView || activeTimeInsights) {
                    setUrlView(null);
                  }
                  setDetailsTodoId(todo.id);
                } else {
                  void navigate(
                    `${href('/:id', { id: todo.listId })}?task=${encodeURIComponent(todo.id)}`,
                  );
                }
              }}
              onQuickAdd={(text) => {
                if (!canEdit || !effectiveActiveListId) return;
                if (!isLoggedIn && !isSharedServerList) {
                  handleGuestAction('create', {
                    id: crypto.randomUUID(),
                    listId: effectiveActiveListId,
                    text,
                    priority: 'none',
                    recurrence: 'none',
                  });
                  return;
                }
                submitOptimisticCreate({
                  listId: effectiveActiveListId,
                  formPayload: {
                    intent: 'create',
                    text,
                    priority: 'none',
                    recurrence: 'none',
                  },
                  tempTodo: {
                    text,
                    priority: 'none',
                    recurrence: 'none',
                  },
                });
              }}
            />
          </Suspense>
        )}

        {/* ── Owner Activity Log Modal ──────────────────────── */}
        {showActivityModal && (
          <Suspense fallback={null}>
            <ActivityLogModal
              showActivityModal={showActivityModal}
              setShowActivityModal={setShowActivityModal}
              listActivity={loaderListActivity}
              activityFetcher={activityFetcher}
              activeListId={activeListId}
            />
          </Suspense>
        )}

        {/* ── What's New / Version Log Modal ─────────────────── */}
        {isChangelogOpen && (
          <Suspense fallback={null}>
            <WhatsNewModal
              isChangelogOpen={isChangelogOpen}
              handleCloseChangelog={handleCloseChangelog}
              isChristmasTheme={isChristmasTheme}
              onEnableChristmasTheme={() => changeTheme(CHRISTMAS_THEME_ID)}
            />
          </Suspense>
        )}

        {/* ── Modals / Dialogs ───────────────────────────────── */}
        {(showUnsavedPrompt ||
          Boolean(listToRename) ||
          Boolean(listToDelete) ||
          isCreateListOpen ||
          Boolean(listToEditCategory)) && (
          <Suspense fallback={null}>
            <ListDialogs
              showUnsavedPrompt={showUnsavedPrompt}
              setShowUnsavedPrompt={setShowUnsavedPrompt}
              resetSettings={resetSettings}
              setIsProfileOpen={setIsProfileOpen}
              handleSaveSettings={handleSaveSettings}
              listToRename={listToRename}
              setListToRename={setListToRename}
              renameInput={renameInput}
              setRenameInput={setRenameInput}
              renameListInputRef={renameListInputRef}
              isLoggedIn={isLoggedIn}
              isSharedServerList={isSharedServerList}
              handleGuestAction={handleGuestAction}
              listFetcher={listFetcher}
              listToDelete={listToDelete}
              setListToDelete={setListToDelete}
              lists={lists}
              userId={userId}
              guestLists={guestLists}
              navigate={navigate}
              isCreateListOpen={isCreateListOpen}
              setIsCreateListOpen={setIsCreateListOpen}
              createListInputRef={createListInputRef}
              newListInput={newListInput}
              setNewListInput={setNewListInput}
              newListCategory={newListCategory}
              setNewListCategory={setNewListCategory}
              customCategoryInput={customCategoryInput}
              setCustomCategoryInput={setCustomCategoryInput}
              listToEditCategory={listToEditCategory}
              setListToEditCategory={setListToEditCategory}
              editCategorySelection={editCategorySelection}
              setEditCategorySelection={setEditCategorySelection}
              editCustomCategoryInput={editCustomCategoryInput}
              setEditCustomCategoryInput={setEditCustomCategoryInput}
              editCategoryInputRef={editCategoryInputRef}
            />
          </Suspense>
        )}

        {wishlistModalOpen && (
          <Suspense fallback={null}>
            <WishlistItemModal
              open={wishlistModalOpen}
              editingTodo={editingWishlistTodo}
              isLoggedIn={isLoggedIn}
              onClose={() => {
                setWishlistModalOpen(false);
                setEditingWishlistTodo(null);
              }}
              onSave={handleSaveWishlistItem}
            />
          </Suspense>
        )}

        {subtaskPromptState && (
          <Suspense fallback={null}>
            <SubtaskCompletionModal
              prompt={subtaskPromptState}
              onConfirm={confirmSubtaskCompletion}
              onCancel={cancelSubtaskCompletion}
            />
          </Suspense>
        )}

        {pendingBulkSubtaskConflicts && (
          <Suspense fallback={null}>
            <SubtaskCompletionModal
              prompt={{
                todo: {
                  id: pendingBulkSubtaskConflicts.conflicts[0].id,
                  listId: effectiveActiveListId ?? '',
                  text: pendingBulkSubtaskConflicts.conflicts[0].text,
                  completed: false,
                  priority: 'none',
                  createdAt: 0,
                },
                incompleteCount: pendingBulkSubtaskConflicts.conflicts.reduce(
                  (sum, c) => sum + c.openSubtaskCount,
                  0,
                ),
                pendingDeleteCount: pendingBulkSubtaskConflicts.conflicts.reduce(
                  (sum, c) => sum + c.pendingDeleteCount,
                  0,
                ),
              }}
              titleOverride={
                pendingBulkSubtaskConflicts.conflicts.length > 1
                  ? `Complete ${pendingBulkSubtaskConflicts.conflicts.length} tasks with open subtasks?`
                  : undefined
              }
              onConfirm={(action) => void handleBulkSubtaskConflictConfirm(action)}
              onCancel={handleBulkSubtaskConflictCancel}
            />
          </Suspense>
        )}

        {smartViewSubtaskPrompt && (
          <Suspense fallback={null}>
            <SubtaskCompletionModal
              prompt={{
                todo: {
                  id: smartViewSubtaskPrompt.task.id,
                  listId: smartViewSubtaskPrompt.task.listId,
                  text: smartViewSubtaskPrompt.task.text,
                  completed: smartViewSubtaskPrompt.task.completed,
                  priority:
                    smartViewSubtaskPrompt.task.priority === 'low'
                      ? 'low'
                      : smartViewSubtaskPrompt.task.priority === 'medium'
                        ? 'medium'
                        : smartViewSubtaskPrompt.task.priority === 'high'
                          ? 'high'
                          : 'none',
                  createdAt: smartViewSubtaskPrompt.task.createdAt ?? 0,
                },
                incompleteCount: smartViewSubtaskPrompt.openSubtaskCount,
                pendingDeleteCount: smartViewSubtaskPrompt.pendingDeleteCount,
              }}
              onConfirm={(action) => void handleConfirmSmartViewSubtaskCompletion(action)}
              onCancel={() => setSmartViewSubtaskPrompt(null)}
            />
          </Suspense>
        )}

        {bulkDeleteConfirmState && (
          <Suspense fallback={null}>
            <BulkDeleteConfirmModal
              open={Boolean(bulkDeleteConfirmState)}
              summary={bulkDeleteConfirmState?.summary ?? null}
              isSubmitting={isBulkSubmitting}
              onConfirm={handleConfirmBulkDelete}
              onCancel={() => setBulkDeleteConfirmState(null)}
            />
          </Suspense>
        )}

        {isGuestImportOpen && (
          <Suspense fallback={null}>
            <GuestImportModal
              open={isGuestImportOpen}
              lists={importableGuestLists}
              isImporting={guestImportFetcher.state !== 'idle'}
              onImportSelected={handleImportSelectedGuestLists}
              onSkip={handleSkipGuestImport}
            />
          </Suspense>
        )}

        {detailsTodo &&
          (() => {
            const detailsDraft = recoveredDrafts[detailsTodo.id] ?? null;
            return (
              <Suspense fallback={null}>
                <EditTaskModal
                  todo={resolveRecoveredTodoForModal(detailsTodo, detailsDraft)}
                  canEdit={canEdit}
                  subtasks={detailsSubtasks}
                  completionStats={completionStatsByTodoId?.[detailsTodo.id]}
                  timerNow={timerNow}
                  onTimerTick={setTimerNow}
                  onNotify={showToast}
                  onOpenTodo={(id) => {
                    notifyReopenedEditorClosed(detailsTodo.id);
                    setDetailsTodoId(id);
                  }}
                  onBatchSave={submitBatchSave}
                  recoveredDraft={detailsDraft}
                  onAutoSaveDraft={upsertActiveDraft}
                  onDiscardDraft={() => clearRecoveredDraft(detailsTodo.id)}
                  availableLists={editableLists}
                  onClose={() => {
                    setDetailsTodoId(null);
                    notifyReopenedEditorClosed(detailsTodo.id);
                  }}
                />
              </Suspense>
            );
          })()}

        {editingSmartViewTodo && (
          <Suspense fallback={null}>
            <EditTaskModal
              todo={{
                id: editingSmartViewTodo.id,
                listId: editingSmartViewTodo.listId,
                text: editingSmartViewTodo.text,
                completed: editingSmartViewTodo.completed,
                priority:
                  editingSmartViewTodo.priority === 'low'
                    ? 'low'
                    : editingSmartViewTodo.priority === 'medium'
                      ? 'medium'
                      : editingSmartViewTodo.priority === 'high'
                        ? 'high'
                        : 'none',
                recurrence:
                  normalizeRecurrence(editingSmartViewTodo.recurrence ?? 'none') ?? 'none',
                recurrenceAnchorAt: editingSmartViewTodo.recurrenceAnchorAt ?? undefined,
                reminderAt: editingSmartViewTodo.reminderAt ?? undefined,
                reminderUserId: editingSmartViewTodo.reminderUserId ?? undefined,
                durationMinutes: editingSmartViewTodo.durationMinutes ?? undefined,
                startedAt: editingSmartViewTodo.startedAt ?? undefined,
                parentId: editingSmartViewTodo.parentId ?? undefined,
                createdAt: editingSmartViewTodo.createdAt ?? 0,
                version: editingSmartViewTodo.version ?? undefined,
              }}
              canEdit={editingSmartViewTodo.canEdit !== false}
              timerNow={timerNow}
              onTimerTick={setTimerNow}
              onNotify={showToast}
              availableLists={editableLists}
              recoveredDraft={recoveredDrafts[editingSmartViewTodo.id] ?? null}
              onAutoSaveDraft={upsertActiveDraft}
              onDiscardDraft={() => clearRecoveredDraft(editingSmartViewTodo.id)}
              onBatchSave={(input) => void handleSmartViewBatchSave(input)}
              onClose={() => setEditingSmartViewTodo(null)}
            />
          </Suspense>
        )}

        <BatchSaveRunners submissions={pendingSubmissions} onSettled={handleSubmissionSettled} />
        <OptimisticCreateRunners
          submissions={pendingCreateSubmissions}
          onSettled={handleCreateSettled}
        />

        {isSubtaskCompletionSlowPending && (
          <output
            data-slow-pending="true"
            className="fixed bottom-16 left-1/2 -translate-x-1/2 z-40 px-3 py-1 rounded-lg text-xs font-medium text-amber-300 bg-slate-900/95 border border-amber-400/25 shadow-lg animate-pulse"
          >
            Saving…
          </output>
        )}

        {/* One-time display name offer outside Profile (Profile shows it inline). */}
        {isLoggedIn &&
          pendingNameSuggestion &&
          !isAnyModalOpen &&
          !subtaskPromptState &&
          !smartViewSubtaskPrompt &&
          !detailsTodo && (
            <output className="block fixed bottom-20 left-4 right-4 sm:left-auto sm:right-6 sm:w-80 z-40 rounded-xl border border-themeAccentRing/30 bg-slate-900/95 backdrop-blur p-3.5 shadow-2xl text-left">
              <p className="text-xs text-slate-200 leading-relaxed">
                Use <span className="font-semibold">&ldquo;{pendingNameSuggestion}&rdquo;</span> as
                your display name? It will be visible to people you share lists with.
              </p>
              <div className="mt-2.5 flex gap-2">
                <button
                  type="button"
                  onClick={() => acceptNameSuggestion(pendingNameSuggestion)}
                  className="text-[11px] font-semibold text-white bg-themeAccentFrom hover:bg-themeAccentTo rounded-md px-2.5 py-1 transition-colors cursor-pointer"
                >
                  Use this name
                </button>
                <button
                  type="button"
                  onClick={dismissNameSuggestion}
                  className="text-[11px] font-semibold text-slate-400 hover:text-slate-200 rounded-md px-2.5 py-1 border border-white/10 transition-colors cursor-pointer bg-transparent"
                >
                  No thanks
                </button>
              </div>
            </output>
          )}

        {syncStatusText && (
          <output
            data-testid="sync-status-pill"
            className="fixed bottom-4 left-4 z-40 pointer-events-none select-none rounded-full border border-white/10 bg-slate-900/90 px-3 py-1 text-xs font-medium text-slate-300 shadow-lg backdrop-blur"
          >
            {syncStatusText}
          </output>
        )}

        {/* Toast Notification */}
        <Toast message={toast.message} visible={toast.visible} actions={toast.actions} />
        <TodoPageNavigationGuard />
      </div>
    </GuestContext.Provider>
  );
}
