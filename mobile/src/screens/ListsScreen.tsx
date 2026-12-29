import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  View,
  Text,
  SectionList,
  TouchableOpacity,
  StyleSheet,
  TextInput,
  ScrollView,
  Platform,
  RefreshControl,
  ActivityIndicator,
  BackHandler,
  Switch,
} from 'react-native';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Haptics from 'expo-haptics';
import {
  FolderPlus,
  Trash2,
  Pencil,
  Share2,
  Pin,
  Search,
  X,
  History,
  List,
  ListTree,
  Archive,
  ArchiveRestore,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  BarChart3,
  CalendarClock,
  Bell,
  BellOff,
} from 'lucide-react-native';
import { OfflineQueueBanner } from '../components/OfflineQueueBanner';
import { showAppAlert } from '../utils/appAlert';
import { GlobalSearchResults } from '../components/GlobalSearchResults';
import { SmartViewPane } from '../components/SmartViewPane';
import { TimeInsightsPane } from '../components/TimeInsightsPane';
import { TaskModal } from '../components/TaskModal';
import { useSmartViews } from '../hooks/useSmartViews';
import {
  getPinnedWidgetConfig,
  setPinnedWidgetConfig,
  type PinnedWidgetConfig,
} from '../services/widgetPreferences';
import {
  DEFAULT_LISTS_SECTION_PREFERENCES,
  getListsSectionPreferences,
  getListsViewMode,
  setListsSectionPreferences,
  setListsViewMode,
  type ListsSectionPreferences,
  type ListsViewMode,
} from '../services/listViewPreferences';
import {
  clearDismissedArchivePromptForList,
  useArchivePreferences,
} from '../services/archivePreferences';
import { loadRecoveredDraftCountsByList } from '../services/recoveredDraftStorage';
import { syncPinnedList } from '../services/widgetSync';
import { useListMutations } from '../hooks/useListMutations';
import { isGoogleTasksActiveInCache, triggerGoogleTasksSync } from '../services/googleTasksSync';
import { useTaskSortPreferences } from '../hooks/useTaskSortPreferences';
import { callMobileApi } from '../api/callMobileApi';
import {
  TodoList,
  TodoItem,
  describeListActivityAction,
  isListSummaryCompleted,
  resolveTaskSortMode,
  PRESET_CATEGORIES,
  searchCrossList,
  type CategoryOption,
  type GlobalSearchTodo,
  type ListActivityEntry,
  type SmartViewKind,
  type SmartViewTask,
  API_ENDPOINTS,
} from '../shared';
import { useTheme } from '../context/ThemeContext';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { ListCardSkeleton } from '../components/SkeletonLoader';
import { ListRow } from '../components/ListRow';
import { EditListModal } from '../components/EditListModal';
import { MobileModal } from '../components/MobileModal';
import { ShareListModal } from '../components/ShareListModal';
import {
  typography,
  spacing,
  MIN_TOUCH_TARGET,
  getTabScreenBottomPadding,
  getSheetBottomPadding,
} from '../theme/theme';
import { getErrorMessage, triggerErrorHaptic } from '../utils/feedback';
import { confirmDiscardIfNeeded } from '../utils/confirmDiscard';
import { formatListRowMeta, buildListPreviewTasks } from '../utils/format';
import { buildCategorizedListName } from '../shared/mobile-ux';
import {
  canAddSmartTaskSubtask,
  canStartSmartTaskTimer,
  createSmartTaskSubtask,
  parseSmartTaskPriority,
  parseSmartTaskRecurrence,
} from '../utils/smartTaskEditorActions';

interface ListsScreenProps {
  activeListId: string;
  onSelectList: (id: string, options?: { stayOnListsTab?: boolean }) => void;
  onSelectTask?: (listId: string, taskId: string) => void;
  activeSmartView?: SmartViewKind | null;
  onSelectSmartView?: (kind: SmartViewKind | null) => void;
  activeTimeInsights?: boolean;
  onSelectTimeInsights?: (active: boolean) => void;
  isTwoPane?: boolean;
  hasActiveTimer?: boolean;
  /** Set when the Pinned List widget's switch button opened the app to choose its list. */
  pickPinnedListRequestId?: number | null;
  /** Called once the request is picked up, so a later visit to the tab doesn't reopen it. */
  onPickPinnedListHandled?: () => void;
  /** One-shot request from `synx://search?q=...` deep link. */
  searchQueryRequest?: { id: number; query: string } | null;
  onSearchQueryRequestHandled?: () => void;
  /** One-shot request from `synx://lists?action=newList` deep link. */
  newListRequestId?: number | null;
  onNewListRequestHandled?: () => void;
  /** One-shot request from `synx://lists?archived=true` deep link. */
  showArchivedRequestId?: number | null;
  onShowArchivedRequestHandled?: () => void;
}

interface ListsScreenSection {
  key: 'mine' | 'shared' | 'archived';
  prefKey: keyof ListsSectionPreferences;
  title: string;
  data: TodoList[];
  totalCount: number;
  shared: boolean;
  archived: boolean;
  expanded: boolean;
}

export const ListsScreen: React.FC<ListsScreenProps> = ({
  activeListId,
  onSelectList,
  onSelectTask,
  activeSmartView: controlledSmartView,
  onSelectSmartView,
  activeTimeInsights: controlledTimeInsights,
  onSelectTimeInsights,
  isTwoPane = false,
  hasActiveTimer: propHasActiveTimer,
  pickPinnedListRequestId,
  onPickPinnedListHandled,
  searchQueryRequest,
  onSearchQueryRequestHandled,
  newListRequestId,
  onNewListRequestHandled,
  showArchivedRequestId,
  onShowArchivedRequestHandled,
}) => {
  const { theme, hapticsEnabled } = useTheme();
  const { user } = useAuth();
  const { showError, showSuccess } = useToast();
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();

  const [viewMode, setViewMode] = useState<ListsViewMode>('simple');
  const [actionSheetList, setActionSheetList] = useState<TodoList | null>(null);
  const [modalVisible, setModalVisible] = useState(false);
  const [editingList, setEditingList] = useState<TodoList | null>(null);
  const [sharingList, setSharingList] = useState<TodoList | null>(null);
  const [activityList, setActivityList] = useState<TodoList | null>(null);
  const [activityEntries, setActivityEntries] = useState<ListActivityEntry[]>([]);
  const [activityLoading, setActivityLoading] = useState(false);
  const [activityHasMore, setActivityHasMore] = useState(false);
  const [activityError, setActivityError] = useState(false);
  const [pinnedConfig, setPinnedConfig] = useState<PinnedWidgetConfig | null>(null);
  const [sectionPrefsState, setSectionPrefsState] = useState<{
    userId: string | undefined;
    prefs: ListsSectionPreferences;
    dirty: boolean;
  }>({
    userId: user?.userId,
    prefs: DEFAULT_LISTS_SECTION_PREFERENCES,
    dirty: false,
  });

  if (sectionPrefsState.userId !== user?.userId) {
    setSectionPrefsState({
      userId: user?.userId,
      prefs: DEFAULT_LISTS_SECTION_PREFERENCES,
      dirty: false,
    });
  }
  const sectionPrefs = sectionPrefsState.prefs;

  useEffect(() => {
    let cancelled = false;
    void getPinnedWidgetConfig(user?.userId).then((cfg) => {
      if (!cancelled) setPinnedConfig(cfg);
    });
    void getListsViewMode().then((mode) => {
      if (!cancelled) setViewMode(mode);
    });
    void getListsSectionPreferences(user?.userId).then((prefs) => {
      if (!cancelled) {
        setSectionPrefsState((prev) =>
          prev.userId === user?.userId && !prev.dirty ? { ...prev, prefs } : prev,
        );
      }
    });
    return () => {
      cancelled = true;
    };
  }, [user?.userId]);

  // Choosing the Pinned List widget's list (from the widget's switch button): tapping a
  // list then shows it on the widget instead of opening it. Started during render
  // (React's "adjust state when a prop changes" pattern), then the parent is told in an
  // effect that the request was used up.
  const [pickingPinnedList, setPickingPinnedList] = useState(false);
  const [handledPickRequestId, setHandledPickRequestId] = useState<number | null>(null);
  if (pickPinnedListRequestId && pickPinnedListRequestId !== handledPickRequestId) {
    setHandledPickRequestId(pickPinnedListRequestId);
    setPickingPinnedList(true);
  }
  useEffect(() => {
    if (handledPickRequestId === null) return;
    // Re-read the widget's setting so the PINNED badge and its view are current.
    void getPinnedWidgetConfig(user?.userId).then(setPinnedConfig);
    onPickPinnedListHandled?.();
  }, [handledPickRequestId, onPickPinnedListHandled, user?.userId]);

  const [handledNewListRequestId, setHandledNewListRequestId] = useState<number | null>(null);
  if (newListRequestId && newListRequestId !== handledNewListRequestId) {
    setHandledNewListRequestId(newListRequestId);
    setModalVisible(true);
  }
  useEffect(() => {
    if (handledNewListRequestId !== null) onNewListRequestHandled?.();
  }, [handledNewListRequestId, onNewListRequestHandled]);

  const [handledShowArchivedRequestId, setHandledShowArchivedRequestId] = useState<number | null>(
    null,
  );
  if (showArchivedRequestId && showArchivedRequestId !== handledShowArchivedRequestId) {
    setHandledShowArchivedRequestId(showArchivedRequestId);
    setSectionPrefsState((prev) => ({
      ...prev,
      dirty: true,
      prefs: { ...prev.prefs, archivedListsExpanded: true },
    }));
  }
  useEffect(() => {
    if (handledShowArchivedRequestId !== null) onShowArchivedRequestHandled?.();
  }, [handledShowArchivedRequestId, onShowArchivedRequestHandled]);

  const [newListName, setNewListName] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<CategoryOption | null>(null);
  const [newIsWishlist, setNewIsWishlist] = useState(false);
  const [newHideClaims, setNewHideClaims] = useState(true);
  const [customCategoryText, setCustomCategoryText] = useState('');

  const taskSortPrefs = useTaskSortPreferences();

  const { archiveSuggestionsEnabled } = useArchivePreferences();
  const [searchQuery, setSearchQuery] = useState('');
  const [handledSearchRequestId, setHandledSearchRequestId] = useState<number | null>(null);
  if (searchQueryRequest && searchQueryRequest.id !== handledSearchRequestId) {
    setHandledSearchRequestId(searchQueryRequest.id);
    setSearchQuery(searchQueryRequest.query);
  }
  useEffect(() => {
    if (handledSearchRequestId !== null) onSearchQueryRequestHandled?.();
  }, [handledSearchRequestId, onSearchQueryRequestHandled]);
  const [localSmartView, setLocalSmartView] = useState<SmartViewKind | null>(null);
  const [editingSmartTask, setEditingSmartTask] = useState<SmartViewTask | null>(null);
  const [creatingSmartSubtaskForParent, setCreatingSmartSubtaskForParent] =
    useState<SmartViewTask | null>(null);
  const smartEditorMountedRef = React.useRef(true);
  useEffect(() => {
    smartEditorMountedRef.current = true;
    return () => {
      smartEditorMountedRef.current = false;
    };
  }, []);
  const [localTimeInsights, setLocalTimeInsights] = useState(false);
  const isControlledTimeInsights = onSelectTimeInsights !== undefined;
  const activeTimeInsights = isControlledTimeInsights
    ? Boolean(controlledTimeInsights)
    : localTimeInsights;
  const setTimeInsights = (active: boolean) => {
    if (onSelectTimeInsights) {
      onSelectTimeInsights(active);
    } else {
      setLocalTimeInsights(active);
    }
  };
  const isControlledSmartView = onSelectSmartView !== undefined;
  const activeSmartView = isControlledSmartView ? (controlledSmartView ?? null) : localSmartView;
  const setSmartView = (kind: SmartViewKind | null) => {
    if (kind !== null) {
      setTimeInsights(false);
    }
    if (onSelectSmartView) {
      onSelectSmartView(kind);
    } else {
      setLocalSmartView(kind);
    }
  };

  useEffect(() => {
    if (
      searchQuery.length === 0 ||
      activeSmartView !== null ||
      activeTimeInsights ||
      typeof BackHandler?.addEventListener !== 'function'
    ) {
      return undefined;
    }
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      setSearchQuery('');
      return true;
    });
    return () => sub.remove();
  }, [searchQuery.length, activeSmartView, activeTimeInsights]);

  const [isManualRefreshing, setIsManualRefreshing] = useState(false);
  const {
    data: lists,
    isLoading,
    refetch,
    isError,
    error,
  } = useQuery({
    queryKey: ['lists', 'all'],
    queryFn: async () => {
      const res = await callMobileApi<{ lists: TodoList[] }>(API_ENDPOINTS.lists.listAll());
      return res.data.lists;
    },
  });

  const { data: archivedListsData = [], refetch: refetchArchivedLists } = useQuery({
    queryKey: ['lists', 'archived'],
    queryFn: async () => {
      const res = await callMobileApi<{ lists: TodoList[] }>(
        API_ENDPOINTS.lists.listAll({ archivedOnly: true }),
      );
      return res.data.lists;
    },
  });

  const [draftCountsByList, setDraftCountsByList] = useState<Record<string, number>>({});

  useEffect(() => {
    let cancelled = false;
    const allowedIds = new Set([...(lists ?? []), ...archivedListsData].map((l) => l.id));
    const hasLoadedLists = lists !== undefined || archivedListsData.length > 0;
    loadRecoveredDraftCountsByList({ userId: user?.userId })
      .then((counts) => {
        if (cancelled) return;
        if (!hasLoadedLists) {
          setDraftCountsByList(counts);
          return;
        }
        const next: Record<string, number> = {};
        for (const [id, count] of Object.entries(counts)) {
          if (allowedIds.has(id)) next[id] = count;
        }
        setDraftCountsByList(next);
      })
      .catch(() => {
        if (!cancelled) {
          setDraftCountsByList({});
        }
      });
    return () => {
      cancelled = true;
    };
  }, [user?.userId, lists, archivedListsData]);

  const ownedLists = useMemo(() => (lists || []).filter((l) => l.isOwner !== false), [lists]);
  const sharedLists = useMemo(() => (lists || []).filter((l) => l.isOwner === false), [lists]);
  const completedActiveLists = useMemo(
    () => (lists || []).filter((l) => !l.isArchived && isListSummaryCompleted(l)),
    [lists],
  );
  const totalOwnedCount = useMemo(
    () => ownedLists.length + archivedListsData.filter((l) => l.isOwner !== false).length,
    [ownedLists, archivedListsData],
  );

  const toggleSectionPref = (key: keyof ListsSectionPreferences) => {
    const nextPrefs: ListsSectionPreferences = {
      ...sectionPrefs,
      [key]: !sectionPrefs[key],
    };
    setSectionPrefsState({
      userId: user?.userId,
      prefs: nextPrefs,
      dirty: true,
    });
    void setListsSectionPreferences(nextPrefs, user?.userId);
  };

  const listSections = useMemo<ListsScreenSection[]>(
    () => [
      {
        key: 'mine',
        prefKey: 'myListsExpanded',
        title: `My lists (${ownedLists.length})`,
        data: sectionPrefs.myListsExpanded ? ownedLists : [],
        totalCount: ownedLists.length,
        shared: false,
        archived: false,
        expanded: sectionPrefs.myListsExpanded,
      },
      {
        key: 'shared',
        prefKey: 'sharedListsExpanded',
        title: `Shared with me (${sharedLists.length})`,
        data: sectionPrefs.sharedListsExpanded ? sharedLists : [],
        totalCount: sharedLists.length,
        shared: true,
        archived: false,
        expanded: sectionPrefs.sharedListsExpanded,
      },
      ...(!pickingPinnedList && archivedListsData.length > 0
        ? [
            {
              key: 'archived' as const,
              prefKey: 'archivedListsExpanded' as const,
              title: `Archived (${archivedListsData.length})`,
              data: sectionPrefs.archivedListsExpanded ? archivedListsData : [],
              totalCount: archivedListsData.length,
              shared: false,
              archived: true,
              expanded: sectionPrefs.archivedListsExpanded,
            },
          ]
        : []),
    ],
    [ownedLists, sharedLists, pickingPinnedList, archivedListsData, sectionPrefs],
  );

  const { data: activeListTodos, refetch: refetchPreview } = useQuery({
    queryKey: ['active_list_todos_preview', activeListId],
    queryFn: async () => {
      if (!activeListId) return [];
      const res = await callMobileApi<{ todos: TodoItem[] }>(
        API_ENDPOINTS.todos.list(activeListId),
      );
      return res.data.todos;
    },
    enabled: !!activeListId,
  });

  const activeListSortMode = resolveTaskSortMode(
    taskSortPrefs.appDefault,
    taskSortPrefs.overrides[activeListId],
  );

  const activeListPreview = useMemo(() => {
    if (!activeListTodos) return null;
    return buildListPreviewTasks(activeListTodos, activeListSortMode);
  }, [activeListTodos, activeListSortMode]);

  useEffect(() => {
    void refetch();
    if (activeListId) {
      void refetchPreview();
    }
  }, [activeListId, refetch, refetchPreview]);

  const {
    sourceTodos: smartViewSourceTodos,
    isLoading: allTodosLoading,
    refetchAllTodos,
    nowMs: smartViewNowMs,
    timeZone: smartViewTimeZone,
    counts: smartViewCounts,
    groups: smartViewGroups,
    subtasksByParentId,
    toggleComplete: toggleSmartComplete,
    toggleTimer: toggleSmartTimer,
    saveEditedTask: saveSmartEditedTask,
    rescheduleOverdue: rescheduleSmartOverdue,
    isReschedulingOverdue,
    quickScheduleTask,
    quickSchedulingIds,
  } = useSmartViews({ fallbackLists: lists });

  const hasActiveTimer = useMemo(
    () =>
      propHasActiveTimer ?? smartViewSourceTodos.some((t) => t.startedAt != null && !t.completed),
    [propHasActiveTimer, smartViewSourceTodos],
  );

  const availableSmartViewLists = useMemo(
    () =>
      (lists ?? [])
        .filter(
          (l) =>
            !l.archivedAt &&
            !l.isArchived &&
            (l.ownerId === user?.userId || l.shareMode === 'public_edit'),
        )
        .map((l) => ({ id: l.id, name: l.name })),
    [lists, user?.userId],
  );

  const searchableTodos: GlobalSearchTodo[] = useMemo(
    () =>
      smartViewSourceTodos.map((t) => ({
        id: t.id,
        listId: t.listId,
        listName: t.listName,
        text: t.text,
        completed: t.completed,
        priority: t.priority,
        parentId: t.parentId,
        reminderAt: t.reminderAt,
        canEdit: t.canEdit,
        isOwner: t.isOwner,
        shareMode: t.shareMode,
      })),
    [smartViewSourceTodos],
  );

  const globalSearchResults = useMemo(
    () =>
      searchCrossList({
        lists: (lists ?? []).filter((l) => !l.isArchived).map((l) => ({ id: l.id, name: l.name })),
        todos: searchableTodos,
        query: searchQuery,
      }),
    [lists, searchableTodos, searchQuery],
  );

  const handleRefresh = async () => {
    setIsManualRefreshing(true);
    try {
      if (isGoogleTasksActiveInCache(queryClient, user?.userId)) {
        triggerGoogleTasksSync({ force: true });
      }
      const promises: Promise<unknown>[] = [refetch(), refetchArchivedLists()];
      if (user?.userId) {
        promises.push(refetchAllTodos());
      }
      if (activeListId) {
        promises.push(refetchPreview());
      }
      await Promise.all(promises);
    } finally {
      setIsManualRefreshing(false);
    }
  };

  const triggerImpactHaptic = () => {
    if (hapticsEnabled && Platform.OS !== 'web') {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    }
  };

  /** Shows a list on the Pinned List widget and updates the widget right away. */
  const pinListToWidget = async (item: TodoList, mode: PinnedWidgetConfig['mode']) => {
    const newConfig: PinnedWidgetConfig = { mode, listId: item.id };
    await setPinnedWidgetConfig(newConfig, user?.userId);
    setPinnedConfig(newConfig);
    await syncPinnedList(item.id, item, undefined, queryClient);
  };

  const pickPinnedList = async (item: TodoList) => {
    triggerImpactHaptic();
    setPickingPinnedList(false);
    // Keep the widget's current view (list or Up Next) and change only its list.
    await pinListToWidget(item, pinnedConfig?.mode ?? 'list');
    showSuccess(`Widget now shows "${item.name}"`);
  };

  const onMutationError = (e: unknown, fallback: string) => {
    triggerErrorHaptic(hapticsEnabled);
    showError(getErrorMessage(e, fallback));
  };

  const previousActiveOnArchiveRef = useRef<string | null>(null);
  const previousActiveOnDeleteRef = useRef<string | null>(null);
  const previousActiveOnRemoveSharedRef = useRef<string | null>(null);

  const createListMutation = useMutation({
    mutationFn: async ({
      name,
      category,
      isWishlist,
      hideClaimsFromOwner,
    }: {
      name: string;
      category?: string | null;
      isWishlist?: boolean;
      hideClaimsFromOwner?: boolean;
    }) => {
      const payload: Record<string, unknown> = { name, category };
      if (isWishlist) {
        payload.isWishlist = true;
        payload.hideClaimsFromOwner = hideClaimsFromOwner ?? true;
      }
      const res = await callMobileApi<{ list: TodoList }>(API_ENDPOINTS.lists.create(), payload);
      return res.data.list;
    },
    onMutate: () => {
      triggerImpactHaptic();
    },
    onSuccess: (newList) => {
      queryClient.setQueryData<TodoList[]>(['lists', 'all'], (old) =>
        old ? [...old, newList] : [newList],
      );
      void queryClient.invalidateQueries({ queryKey: ['lists'] });
      onSelectList(newList.id);
      setNewListName('');
      setCustomCategoryText('');
      setNewIsWishlist(false);
      setNewHideClaims(true);
      setModalVisible(false);
    },
    onError: (e) => onMutationError(e, "Couldn't create list"),
  });

  const {
    archiveListMutation,
    unarchiveListMutation,
    deleteListMutation,
    removeSharedMutation,
    setSharedNotificationsMutedMutation,
  } = useListMutations({
    onArchiveOptimistic: (archivedId, remainingActive) => {
      if (archivedId === activeListId) {
        previousActiveOnArchiveRef.current = activeListId;
        const nextOwned = remainingActive.find((l) => l.isOwner !== false);
        const nextActiveId = nextOwned?.id ?? remainingActive[0]?.id ?? null;
        if (nextActiveId) {
          onSelectList(nextActiveId, { stayOnListsTab: true });
        }
      }
    },
    onArchiveSuccess: (archivedId) => {
      if (previousActiveOnArchiveRef.current === archivedId) {
        previousActiveOnArchiveRef.current = null;
      }
      if (pinnedConfig?.listId === archivedId) {
        setPinnedWidgetConfig(null, user?.userId).catch(() => {});
        setPinnedConfig(null);
        syncPinnedList(null).catch(() => {});
      }
      void clearDismissedArchivePromptForList(archivedId);
      showSuccess('List archived');
    },
    onArchiveErrorRollback: (archivedId) => {
      if (previousActiveOnArchiveRef.current === archivedId) {
        onSelectList(archivedId, { stayOnListsTab: true });
        previousActiveOnArchiveRef.current = null;
      }
    },
    onUnarchiveSuccess: () => {
      showSuccess('List unarchived');
    },
    onDeleteOptimistic: (deletedId, remainingActive, deletesDirectly) => {
      if (deletesDirectly && deletedId === activeListId && remainingActive.length > 0) {
        previousActiveOnDeleteRef.current = activeListId;
        onSelectList(remainingActive[0].id, { stayOnListsTab: true });
      }
    },
    onDeleteSuccess: (result) => {
      if (previousActiveOnDeleteRef.current === result.id) {
        previousActiveOnDeleteRef.current = null;
      }
      if (result.pendingApproval) {
        showSuccess(result.message || 'Delete request sent. The list owner must approve it.');
        return;
      }
      if (pinnedConfig?.listId === result.id) {
        setPinnedWidgetConfig(null, user?.userId).catch(() => {});
        setPinnedConfig(null);
        syncPinnedList(null).catch(() => {});
      }
    },
    onDeleteErrorRollback: (deletedId) => {
      if (previousActiveOnDeleteRef.current === deletedId) {
        onSelectList(deletedId, { stayOnListsTab: true });
        previousActiveOnDeleteRef.current = null;
      }
    },
    onRemoveSharedOptimistic: (removedId, remainingActive) => {
      if (removedId === activeListId) {
        const nextOwned = remainingActive.find((l) => l.isOwner !== false);
        if (nextOwned) {
          previousActiveOnRemoveSharedRef.current = activeListId;
          onSelectList(nextOwned.id, { stayOnListsTab: true });
        }
      }
    },
    onRemoveSharedSuccess: (removedId) => {
      if (previousActiveOnRemoveSharedRef.current === removedId) {
        previousActiveOnRemoveSharedRef.current = null;
      }
      if (pinnedConfig?.listId === removedId) {
        setPinnedWidgetConfig(null, user?.userId).catch(() => {});
        setPinnedConfig(null);
        syncPinnedList(null).catch(() => {});
      }
      showSuccess('Removed from Shared with me');
    },
    onRemoveSharedErrorRollback: (removedId) => {
      if (previousActiveOnRemoveSharedRef.current === removedId) {
        onSelectList(removedId, { stayOnListsTab: true });
        previousActiveOnRemoveSharedRef.current = null;
      }
    },
  });

  const handleCreateList = () => {
    if (!newListName.trim() || createListMutation.isPending) return;
    const categoryName = selectedCategory
      ? selectedCategory.name === 'Custom'
        ? customCategoryText.trim() || 'Custom'
        : selectedCategory.name
      : null;
    const fullName = selectedCategory
      ? buildCategorizedListName(selectedCategory.emoji, selectedCategory.name, newListName)
      : newListName.trim();
    createListMutation.mutate({
      name: fullName,
      category: categoryName ?? undefined,
      ...(newIsWishlist ? { isWishlist: true, hideClaimsFromOwner: newHideClaims } : {}),
    });
  };

  const openEditModal = (list: TodoList) => {
    triggerImpactHaptic();
    setEditingList(list);
  };

  const handleDeleteList = (list: TodoList) => {
    triggerImpactHaptic();
    const isListOwner = list.isOwner !== false;
    const title = isListOwner ? 'Delete List' : 'Request list deletion?';
    const message = isListOwner
      ? `Are you sure you want to delete "${list.name}" and all its tasks?`
      : `Ask the owner to delete "${list.name}"? They'll need to approve before the list is removed.`;
    showAppAlert(title, message, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: isListOwner ? 'Delete' : 'Send request',
        style: 'destructive',
        onPress: () => deleteListMutation.mutate({ id: list.id, deletesDirectly: isListOwner }),
      },
    ]);
  };

  const openActivity = (list: TodoList) => {
    triggerImpactHaptic();
    setActivityList(list);
    setActivityEntries([]);
    setActivityHasMore(false);
    setActivityError(false);
    void loadActivity(list.id, null, true);
  };

  const loadActivity = async (listId: string, before: number | null, replace: boolean) => {
    setActivityLoading(true);
    setActivityError(false);
    try {
      const params = new URLSearchParams({ limit: '50' });
      if (before != null) params.set('before', String(before));
      const res = await callMobileApi<{ entries?: ListActivityEntry[] }>(
        API_ENDPOINTS.lists.activity(listId, params),
      );
      const entries = res.data.entries ?? [];
      setActivityEntries((prev) => {
        if (replace) return entries;
        const seen = new Set(prev.map((e) => e.id));
        return [...prev, ...entries.filter((e) => !seen.has(e.id))];
      });
      setActivityHasMore(entries.length >= 50);
    } catch {
      setActivityError(true);
    }
    setActivityLoading(false);
  };

  const closeActivity = () => {
    setActivityList(null);
    setActivityEntries([]);
    setActivityHasMore(false);
    setActivityError(false);
  };

  const isCreateListDirty =
    newListName.trim() !== '' ||
    selectedCategory !== null ||
    customCategoryText.trim() !== '' ||
    newIsWishlist;

  const closeCreateList = () => {
    setNewListName('');
    setCustomCategoryText('');
    setSelectedCategory(null);
    setNewIsWishlist(false);
    setNewHideClaims(true);
    setModalVisible(false);
  };

  const requestCloseCreateList = () => {
    if (createListMutation.isPending) return;
    confirmDiscardIfNeeded(isCreateListDirty, closeCreateList);
  };

  const sheetOverlay = (children: React.ReactNode, onClose: () => void) => (
    <MobileModal
      visible
      onRequestClose={onClose}
      contentStyle={[
        styles.sheetContent,
        {
          backgroundColor: theme.surface,
          borderColor: theme.cardBorder,
          paddingBottom: getSheetBottomPadding(insets.bottom, spacing.lg),
        },
      ]}
    >
      {children}
    </MobileModal>
  );

  return (
    <View style={[styles.container, { backgroundColor: theme.bg }]}>
      <View style={styles.header}>
        <View style={styles.headerTextGroup}>
          <Text
            style={[styles.headerTitle, { color: theme.textPrimary }]}
            maxFontSizeMultiplier={1.35}
          >
            Lists
          </Text>
          <Text
            style={[styles.headerSubtitle, { color: theme.textMuted }]}
            maxFontSizeMultiplier={1.3}
          >
            Your lists and lists shared with you
          </Text>
        </View>

        <View style={styles.headerControls}>
          <TouchableOpacity
            style={[
              styles.viewModeToggle,
              {
                backgroundColor: theme.inputBg,
                borderColor: theme.inputBorder,
              },
            ]}
            onPress={() => {
              triggerImpactHaptic();
              const nextMode: ListsViewMode = viewMode === 'simple' ? 'details' : 'simple';
              setViewMode(nextMode);
              void setListsViewMode(nextMode);
            }}
            accessibilityRole="button"
            accessibilityLabel={
              viewMode === 'details'
                ? 'Switch to simple list view'
                : 'Switch to details view with task preview'
            }
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          >
            {viewMode === 'details' ? (
              <ListTree size={16} color={theme.accent} />
            ) : (
              <List size={16} color={theme.textSecondary} />
            )}
            <Text
              style={[
                styles.viewModeText,
                { color: viewMode === 'details' ? theme.accent : theme.textSecondary },
              ]}
            >
              {viewMode === 'details' ? 'Details' : 'Simple'}
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.createListHeaderBtn, { backgroundColor: theme.accent }]}
            onPress={() => {
              triggerImpactHaptic();
              setModalVisible(true);
            }}
            accessibilityRole="button"
            accessibilityLabel="Create list"
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          >
            <FolderPlus size={16} color="#FFFFFF" />
            <Text style={styles.createListHeaderText}>New</Text>
          </TouchableOpacity>
        </View>
      </View>

      <OfflineQueueBanner />

      {!isTwoPane && activeTimeInsights ? (
        <TimeInsightsPane
          onBack={() => setTimeInsights(false)}
          onSelectList={(listId) => {
            setTimeInsights(false);
            onSelectList(listId);
          }}
        />
      ) : !isTwoPane && activeSmartView ? (
        <>
          <SmartViewPane
            kind={activeSmartView}
            tasks={smartViewGroups[activeSmartView]}
            subtasksByParentId={subtasksByParentId}
            isLoading={allTodosLoading}
            nowMs={smartViewNowMs}
            timeZone={smartViewTimeZone}
            onBack={() => setSmartView(null)}
            onSelectList={(listId) => {
              setSmartView(null);
              onSelectList(listId);
            }}
            onToggleComplete={(task) => void toggleSmartComplete(task)}
            onEditTask={(task) => setEditingSmartTask(task)}
            onToggleTimer={(task) => void toggleSmartTimer(task)}
            onRescheduleOverdue={(target) => void rescheduleSmartOverdue(target)}
            isReschedulingOverdue={isReschedulingOverdue}
            onQuickSchedule={(task, target) => void quickScheduleTask(task, target)}
            quickSchedulingIds={quickSchedulingIds}
            availableLists={availableSmartViewLists}
            hasActiveTimer={hasActiveTimer}
          />
          <TaskModal
            visible={!!editingSmartTask}
            isEditing
            isSubtask={Boolean(editingSmartTask?.parentId)}
            taskId={editingSmartTask?.id}
            currentListId={editingSmartTask?.listId}
            availableLists={availableSmartViewLists}
            initialText={editingSmartTask?.text}
            initialPriority={parseSmartTaskPriority(editingSmartTask?.priority)}
            initialRecurrence={parseSmartTaskRecurrence(editingSmartTask?.recurrence)}
            initialDurationMinutes={editingSmartTask?.durationMinutes ?? null}
            initialReminderAt={editingSmartTask?.reminderAt ?? undefined}
            isCompleted={Boolean(editingSmartTask?.completed)}
            isTimerRunning={editingSmartTask?.startedAt != null}
            onStartTimer={
              editingSmartTask && canStartSmartTaskTimer(editingSmartTask)
                ? () => {
                    const target = editingSmartTask;
                    void toggleSmartTimer(target);
                    setEditingSmartTask({ ...target, startedAt: Date.now() });
                  }
                : undefined
            }
            onAddSubtask={
              editingSmartTask && canAddSmartTaskSubtask(editingSmartTask)
                ? () => {
                    const parent = editingSmartTask;
                    setTimeout(() => {
                      if (!smartEditorMountedRef.current) return;
                      setCreatingSmartSubtaskForParent(parent);
                    }, 120);
                  }
                : undefined
            }
            onClose={() => setEditingSmartTask(null)}
            onSave={async (updated, editMeta) => {
              if (!editingSmartTask) return;
              const payload = editMeta ? { ...editMeta.payload } : { ...updated };
              await saveSmartEditedTask(editingSmartTask, payload);
            }}
          />
          <TaskModal
            visible={Boolean(creatingSmartSubtaskForParent)}
            isSubtask
            parentTaskTitle={creatingSmartSubtaskForParent?.text}
            currentListId={creatingSmartSubtaskForParent?.listId}
            availableLists={availableSmartViewLists}
            onClose={() => setCreatingSmartSubtaskForParent(null)}
            onSave={async (draft) => {
              if (!creatingSmartSubtaskForParent) return;
              await createSmartTaskSubtask(queryClient, creatingSmartSubtaskForParent, draft);
              showSuccess('Subtask added');
            }}
          />
        </>
      ) : (
        <>
          <View
            style={[
              styles.searchBar,
              { backgroundColor: theme.inputBg, borderColor: theme.inputBorder },
            ]}
          >
            <Search size={16} color={theme.inputPlaceholder} />
            <TextInput
              style={[styles.searchInput, { color: theme.textPrimary }]}
              placeholder="Search tasks & lists..."
              placeholderTextColor={theme.inputPlaceholder}
              value={searchQuery}
              onChangeText={setSearchQuery}
              accessibilityLabel="Search tasks and lists"
              testID="lists-global-search-input"
            />
            {searchQuery.length > 0 ? (
              <TouchableOpacity
                onPress={() => setSearchQuery('')}
                accessibilityRole="button"
                accessibilityLabel="Clear search"
                testID="lists-global-search-clear"
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              >
                <X size={16} color={theme.textMuted} />
              </TouchableOpacity>
            ) : null}
          </View>

          {pickingPinnedList ? (
            <View
              style={[
                styles.pickBanner,
                { backgroundColor: theme.accentLight, borderColor: theme.accent },
              ]}
              accessibilityRole="summary"
            >
              <Pin size={16} color={theme.accent} fill={theme.accent} />
              <Text
                style={[styles.pickBannerText, { color: theme.textPrimary }]}
                maxFontSizeMultiplier={1.3}
              >
                Tap a list to show it on your Pinned List widget
              </Text>
              <TouchableOpacity
                onPress={() => setPickingPinnedList(false)}
                accessibilityRole="button"
                accessibilityLabel="Cancel choosing a widget list"
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              >
                <Text style={[styles.pickBannerCancel, { color: theme.accent }]}>Cancel</Text>
              </TouchableOpacity>
            </View>
          ) : null}

          {archiveSuggestionsEnabled && !pickingPinnedList && completedActiveLists.length > 0 ? (
            <View
              style={[
                styles.completedSuggestionsCard,
                { backgroundColor: theme.badgeSuccessBg, borderColor: theme.badgeSuccessBorder },
              ]}
              accessibilityRole="summary"
            >
              <View style={styles.completedSuggestionsHeader}>
                <Archive size={15} color={theme.badgeSuccessFg} />
                <Text
                  style={[styles.completedSuggestionsTitle, { color: theme.badgeSuccessFg }]}
                  maxFontSizeMultiplier={1.25}
                >
                  Completed lists ready to archive
                </Text>
              </View>
              {completedActiveLists.map((completedList) => (
                <View key={completedList.id} style={styles.completedSuggestionRow}>
                  <Text
                    style={[styles.completedSuggestionName, { color: theme.textPrimary }]}
                    numberOfLines={1}
                    maxFontSizeMultiplier={1.25}
                  >
                    {completedList.name}
                  </Text>
                  <TouchableOpacity
                    style={[styles.completedSuggestionBtn, { backgroundColor: theme.accent }]}
                    onPress={() => archiveListMutation.mutate(completedList.id)}
                    disabled={archiveListMutation.isPending}
                    accessibilityRole="button"
                    accessibilityLabel={`Archive ${completedList.name}`}
                  >
                    <Text style={styles.completedSuggestionBtnText}>Archive</Text>
                  </TouchableOpacity>
                </View>
              ))}
            </View>
          ) : null}

          {isLoading ? (
            <View style={{ gap: 8 }}>
              <ListCardSkeleton />
              <ListCardSkeleton />
              <ListCardSkeleton />
              <ListCardSkeleton />
              <ListCardSkeleton />
            </View>
          ) : isError && !lists ? (
            <View style={styles.errorBox}>
              <Text style={[styles.errorTitle, { color: theme.textPrimary }]}>
                Couldn&apos;t load lists
              </Text>
              <Text style={[styles.errorBody, { color: theme.textMuted }]}>
                {getErrorMessage(error, 'Check your connection and try again.')}
              </Text>
              <TouchableOpacity
                style={[styles.retryBtn, { backgroundColor: theme.accent }]}
                onPress={() => refetch()}
                accessibilityRole="button"
                accessibilityLabel="Retry"
              >
                <Text style={styles.retryText}>Retry</Text>
              </TouchableOpacity>
            </View>
          ) : searchQuery.trim().length > 0 ? (
            <GlobalSearchResults
              query={searchQuery}
              results={globalSearchResults}
              isLoading={allTodosLoading}
              onSelectList={(list) => {
                setSearchQuery('');
                onSelectList(list.id);
              }}
              onSelectTask={(todo) => {
                setSearchQuery('');
                if (onSelectTask) {
                  onSelectTask(todo.listId, todo.id);
                } else {
                  onSelectList(todo.listId);
                }
              }}
            />
          ) : (
            <SectionList
              sections={listSections}
              keyExtractor={(item) => item.id}
              contentContainerStyle={{ paddingBottom: getTabScreenBottomPadding(insets.bottom) }}
              stickySectionHeadersEnabled={false}
              ListHeaderComponent={
                <View
                  style={[
                    styles.menuCard,
                    { backgroundColor: theme.cardBg, borderColor: theme.cardBorder },
                  ]}
                  testID="lists-menu-card"
                >
                  <TouchableOpacity
                    testID="lists-insights-row"
                    style={[
                      styles.menuRow,
                      activeTimeInsights && { backgroundColor: theme.accentLight },
                    ]}
                    onPress={() => {
                      triggerImpactHaptic();
                      if (!activeTimeInsights) {
                        setSmartView(null);
                      }
                      setTimeInsights(!activeTimeInsights);
                    }}
                    accessibilityRole="button"
                    accessibilityLabel="Time Insights"
                    accessibilityState={{ selected: activeTimeInsights }}
                  >
                    <View
                      style={[
                        styles.menuIconWrap,
                        {
                          backgroundColor: activeTimeInsights ? theme.accent : theme.accentLight,
                        },
                      ]}
                    >
                      <BarChart3 size={18} color={activeTimeInsights ? '#FFFFFF' : theme.accent} />
                    </View>
                    <View style={styles.menuRowBody}>
                      <Text
                        style={[
                          styles.menuRowTitle,
                          {
                            color: activeTimeInsights ? theme.accent : theme.textPrimary,
                          },
                        ]}
                        numberOfLines={1}
                        maxFontSizeMultiplier={1.25}
                      >
                        Insights
                      </Text>
                      <Text
                        style={[styles.menuRowSummary, { color: theme.textMuted }]}
                        numberOfLines={1}
                        maxFontSizeMultiplier={1.2}
                      >
                        Focus time, streaks & accuracy
                      </Text>
                    </View>
                    <ChevronRight
                      size={18}
                      color={activeTimeInsights ? theme.accent : theme.textMuted}
                    />
                  </TouchableOpacity>

                  <View style={[styles.menuDivider, { backgroundColor: theme.cardBorder }]} />

                  <TouchableOpacity
                    testID="lists-smart-views-toggle"
                    style={styles.menuRow}
                    onPress={() => {
                      triggerImpactHaptic();
                      toggleSectionPref('smartViewsExpanded');
                    }}
                    accessibilityRole="button"
                    accessibilityLabel={`Smart Views, ${sectionPrefs.smartViewsExpanded ? 'expanded' : 'collapsed'}`}
                    accessibilityState={{ expanded: sectionPrefs.smartViewsExpanded }}
                  >
                    <View
                      style={[
                        styles.menuIconWrap,
                        {
                          backgroundColor: activeSmartView ? theme.accent : theme.accentLight,
                        },
                      ]}
                    >
                      <CalendarClock size={18} color={activeSmartView ? '#FFFFFF' : theme.accent} />
                    </View>
                    <View style={styles.menuRowBody}>
                      <Text
                        style={[
                          styles.menuRowTitle,
                          {
                            color: activeSmartView ? theme.accent : theme.textPrimary,
                          },
                        ]}
                        numberOfLines={1}
                        maxFontSizeMultiplier={1.25}
                      >
                        Smart Views
                      </Text>
                      <Text
                        style={[styles.menuRowSummary, { color: theme.textMuted }]}
                        numberOfLines={1}
                        maxFontSizeMultiplier={1.2}
                      >
                        Today, Overdue, Upcoming, Unscheduled
                      </Text>
                    </View>
                    {!sectionPrefs.smartViewsExpanded &&
                    (smartViewCounts.overdue > 0 || smartViewCounts.today > 0) ? (
                      <View style={styles.smartViewsBadges}>
                        {smartViewCounts.overdue > 0 ? (
                          <View
                            testID="lists-smart-views-badge-overdue"
                            style={[
                              styles.smartViewSummaryBadge,
                              {
                                backgroundColor: theme.danger + '1A',
                                borderColor: theme.danger + '55',
                              },
                            ]}
                          >
                            <Text
                              style={[styles.smartViewSummaryBadgeText, { color: theme.danger }]}
                              numberOfLines={1}
                              maxFontSizeMultiplier={1.2}
                            >
                              {smartViewCounts.overdue} overdue
                            </Text>
                          </View>
                        ) : null}
                        {smartViewCounts.today > 0 ? (
                          <View
                            testID="lists-smart-views-badge-today"
                            style={[
                              styles.smartViewSummaryBadge,
                              {
                                backgroundColor: theme.accentLight,
                                borderColor: theme.accent + '44',
                              },
                            ]}
                          >
                            <Text
                              style={[styles.smartViewSummaryBadgeText, { color: theme.accent }]}
                              numberOfLines={1}
                              maxFontSizeMultiplier={1.2}
                            >
                              {smartViewCounts.today} today
                            </Text>
                          </View>
                        ) : null}
                      </View>
                    ) : null}
                    {sectionPrefs.smartViewsExpanded ? (
                      <ChevronUp size={18} color={theme.textMuted} />
                    ) : (
                      <ChevronDown size={18} color={theme.textMuted} />
                    )}
                  </TouchableOpacity>

                  {sectionPrefs.smartViewsExpanded ? (
                    <View
                      testID="lists-smart-views-content"
                      style={[styles.smartViewsAccordionBody, { borderTopColor: theme.cardBorder }]}
                    >
                      <View style={styles.smartViewsGrid}>
                        {(
                          [
                            { kind: 'today', label: 'Today' },
                            { kind: 'overdue', label: 'Overdue' },
                            { kind: 'upcoming', label: 'Upcoming' },
                            { kind: 'unscheduled', label: 'Unscheduled' },
                          ] as const
                        ).map(({ kind, label }) => {
                          const count = smartViewCounts[kind];
                          const selected = activeSmartView === kind;
                          const isOverdueAlert = kind === 'overdue' && count > 0;
                          return (
                            <TouchableOpacity
                              key={kind}
                              testID={`smart-view-pill-${kind}`}
                              style={[
                                styles.smartViewPill,
                                {
                                  backgroundColor: selected
                                    ? theme.accent
                                    : isOverdueAlert
                                      ? theme.danger + '1A'
                                      : theme.inputBg,
                                  borderColor: selected
                                    ? theme.accent
                                    : isOverdueAlert
                                      ? theme.danger
                                      : theme.cardBorder,
                                },
                              ]}
                              onPress={() => {
                                triggerImpactHaptic();
                                setSmartView(selected ? null : kind);
                              }}
                              accessibilityRole="button"
                              accessibilityState={{ selected }}
                              accessibilityLabel={`${label} smart view, ${count} tasks`}
                            >
                              <Text
                                style={[
                                  styles.smartViewPillLabel,
                                  {
                                    color: selected
                                      ? '#FFFFFF'
                                      : isOverdueAlert
                                        ? theme.danger
                                        : theme.textPrimary,
                                  },
                                ]}
                                numberOfLines={1}
                                maxFontSizeMultiplier={1.25}
                              >
                                {label}
                              </Text>
                              <Text
                                style={[
                                  styles.smartViewPillCount,
                                  {
                                    color: selected
                                      ? '#FFFFFF'
                                      : isOverdueAlert
                                        ? theme.danger
                                        : theme.textMuted,
                                  },
                                ]}
                              >
                                {count}
                              </Text>
                            </TouchableOpacity>
                          );
                        })}
                      </View>
                    </View>
                  ) : null}
                </View>
              }
              refreshControl={
                <RefreshControl
                  refreshing={isManualRefreshing}
                  onRefresh={() => {
                    void handleRefresh();
                  }}
                  tintColor={theme.accent}
                  colors={[theme.accent]}
                />
              }
              renderSectionHeader={({ section }) => (
                <TouchableOpacity
                  testID={`lists-section-toggle-${section.key}`}
                  style={[styles.sectionHeaderRow, styles.collapsibleSectionToggle]}
                  onPress={() => {
                    triggerImpactHaptic();
                    toggleSectionPref(section.prefKey);
                  }}
                  accessibilityRole="button"
                  accessibilityState={{ expanded: section.expanded }}
                  accessibilityLabel={`${section.title}, ${section.expanded ? 'expanded' : 'collapsed'}`}
                >
                  <View style={styles.sectionHeaderLeft}>
                    <Text style={[styles.sectionHeaderText, { color: theme.textMuted }]}>
                      {section.title}
                    </Text>
                    {section.shared && section.expanded && section.totalCount === 0 ? (
                      <Text style={[styles.sectionEmptyHint, { color: theme.textMuted }]}>
                        Open a shared link to add lists here
                      </Text>
                    ) : null}
                  </View>
                  {section.expanded ? (
                    <ChevronUp size={16} color={theme.textMuted} />
                  ) : (
                    <ChevronDown size={16} color={theme.textMuted} />
                  )}
                </TouchableOpacity>
              )}
              renderItem={({ item, section }) => {
                const isActive = item.id === activeListId;
                const isPinned = pinnedConfig?.listId === item.id;
                const isShared = section.shared || item.isOwner === false;
                const ownerName = item.owner?.displayName;
                const effectiveItem =
                  isActive && activeListPreview
                    ? {
                        ...item,
                        openTaskCount: activeListPreview.openTasks.length,
                        allTasksCompleted:
                          activeListPreview.totalMainCount > 0 &&
                          activeListPreview.openTasks.length === 0,
                      }
                    : item;

                return (
                  <ListRow
                    item={effectiveItem}
                    isActive={isActive}
                    isPinned={isPinned}
                    isShared={isShared}
                    ownerName={ownerName}
                    viewMode={viewMode}
                    pickingPinnedList={pickingPinnedList}
                    showCompletedHint={
                      archiveSuggestionsEnabled &&
                      !section.archived &&
                      isListSummaryCompleted(effectiveItem)
                    }
                    unsavedDraftCount={draftCountsByList[item.id] ?? 0}
                    previewData={isActive ? activeListPreview : null}
                    onPress={(pressedItem) => {
                      if (pickingPinnedList) {
                        void pickPinnedList(pressedItem);
                        return;
                      }
                      triggerImpactHaptic();
                      if (viewMode === 'details' && pressedItem.id !== activeListId) {
                        onSelectList(pressedItem.id, { stayOnListsTab: true });
                        return;
                      }
                      onSelectList(pressedItem.id);
                    }}
                    onOpenActions={(target) => {
                      triggerImpactHaptic();
                      setActionSheetList(target);
                    }}
                  />
                );
              }}
            />
          )}

          {/* List Action Sheet */}
          {!!actionSheetList &&
            sheetOverlay(
              <>
                <Text
                  style={[styles.modalTitle, { color: theme.textPrimary, marginBottom: 2 }]}
                  numberOfLines={1}
                >
                  {actionSheetList.name}
                </Text>
                <Text
                  style={[styles.sheetMetaSubtitle, { color: theme.textMuted, marginBottom: 16 }]}
                  numberOfLines={1}
                >
                  {formatListRowMeta({
                    openTaskCount:
                      actionSheetList.id === activeListId && activeListPreview
                        ? activeListPreview.openTasks.length
                        : actionSheetList.openTaskCount,
                    category: actionSheetList.category,
                    shareMode: actionSheetList.shareMode,
                    isOwner: actionSheetList.isOwner,
                    ownerDisplayName: actionSheetList.owner?.displayName,
                  })}
                </Text>

                <View style={styles.sheetActionsList}>
                  {/* Pin / unpin to widget */}
                  {(!actionSheetList.isArchived || pinnedConfig?.listId === actionSheetList.id) && (
                    <TouchableOpacity
                      style={[
                        styles.sheetActionItem,
                        { backgroundColor: theme.inputBg, borderColor: theme.inputBorder },
                      ]}
                      onPress={async () => {
                        const target = actionSheetList;
                        setActionSheetList(null);
                        triggerImpactHaptic();
                        const isPinned = pinnedConfig?.listId === target.id;
                        if (isPinned) {
                          await setPinnedWidgetConfig(null, user?.userId);
                          setPinnedConfig(null);
                          await syncPinnedList(null);
                          showSuccess('Unpinned from widget');
                        } else {
                          await pinListToWidget(target, 'list');
                          showSuccess(`Pinned "${target.name}" to widget`);
                        }
                      }}
                      accessibilityRole="button"
                      accessibilityLabel={
                        pinnedConfig?.listId === actionSheetList.id
                          ? `Unpin ${actionSheetList.name} from widget`
                          : `Pin ${actionSheetList.name} to widget`
                      }
                    >
                      <Pin
                        size={18}
                        color={
                          pinnedConfig?.listId === actionSheetList.id
                            ? theme.accent
                            : theme.textPrimary
                        }
                        fill={pinnedConfig?.listId === actionSheetList.id ? theme.accent : 'none'}
                      />
                      <Text
                        style={[
                          styles.sheetActionItemText,
                          {
                            color:
                              pinnedConfig?.listId === actionSheetList.id
                                ? theme.accent
                                : theme.textPrimary,
                          },
                        ]}
                      >
                        {pinnedConfig?.listId === actionSheetList.id
                          ? 'Unpin from widget'
                          : 'Pin to widget'}
                      </Text>
                    </TouchableOpacity>
                  )}

                  <TouchableOpacity
                    style={[
                      styles.sheetActionItem,
                      { backgroundColor: theme.inputBg, borderColor: theme.inputBorder },
                    ]}
                    onPress={() => {
                      const target = actionSheetList;
                      setActionSheetList(null);
                      if (target.isArchived) {
                        unarchiveListMutation.mutate(target.id);
                      } else {
                        archiveListMutation.mutate(target.id);
                      }
                    }}
                    accessibilityRole="button"
                    accessibilityLabel={
                      actionSheetList.isArchived
                        ? `Unarchive ${actionSheetList.name}`
                        : `Archive ${actionSheetList.name}`
                    }
                  >
                    {actionSheetList.isArchived ? (
                      <ArchiveRestore size={18} color={theme.accent} />
                    ) : (
                      <Archive size={18} color={theme.textPrimary} />
                    )}
                    <Text
                      style={[
                        styles.sheetActionItemText,
                        { color: actionSheetList.isArchived ? theme.accent : theme.textPrimary },
                      ]}
                    >
                      {actionSheetList.isArchived ? 'Unarchive list' : 'Archive list'}
                    </Text>
                  </TouchableOpacity>

                  {/* Owned list actions */}
                  {actionSheetList.isOwner !== false ? (
                    <>
                      <TouchableOpacity
                        style={[
                          styles.sheetActionItem,
                          { backgroundColor: theme.inputBg, borderColor: theme.inputBorder },
                        ]}
                        onPress={() => {
                          const target = actionSheetList;
                          setActionSheetList(null);
                          triggerImpactHaptic();
                          setSharingList(target);
                        }}
                        accessibilityRole="button"
                        accessibilityLabel={`Share ${actionSheetList.name}`}
                      >
                        <Share2 size={18} color={theme.accent} />
                        <Text style={[styles.sheetActionItemText, { color: theme.textPrimary }]}>
                          Share list access
                        </Text>
                      </TouchableOpacity>

                      <TouchableOpacity
                        style={[
                          styles.sheetActionItem,
                          { backgroundColor: theme.inputBg, borderColor: theme.inputBorder },
                        ]}
                        onPress={() => {
                          const target = actionSheetList;
                          setActionSheetList(null);
                          openEditModal(target);
                        }}
                        accessibilityRole="button"
                        accessibilityLabel={`Edit ${actionSheetList.name}`}
                      >
                        <Pencil size={18} color={theme.textPrimary} />
                        <Text style={[styles.sheetActionItemText, { color: theme.textPrimary }]}>
                          Edit list details
                        </Text>
                      </TouchableOpacity>

                      <TouchableOpacity
                        style={[
                          styles.sheetActionItem,
                          { backgroundColor: theme.inputBg, borderColor: theme.inputBorder },
                        ]}
                        onPress={() => {
                          const target = actionSheetList;
                          setActionSheetList(null);
                          openActivity(target);
                        }}
                        accessibilityRole="button"
                        accessibilityLabel={`Activity for ${actionSheetList.name}`}
                      >
                        <History size={18} color={theme.accent} />
                        <Text style={[styles.sheetActionItemText, { color: theme.textPrimary }]}>
                          View activity
                        </Text>
                      </TouchableOpacity>

                      {totalOwnedCount > 1 && (
                        <TouchableOpacity
                          style={[
                            styles.sheetActionItem,
                            { backgroundColor: theme.inputBg, borderColor: theme.danger + '44' },
                          ]}
                          onPress={() => {
                            const target = actionSheetList;
                            setActionSheetList(null);
                            handleDeleteList(target);
                          }}
                          accessibilityRole="button"
                          accessibilityLabel={`Delete ${actionSheetList.name}`}
                        >
                          <Trash2 size={18} color={theme.danger} />
                          <Text style={[styles.sheetActionItemText, { color: theme.danger }]}>
                            Delete list
                          </Text>
                        </TouchableOpacity>
                      )}
                    </>
                  ) : (
                    /* Shared with me actions */
                    <>
                      {actionSheetList.shareMode === 'public_edit' && (
                        <TouchableOpacity
                          style={[
                            styles.sheetActionItem,
                            { backgroundColor: theme.inputBg, borderColor: theme.cardBorder },
                          ]}
                          onPress={() => {
                            const target = actionSheetList;
                            setActionSheetList(null);
                            setSharedNotificationsMutedMutation.mutate({
                              id: target.id,
                              notificationsMuted: !target.notificationsMuted,
                            });
                          }}
                          accessibilityRole="button"
                          accessibilityLabel={
                            actionSheetList.notificationsMuted
                              ? `Unmute notifications for ${actionSheetList.name}`
                              : `Mute notifications for ${actionSheetList.name}`
                          }
                        >
                          {actionSheetList.notificationsMuted ? (
                            <Bell size={18} color={theme.accent} />
                          ) : (
                            <BellOff size={18} color={theme.textPrimary} />
                          )}
                          <Text style={[styles.sheetActionItemText, { color: theme.textPrimary }]}>
                            {actionSheetList.notificationsMuted
                              ? 'Unmute notifications'
                              : 'Mute notifications'}
                          </Text>
                        </TouchableOpacity>
                      )}

                      {actionSheetList.shareMode === 'public_edit' && (
                        <TouchableOpacity
                          style={[
                            styles.sheetActionItem,
                            { backgroundColor: theme.inputBg, borderColor: theme.danger + '44' },
                          ]}
                          onPress={() => {
                            const target = actionSheetList;
                            setActionSheetList(null);
                            handleDeleteList(target);
                          }}
                          accessibilityRole="button"
                          accessibilityLabel={`Request delete for ${actionSheetList.name}`}
                        >
                          <Trash2 size={18} color={theme.danger} />
                          <Text style={[styles.sheetActionItemText, { color: theme.danger }]}>
                            Request list deletion
                          </Text>
                        </TouchableOpacity>
                      )}

                      <TouchableOpacity
                        style={[
                          styles.sheetActionItem,
                          { backgroundColor: theme.inputBg, borderColor: theme.danger + '44' },
                        ]}
                        onPress={() => {
                          const target = actionSheetList;
                          setActionSheetList(null);
                          triggerImpactHaptic();
                          showAppAlert(
                            'Remove from Shared with me',
                            `Stop showing "${target.name}" in Shared with me? You can open the link again later.`,
                            [
                              { text: 'Cancel', style: 'cancel' },
                              {
                                text: 'Remove',
                                style: 'destructive',
                                onPress: () => removeSharedMutation.mutate(target.id),
                              },
                            ],
                          );
                        }}
                        accessibilityRole="button"
                        accessibilityLabel={`Remove ${actionSheetList.name} from Shared with me`}
                      >
                        <X size={18} color={theme.danger} />
                        <Text style={[styles.sheetActionItemText, { color: theme.danger }]}>
                          Remove from Shared with me
                        </Text>
                      </TouchableOpacity>
                    </>
                  )}
                </View>

                <TouchableOpacity
                  style={[styles.cancelBtn, { marginTop: 12, alignSelf: 'center' }]}
                  onPress={() => setActionSheetList(null)}
                >
                  <Text style={[styles.cancelBtnText, { color: theme.textMuted }]}>Close</Text>
                </TouchableOpacity>
              </>,
              () => setActionSheetList(null),
            )}

          {/* Create sheet */}
          {modalVisible &&
            sheetOverlay(
              <>
                <Text style={[styles.modalTitle, { color: theme.textPrimary }]}>
                  Create Categorized List
                </Text>

                <Text style={[styles.label, { color: theme.textMuted }]}>
                  Select List Category Tag
                </Text>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.catRow}>
                  <TouchableOpacity
                    accessibilityRole="radio"
                    accessibilityState={{ selected: selectedCategory === null }}
                    style={[
                      styles.catBtn,
                      { backgroundColor: theme.inputBg, borderColor: theme.inputBorder },
                      selectedCategory === null && {
                        backgroundColor: theme.accentLight,
                        borderColor: theme.accent,
                        borderWidth: 2,
                      },
                    ]}
                    onPress={() => setSelectedCategory(null)}
                  >
                    <Text style={styles.catEmoji}>🚫</Text>
                    <Text
                      style={[
                        styles.catName,
                        { color: theme.textPrimary },
                        selectedCategory === null && { color: theme.accent, fontWeight: '700' },
                      ]}
                    >
                      None
                    </Text>
                  </TouchableOpacity>
                  {PRESET_CATEGORIES.map((cat) => (
                    <TouchableOpacity
                      key={cat.name}
                      accessibilityRole="radio"
                      accessibilityState={{ selected: selectedCategory?.name === cat.name }}
                      style={[
                        styles.catBtn,
                        { backgroundColor: theme.inputBg, borderColor: theme.inputBorder },
                        selectedCategory?.name === cat.name && {
                          backgroundColor: theme.accentLight,
                          borderColor: theme.accent,
                          borderWidth: 2,
                        },
                      ]}
                      onPress={() => {
                        const next = selectedCategory?.name === cat.name ? null : cat;
                        setSelectedCategory(next);
                        if (next?.name === 'Wishlist') {
                          setNewIsWishlist(true);
                          setNewHideClaims(true);
                        }
                      }}
                    >
                      <Text style={styles.catEmoji}>{cat.emoji}</Text>
                      <Text
                        style={[
                          styles.catName,
                          { color: theme.textPrimary },
                          selectedCategory?.name === cat.name && {
                            color: theme.accent,
                            fontWeight: '700',
                          },
                        ]}
                      >
                        {cat.name}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </ScrollView>

                {selectedCategory?.name === 'Custom' && (
                  <View style={{ marginTop: 4 }}>
                    <Text style={[styles.label, { color: theme.textMuted }]}>
                      Custom Category Name
                    </Text>
                    <TextInput
                      style={[
                        styles.input,
                        {
                          color: theme.textPrimary,
                          backgroundColor: theme.inputBg,
                          borderColor: theme.inputBorder,
                        },
                      ]}
                      placeholder="e.g. Project X, Home Chores..."
                      placeholderTextColor={theme.inputPlaceholder}
                      value={customCategoryText}
                      onChangeText={setCustomCategoryText}
                    />
                  </View>
                )}

                <Text style={[styles.label, { color: theme.textMuted }]}>List Title</Text>
                <TextInput
                  style={[
                    styles.input,
                    {
                      color: theme.textPrimary,
                      backgroundColor: theme.inputBg,
                      borderColor: theme.inputBorder,
                    },
                  ]}
                  placeholder="e.g. Supermarket, French HW, Big Movies..."
                  placeholderTextColor={theme.inputPlaceholder}
                  value={newListName}
                  onChangeText={setNewListName}
                  autoFocus
                />

                <View
                  style={[
                    styles.wishlistBox,
                    { backgroundColor: theme.inputBg, borderColor: theme.inputBorder },
                  ]}
                >
                  <View style={styles.switchRow}>
                    <View style={{ flex: 1, paddingRight: 10 }}>
                      <Text style={[styles.switchTitle, { color: theme.textPrimary }]}>
                        🎁 Wishlist Mode
                      </Text>
                      <Text style={[styles.switchSub, { color: theme.textMuted }]}>
                        Let family &amp; friends claim gifts without signing in.
                      </Text>
                    </View>
                    <Switch
                      value={newIsWishlist}
                      onValueChange={(val) => {
                        setNewIsWishlist(val);
                        if (val) {
                          setNewHideClaims(true);
                          const hasCategory =
                            (selectedCategory !== null && selectedCategory.name !== 'Custom') ||
                            customCategoryText.trim().length > 0;
                          if (!hasCategory) {
                            const wishlistCat = PRESET_CATEGORIES.find(
                              (c) => c.name === 'Wishlist',
                            );
                            if (wishlistCat) {
                              setSelectedCategory(wishlistCat);
                              setCustomCategoryText('');
                            }
                          }
                        }
                      }}
                      trackColor={{ true: theme.accent }}
                    />
                  </View>
                  {newIsWishlist ? (
                    <View
                      style={[
                        styles.switchRow,
                        {
                          borderTopWidth: StyleSheet.hairlineWidth,
                          borderTopColor: theme.cardBorder,
                          paddingTop: 10,
                          marginTop: 10,
                        },
                      ]}
                    >
                      <View style={{ flex: 1, paddingRight: 10 }}>
                        <Text style={[styles.switchTitle, { color: theme.textPrimary }]}>
                          Surprise Mode
                        </Text>
                        <Text style={[styles.switchSub, { color: theme.textMuted }]}>
                          Hide claimed gifts from me.
                        </Text>
                      </View>
                      <Switch
                        value={newHideClaims}
                        onValueChange={setNewHideClaims}
                        trackColor={{ true: theme.accent }}
                      />
                    </View>
                  ) : null}
                </View>

                <View style={styles.modalActions}>
                  <TouchableOpacity style={styles.cancelBtn} onPress={requestCloseCreateList}>
                    <Text style={[styles.cancelBtnText, { color: theme.textMuted }]}>Cancel</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[
                      styles.createBtn,
                      {
                        backgroundColor: theme.accent,
                        opacity: !newListName.trim() || createListMutation.isPending ? 0.5 : 1,
                      },
                    ]}
                    onPress={handleCreateList}
                    disabled={!newListName.trim() || createListMutation.isPending}
                    accessibilityRole="button"
                    accessibilityState={{
                      disabled: !newListName.trim() || createListMutation.isPending,
                      busy: createListMutation.isPending,
                    }}
                  >
                    {createListMutation.isPending ? (
                      <ActivityIndicator color="#FFFFFF" size="small" />
                    ) : (
                      <Text style={styles.createBtnText}>Create List</Text>
                    )}
                  </TouchableOpacity>
                </View>
              </>,
              requestCloseCreateList,
            )}

          {/* Edit sheet */}
          <EditListModal
            visible={!!editingList}
            list={editingList}
            onClose={() => setEditingList(null)}
          />

          {/* Share sheet */}
          <ShareListModal
            visible={!!sharingList}
            list={
              sharingList
                ? (lists?.find((l) => l.id === sharingList.id) ??
                  archivedListsData.find((l) => l.id === sharingList.id) ??
                  sharingList)
                : null
            }
            onClose={() => setSharingList(null)}
          />

          {/* Owner activity sheet */}
          {!!activityList &&
            sheetOverlay(
              <>
                <Text style={[styles.modalTitle, { color: theme.textPrimary }]}>Activity</Text>
                <Text style={[styles.label, { color: theme.textMuted }]}>{activityList.name}</Text>
                <Text style={[styles.hintText, { color: theme.textMuted, marginBottom: 8 }]}>
                  Recent changes to this list (last 90 days). Only you can see this.
                </Text>
                {activityLoading && activityEntries.length === 0 ? (
                  <ActivityIndicator color={theme.accent} style={{ marginVertical: 24 }} />
                ) : activityError && activityEntries.length === 0 ? (
                  <TouchableOpacity
                    onPress={() => activityList && void loadActivity(activityList.id, null, true)}
                    accessibilityRole="button"
                  >
                    <Text style={[styles.hintText, { color: theme.accent, textAlign: 'center' }]}>
                      {"Couldn't load activity. Tap to retry."}
                    </Text>
                  </TouchableOpacity>
                ) : (
                  <ScrollView
                    style={{ maxHeight: 360 }}
                    contentContainerStyle={{ paddingBottom: 8 }}
                  >
                    {activityEntries.length === 0 ? (
                      <Text
                        style={[
                          styles.hintText,
                          { color: theme.textMuted, textAlign: 'center', paddingVertical: 24 },
                        ]}
                      >
                        No activity yet on this list.
                      </Text>
                    ) : (
                      activityEntries.map((entry) => (
                        <View
                          key={entry.id}
                          style={[
                            styles.catBtn,
                            {
                              backgroundColor: theme.inputBg,
                              borderColor: theme.inputBorder,
                              width: '100%',
                              flexDirection: 'column',
                              alignItems: 'stretch',
                              marginBottom: 8,
                              gap: 4,
                            },
                          ]}
                        >
                          <View
                            style={{
                              flexDirection: 'row',
                              justifyContent: 'space-between',
                              gap: 8,
                            }}
                          >
                            <Text
                              style={{
                                fontSize: typography.sm,
                                fontWeight: '700',
                                color: theme.textPrimary,
                                flex: 1,
                              }}
                            >
                              {describeListActivityAction(entry.action)}
                            </Text>
                            <Text style={{ fontSize: typography.xs, color: theme.textMuted }}>
                              {new Date(entry.createdAt).toLocaleString(undefined, {
                                month: 'short',
                                day: 'numeric',
                                hour: 'numeric',
                                minute: '2-digit',
                              })}
                            </Text>
                          </View>
                          <Text
                            style={{
                              fontSize: typography.xs,
                              color: theme.textSecondary,
                              fontWeight: '600',
                            }}
                          >
                            {entry.actorLabel}
                            {entry.actorType !== 'owner' ? ` · ${entry.actorType}` : ''}
                          </Text>
                          {entry.summary ? (
                            <Text style={{ fontSize: typography.xs, color: theme.textMuted }}>
                              {entry.summary}
                            </Text>
                          ) : null}
                          {entry.clientIp ? (
                            <Text style={{ fontSize: typography.xs, color: theme.textMuted }}>
                              IP {entry.clientIp}
                            </Text>
                          ) : null}
                        </View>
                      ))
                    )}
                    {activityHasMore && activityEntries.length > 0 ? (
                      <TouchableOpacity
                        style={[
                          styles.copyBtn,
                          { borderColor: theme.inputBorder, backgroundColor: theme.inputBg },
                        ]}
                        disabled={activityLoading}
                        onPress={() => {
                          const oldest = activityEntries[activityEntries.length - 1]?.createdAt;
                          if (oldest == null || !activityList) return;
                          void loadActivity(activityList.id, oldest, false);
                        }}
                        accessibilityRole="button"
                        accessibilityLabel="Load more activity"
                      >
                        <Text style={[styles.copyBtnText, { color: theme.accent }]}>
                          {activityLoading ? 'Loading…' : 'Load more'}
                        </Text>
                      </TouchableOpacity>
                    ) : null}
                  </ScrollView>
                )}
                <TouchableOpacity
                  style={[styles.cancelBtn, { marginTop: 8, alignSelf: 'center' }]}
                  onPress={closeActivity}
                >
                  <Text style={[styles.cancelBtnText, { color: theme.textMuted }]}>Close</Text>
                </TouchableOpacity>
              </>,
              closeActivity,
            )}
        </>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    paddingHorizontal: spacing.md,
    paddingTop: spacing.sm,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: spacing.md,
  },
  headerTextGroup: {
    flex: 1,
    paddingRight: spacing.sm,
  },
  headerTitle: {
    fontSize: typography.xxl - 2,
    fontWeight: '700',
  },
  headerSubtitle: {
    fontSize: typography.sm,
    marginTop: 2,
  },
  headerControls: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  viewModeToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 12,
    borderWidth: 1,
    minHeight: MIN_TOUCH_TARGET - 6,
  },
  viewModeText: {
    fontSize: typography.xs,
    fontWeight: '600',
  },
  createListHeaderBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 12,
    minHeight: MIN_TOUCH_TARGET - 6,
  },
  createListHeaderText: {
    color: '#FFFFFF',
    fontSize: typography.xs,
    fontWeight: '700',
  },
  pickBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    padding: spacing.md,
    borderRadius: 16,
    borderWidth: 1,
    marginBottom: spacing.md,
    minHeight: MIN_TOUCH_TARGET,
  },
  pickBannerText: {
    flex: 1,
    fontSize: typography.sm,
    fontWeight: '600',
  },
  pickBannerCancel: {
    fontSize: typography.sm,
    fontWeight: '700',
  },
  completedSuggestionsCard: {
    borderWidth: 1,
    borderRadius: 16,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.sm,
    marginBottom: spacing.sm,
    gap: 8,
  },
  completedSuggestionsHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  completedSuggestionsTitle: {
    flex: 1,
    flexShrink: 1,
    fontSize: typography.xs,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 0.4,
  },
  completedSuggestionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  completedSuggestionName: {
    flex: 1,
    fontSize: typography.sm,
    fontWeight: '600',
  },
  completedSuggestionBtn: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 10,
    minHeight: MIN_TOUCH_TARGET - 10,
    justifyContent: 'center',
    alignItems: 'center',
  },
  completedSuggestionBtnText: {
    color: '#FFFFFF',
    fontSize: typography.xs,
    fontWeight: '700',
  },
  collapsibleSectionToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: MIN_TOUCH_TARGET - 8,
  },
  sectionHeaderLeft: {
    flex: 1,
    minWidth: 0,
    paddingRight: spacing.xs,
  },
  sectionHeaderRow: {
    marginTop: spacing.sm,
    marginBottom: spacing.xs,
    paddingHorizontal: 2,
  },
  sectionHeaderText: {
    fontSize: typography.xs,
    fontWeight: '700',
    letterSpacing: 0.6,
    textTransform: 'uppercase',
  },
  sectionEmptyHint: {
    fontSize: typography.xs,
    marginTop: 4,
  },
  errorBox: {
    alignItems: 'center',
    paddingVertical: 40,
    paddingHorizontal: 20,
  },
  errorTitle: {
    fontSize: typography.lg,
    fontWeight: '700',
    marginBottom: 6,
  },
  errorBody: {
    fontSize: typography.sm,
    textAlign: 'center',
    marginBottom: 16,
  },
  retryBtn: {
    paddingHorizontal: 20,
    paddingVertical: 12,
    borderRadius: 12,
    minHeight: MIN_TOUCH_TARGET,
    justifyContent: 'center',
  },
  retryText: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
  sheetMetaSubtitle: {
    fontSize: typography.xs,
    fontWeight: '500',
  },
  sheetActionsList: {
    gap: 8,
    marginVertical: 4,
  },
  sheetActionItem: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderRadius: 14,
    borderWidth: 1,
    gap: 12,
    minHeight: MIN_TOUCH_TARGET,
  },
  sheetActionItemText: {
    fontSize: typography.sm,
    fontWeight: '600',
  },
  sheetContent: {
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    padding: spacing.lg,
    borderWidth: 1,
    maxHeight: '88%',
    elevation: 10,
  },
  modalTitle: {
    fontSize: typography.lg,
    fontWeight: '700',
    marginBottom: 14,
  },
  label: {
    fontSize: typography.xs,
    fontWeight: '700',
    textTransform: 'uppercase',
    marginBottom: 8,
  },
  catRow: {
    flexDirection: 'row',
    marginBottom: 14,
  },
  catBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 12,
    borderWidth: 1,
    marginRight: 8,
    gap: 6,
    minHeight: MIN_TOUCH_TARGET - 4,
  },
  catEmoji: {
    fontSize: 16,
  },
  catName: {
    fontSize: typography.xs,
    fontWeight: '600',
  },
  input: {
    padding: 12,
    borderRadius: 12,
    fontSize: typography.sm,
    borderWidth: 1,
    marginBottom: 16,
    minHeight: MIN_TOUCH_TARGET,
  },
  modalActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    alignItems: 'center',
    gap: 10,
  },
  cancelBtn: {
    paddingVertical: 12,
    paddingHorizontal: 14,
    minHeight: MIN_TOUCH_TARGET,
    justifyContent: 'center',
  },
  cancelBtnText: {
    fontWeight: '600',
  },
  createBtn: {
    paddingVertical: 12,
    paddingHorizontal: 18,
    borderRadius: 12,
    minHeight: MIN_TOUCH_TARGET,
    minWidth: 120,
    alignItems: 'center',
    justifyContent: 'center',
  },
  createBtnText: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
  copyBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 12,
    borderRadius: 12,
    borderWidth: 1,
    minHeight: MIN_TOUCH_TARGET,
  },
  copyBtnText: {
    fontWeight: '700',
  },
  warnBox: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    marginTop: 4,
  },
  warnText: {
    fontSize: typography.sm,
    fontWeight: '600',
    lineHeight: 18,
  },
  hintText: {
    fontSize: typography.xs,
    lineHeight: 16,
    marginTop: 6,
  },
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: spacing.sm,
    paddingHorizontal: spacing.sm,
    borderRadius: 12,
    borderWidth: 1,
    minHeight: MIN_TOUCH_TARGET,
  },
  searchInput: {
    flex: 1,
    fontSize: typography.sm,
    paddingVertical: 8,
  },
  menuCard: {
    borderRadius: 16,
    borderWidth: 1,
    overflow: 'hidden',
    marginBottom: spacing.sm,
  },
  menuRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.sm + 2,
    paddingVertical: 11,
    gap: 10,
    minHeight: MIN_TOUCH_TARGET + 6,
  },
  menuIconWrap: {
    width: 32,
    height: 32,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  menuRowBody: {
    flex: 1,
    minWidth: 0,
  },
  menuRowTitle: {
    fontSize: typography.sm,
    fontWeight: '600',
  },
  menuRowSummary: {
    fontSize: typography.xs,
    marginTop: 1,
  },
  menuDivider: {
    height: 1,
    marginLeft: spacing.sm + 2 + 32 + 10,
  },
  smartViewsBadges: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'flex-end',
    gap: 4,
    flexShrink: 1,
  },
  smartViewSummaryBadge: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 999,
    borderWidth: 1,
  },
  smartViewSummaryBadgeText: {
    fontSize: 11,
    fontWeight: '700',
  },
  smartViewsAccordionBody: {
    borderTopWidth: 1,
    padding: spacing.sm,
  },
  smartViewsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  smartViewPill: {
    flexBasis: '47%',
    flexGrow: 1,
    minWidth: 0,
    minHeight: MIN_TOUCH_TARGET,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 12,
    borderWidth: 1,
  },
  smartViewPillLabel: {
    flexShrink: 1,
    fontSize: typography.xs,
    fontWeight: '700',
  },
  smartViewPillCount: {
    flexShrink: 0,
    fontSize: typography.xs,
    fontWeight: '800',
  },
  wishlistBox: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    marginBottom: 14,
  },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  switchTitle: {
    fontSize: typography.xs,
    fontWeight: '700',
  },
  switchSub: {
    fontSize: 11,
    marginTop: 2,
  },
});
