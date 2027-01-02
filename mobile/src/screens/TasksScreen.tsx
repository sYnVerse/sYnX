import React, { useState, useMemo } from 'react';
import {
  View,
  Text,
  FlatList,
  TouchableOpacity,
  StyleSheet,
  TextInput,
  RefreshControl,
  Platform,
  ActivityIndicator,
  AppState,
  BackHandler,
  ScrollView,
  Keyboard,
} from 'react-native';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Haptics from 'expo-haptics';
import { Search, Plus, MoreHorizontal, X, Archive, Camera } from 'lucide-react-native';
import { callMobileApi } from '../api/callMobileApi';
import { getMobileOnlineStatus, rescheduleOverdue } from '../api/client';
import { OfflineQueueBanner } from '../components/OfflineQueueBanner';
import { showAppAlert } from '../utils/appAlert';
import {
  API_ENDPOINTS,
  TodoItem,
  TodoList,
  PRIORITY_LEVELS_DESC,
  PRIORITY_DROP_LABELS,
  reminderNotificationIdentifier,
  canDragTaskForPriority,
  canDragTaskToReorder,
  applyOptimisticTaskPriority,
  buildInlineTaskRows,
  describeListActivityAction,
  getEditableOverdueTasks,
  getLocalTimeZone,
  hasNonExpiredRecoveredDraftForTodo,
  isListCompleted,
  isTaskOrderFixedBySort,
  resolveTaskSortMode,
  shouldSuggestArchivingList,
  sortTasks,
  type InlineTaskListRow,
  type ListActivityEntry,
  type OverdueRescheduleTarget,
  type PendingDeleteRequest,
  type PriorityLevel,
} from '../shared';
import {
  DEFAULT_SUBTASK_ROW_HEIGHT,
  DEFAULT_TASK_ROW_HEIGHT,
  buildExpandedSubtaskSpanMap,
  resolveListReorderDragWithHeights,
  resolvePriorityModeDragWithHeights,
} from '../utils/dragRowHeights';
import {
  clearDismissedArchivePromptForList,
  dismissArchivePromptForList,
  useArchivePreferences,
} from '../services/archivePreferences';
import { TaskModal } from '../components/TaskModal';
import { useRecentSubtaskExpandTracker } from '../components/SubtaskLayoutTransition';
import { OnDeviceAiDigestCard } from '../components/ai/OnDeviceAiDigestCard';
import { ScanPhotoToTasksModal } from '../components/ai/ScanPhotoToTasksModal';
import { useOnDeviceAi } from '../hooks/useOnDeviceAi';
import { TaskRow } from '../components/TaskRow';
import { BulkActionBar } from '../components/BulkActionBar';
import { CompletedSectionHeader } from '../components/CompletedSectionHeader';
import { TaskCardSkeleton } from '../components/SkeletonLoader';
import { ListPermissionBanner } from '../components/ListPermissionBanner';
import { ListAccessErrorState, type ListAccessErrorKind } from '../components/ListAccessErrorState';
import { ListOptionsModal } from '../components/ListOptionsModal';
import { ListPickerSheet } from '../components/ListPickerSheet';
import { TasksHeaderTitle } from '../components/TasksHeaderTitle';
import { EditListModal } from '../components/EditListModal';
import { ShareListModal } from '../components/ShareListModal';
import { WishlistItemCard } from '../components/WishlistItemCard';
import { WishlistItemModal, type WishlistItemDraft } from '../components/WishlistItemModal';
import { useTheme } from '../context/ThemeContext';
import { useAuth } from '../context/AuthContext';
import { useTaskSortPreferences } from '../hooks/useTaskSortPreferences';
import { MobileModal } from '../components/MobileModal';
import {
  typography,
  spacing,
  MIN_TOUCH_TARGET,
  FLOATING_TAB_BAR_HEIGHT,
  getFabBottomOffset,
  getListBottomPadding,
  getSheetBottomPadding,
} from '../theme/theme';
import { listOwnershipLabel, priorityColor } from '../utils/format';
import {
  completeTaskFromRequest,
  promptOpenSubtasksAlert,
  useSetTodoCompleted,
} from '../hooks/useSetTodoCompleted';
import { useStartTodo } from '../hooks/useStartTodo';
import { useListMutations } from '../hooks/useListMutations';
import { isGoogleTasksActiveInCache, triggerGoogleTasksSync } from '../services/googleTasksSync';
import { useTaskMutations } from '../hooks/useTaskMutations';
import { useModalDraftRecovery } from '../hooks/useModalDraftRecovery';
import { useDeferredModalRequest } from '../hooks/useDeferredModalOpen';
import { useDeferredOpenTaskRequest } from '../hooks/useDeferredOpenTaskRequest';
import { useTaskSelection } from '../hooks/useTaskSelection';
import { syncActiveList, syncAllWidgets } from '../services/widgetSync';
import { useToast } from '../context/ToastContext';
import { getErrorMessage } from '../utils/feedback';
import { isTempTodoId } from '../utils/optimisticIds';
import {
  createPendingBulkDeleteController,
  executeMobileBatchTodoAction,
  formatBatchResultToast,
  formatBulkDeleteCopy,
  summarizeBulkDeleteTargets,
  type AggregatedMobileBatchResult,
} from '../utils/batchActions';

export interface TasksScreenProps {
  listId: string;
  /** Set when a widget or quick-add link asked to open the new task form. */
  newTaskRequestId?: number;
  newTaskPrefill?: {
    text?: string;
    priority?: PriorityLevel;
    dueDate?: string;
  } | null;
  /** Called once the request has been handled so it isn't replayed on the next list open. */
  onNewTaskRequestHandled?: () => void;
  /**
   * Set when a widget or deep link asked to open a specific task in this list.
   * With `complete`, the task is checked off instead (asking about open subtasks first).
   */
  openTaskRequest?: { id: number; taskId: string; complete?: boolean };
  /** Called once the open-task request has been handled so it isn't replayed later. */
  onOpenTaskRequestHandled?: () => void;
  onGoToMyLists?: () => void | Promise<void>;
  onSwitchLists?: () => void;
  onSelectList?: (listId: string) => void;
  onCreateList?: () => void;
  hasActiveTimer?: boolean;
}

/** A row in the task list: a parent task, an indented subtask, or a collapsible section header. */
type TaskListRow = InlineTaskListRow<TodoItem>;

function extractApiErrorInfo(error: unknown): {
  hasResponse: boolean;
  status?: number;
  code?: string;
  requiresAuth?: boolean;
  errorMessage?: string;
} {
  if (!error || typeof error !== 'object' || !('response' in error)) {
    return { hasResponse: false };
  }
  const response = (error as { response?: unknown }).response;
  if (!response || typeof response !== 'object') {
    return { hasResponse: false };
  }
  const respObj = response as { status?: unknown; data?: unknown };
  const status = typeof respObj.status === 'number' ? respObj.status : undefined;
  const data =
    respObj.data && typeof respObj.data === 'object'
      ? (respObj.data as { code?: unknown; requiresAuth?: unknown; error?: unknown })
      : undefined;
  return {
    hasResponse: true,
    status,
    code: typeof data?.code === 'string' ? data.code : undefined,
    requiresAuth: Boolean(data?.requiresAuth),
    errorMessage: typeof data?.error === 'string' ? data.error : undefined,
  };
}

function classifyListMetaError(error: unknown): {
  kind: ListAccessErrorKind;
  requiresAuth?: boolean;
} {
  const { hasResponse, status, code, requiresAuth } = extractApiErrorInfo(error);

  if (!hasResponse) {
    return { kind: 'NETWORK' };
  }
  if (status === 404 || code === 'NOT_FOUND') {
    return { kind: 'NOT_FOUND' };
  }
  if (status === 403 || code === 'PRIVATE_LIST' || code === 'ACCESS_DENIED') {
    return {
      kind: code === 'ACCESS_DENIED' ? 'ACCESS_DENIED' : 'PRIVATE_LIST',
      requiresAuth,
    };
  }
  return { kind: 'UNKNOWN' };
}

export const TasksScreen: React.FC<TasksScreenProps> = ({
  listId,
  newTaskRequestId,
  newTaskPrefill,
  onNewTaskRequestHandled,
  openTaskRequest,
  onOpenTaskRequestHandled,
  onGoToMyLists,
  onSwitchLists,
  onSelectList,
  onCreateList,
  hasActiveTimer = false,
}) => {
  const { theme, hapticsEnabled } = useTheme();
  const { user } = useAuth();
  const { showToast, dismissToast } = useToast();
  const insets = useSafeAreaInsets();
  const fabBottom = getFabBottomOffset(insets.bottom);
  const queryClient = useQueryClient();
  const [search, setSearch] = useState('');
  const [searchVisible, setSearchVisible] = useState(false);
  const [modalVisible, setModalVisible] = useState(false);
  const [editingTask, setEditingTask] = useState<TodoItem | null>(null);
  const [creatingSubtaskForParent, setCreatingSubtaskForParent] = useState<TodoItem | null>(null);
  const [expandedParentIdsByList, setExpandedParentIdsByList] = useState<
    Record<string, ReadonlySet<string>>
  >({});
  const [expandedCompletedSubtasksByList, setExpandedCompletedSubtasksByList] = useState<
    Record<string, ReadonlySet<string>>
  >({});
  const expandedParentIds = useMemo(
    () => expandedParentIdsByList[listId] ?? new Set<string>(),
    [expandedParentIdsByList, listId],
  );
  const expandedCompletedSubtaskParentIds = useMemo(
    () => expandedCompletedSubtasksByList[listId] ?? new Set<string>(),
    [expandedCompletedSubtasksByList, listId],
  );
  const { animatingParentIds, markExpanded: markSubtaskEntryAnimating } =
    useRecentSubtaskExpandTracker();
  const [showListOptionsModal, setShowListOptionsModal] = useState(false);
  const [scanPhotoVisible, setScanPhotoVisible] = useState(false);
  const { isUsable: onDeviceAiUsable, availability: onDeviceAiAvailability } = useOnDeviceAi();
  const [showListPicker, setShowListPicker] = useState(false);
  const [showEditListModal, setShowEditListModal] = useState(false);
  const [showShareListModal, setShowShareListModal] = useState(false);
  const [draggingTask, setDraggingTask] = useState<TodoItem | null>(null);
  const [dragPreviewPriority, setDragPreviewPriority] = useState<PriorityLevel | null>(null);
  const [dragPreviewLabel, setDragPreviewLabel] = useState<string | null>(null);
  const [reorderModeActive, setReorderModeActive] = useState(false);
  const [prevListIdForReorder, setPrevListIdForReorder] = useState(listId);
  if (prevListIdForReorder !== listId) {
    setPrevListIdForReorder(listId);
    if (reorderModeActive) {
      setReorderModeActive(false);
    }
    if (draggingTask) {
      setDraggingTask(null);
      setDragPreviewPriority(null);
      setDragPreviewLabel(null);
    }
  }
  const lastPreviewPriorityRef = React.useRef<PriorityLevel | null>(null);
  const lastReorderTargetRef = React.useRef<number | null>(null);
  const rowHeightsRef = React.useRef<Record<string, number>>({});
  const handleRowLayout = React.useCallback((taskId: string, height: number) => {
    if (Number.isFinite(height) && height > 0) {
      rowHeightsRef.current[taskId] = height;
    }
  }, []);
  const clearDragState = React.useCallback(() => {
    lastPreviewPriorityRef.current = null;
    lastReorderTargetRef.current = null;
    setDraggingTask(null);
    setDragPreviewPriority(null);
    setDragPreviewLabel(null);
  }, []);
  const exitReorderMode = React.useCallback(() => {
    clearDragState();
    setReorderModeActive(false);
  }, [clearDragState]);

  // The Completed section starts collapsed and isn't remembered; opening another list collapses it.
  const [completedOpenListId, setCompletedOpenListId] = useState<string | null>(null);
  const completedOpen = completedOpenListId === listId;
  const taskSortPrefs = useTaskSortPreferences();
  const taskSortMode = resolveTaskSortMode(
    taskSortPrefs.appDefault,
    taskSortPrefs.overrides[listId],
  );

  const {
    data: listMeta,
    error: listMetaError,
    isLoading: listMetaLoading,
    isError: listMetaIsError,
    refetch: refetchListMeta,
  } = useQuery({
    queryKey: ['list_meta', listId],
    queryFn: async () => {
      const res = await callMobileApi<{ list: TodoList }>(API_ENDPOINTS.lists.get(listId));
      return res.data.list;
    },
    placeholderData: () =>
      queryClient.getQueryData<TodoList[]>(['lists', 'all'])?.find((l) => l.id === listId),
    enabled: !!listId,
    retry: (failureCount, error) => {
      const { status } = extractApiErrorInfo(error);
      if (status === 403 || status === 404) return false;
      return failureCount < 2;
    },
  });

  const { data: allLists = [] } = useQuery<TodoList[]>({
    queryKey: ['lists', 'all'],
    queryFn: async () => {
      const res = await callMobileApi<{ lists: TodoList[] }>(API_ENDPOINTS.lists.listAll());
      return res.data.lists;
    },
    enabled: Boolean(user?.userId),
  });

  const canEdit = listMeta?.canEdit === true;
  const isOwner = listMeta?.isOwner === true;
  const shareMode = listMeta?.shareMode ?? 'private';
  const isWishlist = Boolean(listMeta?.isWishlist);
  const hideClaimsFromOwner =
    listMeta?.hideClaimsFromOwner === undefined ? true : listMeta.hideClaimsFromOwner;
  const [wishlistModalVisible, setWishlistModalVisible] = useState(false);
  const [editingWishlistItem, setEditingWishlistItem] = useState<TodoItem | null>(null);

  const handleSaveWishlistItem = async (draft: WishlistItemDraft) => {
    try {
      if (draft.id) {
        await callMobileApi(API_ENDPOINTS.todos.update(draft.id), {
          text: draft.text,
          itemUrl: draft.itemUrl,
          itemPrice: draft.itemPrice,
          itemImageUrl: draft.itemImageUrl,
          itemNotes: draft.itemNotes,
        });
        showToast('Gift updated');
      } else {
        await callMobileApi(API_ENDPOINTS.todos.create(), {
          listId,
          text: draft.text,
          priority: 'none',
          recurrence: 'none',
          itemUrl: draft.itemUrl,
          itemPrice: draft.itemPrice,
          itemImageUrl: draft.itemImageUrl,
          itemNotes: draft.itemNotes,
        });
        showToast('Gift added');
      }
      await queryClient.invalidateQueries({ queryKey: ['todos', listId] });
      await queryClient.invalidateQueries({ queryKey: ['lists'] });
    } catch {
      showToast("Couldn't save gift");
    }
  };

  const handleDeleteWishlistItem = async (item: TodoItem) => {
    try {
      await callMobileApi(API_ENDPOINTS.todos.delete(item.id));
      showToast('Gift removed');
      await queryClient.invalidateQueries({ queryKey: ['todos', listId] });
      await queryClient.invalidateQueries({ queryKey: ['lists'] });
    } catch {
      showToast("Couldn't remove gift");
    }
  };

  const handleClaimWishlistItem = async (
    todoId: string,
    name: string | null,
  ): Promise<{ ok: boolean; error?: string }> => {
    try {
      await callMobileApi(API_ENDPOINTS.todos.claim(todoId), { name });
      showToast('Gift claimed!');
      await queryClient.invalidateQueries({ queryKey: ['todos', listId] });
      return { ok: true };
    } catch (e: unknown) {
      const { status, errorMessage } = extractApiErrorInfo(e);
      if (status === 409) {
        await queryClient.invalidateQueries({ queryKey: ['todos', listId] });
      }
      return { ok: false, error: errorMessage || 'Could not claim this gift.' };
    }
  };

  const handleUnclaimWishlistItem = async (
    todoId: string,
  ): Promise<{ ok: boolean; error?: string }> => {
    try {
      await callMobileApi(API_ENDPOINTS.todos.unclaim(todoId));
      showToast('Gift unclaimed');
      await queryClient.invalidateQueries({ queryKey: ['todos', listId] });
      return { ok: true };
    } catch (e: unknown) {
      const { errorMessage } = extractApiErrorInfo(e);
      return { ok: false, error: errorMessage || 'Could not unclaim this gift.' };
    }
  };

  // Open the new task form for a widget or quick-add request once the list has
  // loaded (or failed) and the app is active past the post-resume frame.
  const [activeNewTaskPrefill, setActiveNewTaskPrefill] = useState<{
    text?: string;
    priority?: PriorityLevel;
    dueDate?: string;
  } | null>(null);
  const listMetaSettled = !listMetaLoading && (!!listMeta || listMetaIsError);
  useDeferredModalRequest({
    requestId: newTaskRequestId,
    ready: listMetaSettled,
    canOpen: Boolean(listMeta && canEdit),
    scopeKey: listId,
    onOpen: () => {
      setEditingTask(null);
      setCreatingSubtaskForParent(null);
      setActiveNewTaskPrefill(newTaskPrefill ?? null);
      setModalVisible(true);
    },
    onHandled: onNewTaskRequestHandled,
  });

  const accessError = listMetaIsError ? classifyListMetaError(listMetaError) : null;

  const [isManualRefreshing, setIsManualRefreshing] = useState(false);

  const {
    data: rawTodos,
    refetch,
    isLoading,
    isError: todosIsError,
    error: todosError,
  } = useQuery({
    queryKey: ['todos', listId],
    queryFn: async () => {
      const res = await callMobileApi<{
        todos: TodoItem[];
        pendingDeleteRequests?: PendingDeleteRequest[];
      }>(API_ENDPOINTS.todos.list(listId));
      // Keep pending requests in a sibling cache key (same response).
      queryClient.setQueryData(['delete-requests', listId], res.data.pendingDeleteRequests || []);
      return res.data.todos;
    },
    enabled: !!listId && (!!listMeta || !listMetaIsError),
    retry: (failureCount, error) => {
      const { status } = extractApiErrorInfo(error);
      if (status === 403 || status === 404) return false;
      return failureCount < 2;
    },
  });

  const handleRefresh = React.useCallback(async () => {
    setIsManualRefreshing(true);
    try {
      if (isGoogleTasksActiveInCache(queryClient, user?.userId)) {
        triggerGoogleTasksSync({ force: true });
      }
      await Promise.all([refetchListMeta(), refetch()]);
    } finally {
      setIsManualRefreshing(false);
    }
  }, [queryClient, refetch, refetchListMeta, user?.userId]);

  const { data: pendingDeleteRequests = [] } = useQuery({
    queryKey: ['delete-requests', listId],
    queryFn: async () => {
      const res = await callMobileApi<{ requests?: PendingDeleteRequest[] }>(
        API_ENDPOINTS.deleteRequests.list(listId),
      );
      return res.data.requests || [];
    },
    enabled: !!listId && (!!listMeta || !listMetaIsError),
  });

  React.useEffect(() => {
    if (listMeta && rawTodos) {
      syncActiveList(listId, listMeta, rawTodos, queryClient).catch(() => {});
    }
  }, [listId, listMeta, rawTodos, queryClient]);

  const showingCachedWhileOffline = Boolean(
    (todosIsError || accessError?.kind === 'NETWORK') && (rawTodos || listMeta),
  );

  const structuredTodos = useMemo(() => {
    if (!rawTodos) return [];
    const parentMap: Record<string, TodoItem & { subtasks: TodoItem[] }> = {};
    const children: TodoItem[] = [];

    rawTodos.forEach((t) => {
      if (!t.parentId) {
        parentMap[t.id] = { ...t, subtasks: [] };
      } else {
        children.push(t);
      }
    });

    children.forEach((st) => {
      if (st.parentId && parentMap[st.parentId]) {
        parentMap[st.parentId].subtasks.push(st);
      }
    });

    return sortTasks(Object.values(parentMap), taskSortMode);
  }, [rawTodos, taskSortMode]);

  // Open a specific task requested via widget deep link once list and todos settle.
  const todosSettled = !isLoading && (rawTodos !== undefined || todosIsError);

  const { archiveSuggestionsEnabled, dismissedListIds } = useArchivePreferences();
  const isListNowCompleted = useMemo(() => isListCompleted(rawTodos), [rawTodos]);
  const archiveStateSettled = Boolean(listMeta && todosSettled);
  const isMountedRef = React.useRef(true);
  React.useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);
  const {
    archiveListMutation,
    unarchiveListMutation,
    deleteListMutation: deleteActiveListMutation,
  } = useListMutations({
    onArchiveSuccess: async (archivedId) => {
      await clearDismissedArchivePromptForList(archivedId);
      void syncAllWidgets(queryClient).catch(() => {});
      showToast('List archived', 'info');
      if (isMountedRef.current) {
        if (onGoToMyLists) {
          void onGoToMyLists();
        } else {
          onSwitchLists?.();
        }
      }
    },
    onUnarchiveSuccess: () => {
      showToast('List unarchived', 'success');
    },
    onDeleteSuccess: async (result) => {
      if (result.pendingApproval) {
        showToast(
          result.message || 'Delete request sent. The list owner must approve it.',
          'success',
        );
        return;
      }
      void syncAllWidgets(queryClient).catch(() => {});
      showToast('List deleted', 'info');
      if (isMountedRef.current) {
        if (onGoToMyLists) {
          void onGoToMyLists();
        } else {
          onSwitchLists?.();
        }
      }
    },
  });
  const [archivePromptListId, setArchivePromptListId] = useState<string | null>(null);
  const archivePending = archiveListMutation.isPending || unarchiveListMutation.isPending;
  const [prevArchiveCheck, setPrevArchiveCheck] = useState<{
    listId: string;
    completed: boolean;
    settled: boolean;
  }>({
    listId,
    completed: isListNowCompleted,
    settled: archiveStateSettled,
  });

  if (
    prevArchiveCheck.listId !== listId ||
    prevArchiveCheck.completed !== isListNowCompleted ||
    prevArchiveCheck.settled !== archiveStateSettled
  ) {
    const wasSettledSameList =
      archiveStateSettled && prevArchiveCheck.settled && prevArchiveCheck.listId === listId;
    const wasCompleted = prevArchiveCheck.completed;

    setPrevArchiveCheck({
      listId,
      completed: isListNowCompleted,
      settled: archiveStateSettled,
    });

    if (!wasSettledSameList || !isListNowCompleted) {
      if (archivePromptListId !== null) {
        setArchivePromptListId(null);
      }
    } else if (
      shouldSuggestArchivingList({
        wasCompleted,
        isNowCompleted: isListNowCompleted,
        isArchived: Boolean(listMeta?.isArchived),
        canArchive: true,
        suggestionsEnabled: archiveSuggestionsEnabled,
        dismissedForCycle: dismissedListIds.has(listId),
      })
    ) {
      setArchivePromptListId(listId);
    }
  }

  React.useEffect(() => {
    if (!archiveStateSettled || isListNowCompleted) return;
    if (dismissedListIds.has(listId)) {
      void clearDismissedArchivePromptForList(listId);
    }
  }, [archiveStateSettled, isListNowCompleted, dismissedListIds, listId]);

  const handleArchiveOrUnarchiveActiveList = () => {
    if (!listMeta || archivePending) return;
    if (listMeta.isArchived) {
      unarchiveListMutation.mutate(listId);
    } else {
      setArchivePromptListId(null);
      archiveListMutation.mutate(listId);
    }
  };

  const showArchivePrompt =
    archivePromptListId === listId &&
    isListNowCompleted &&
    Boolean(listMeta) &&
    !listMeta?.isArchived &&
    archiveSuggestionsEnabled &&
    !dismissedListIds.has(listId);
  useDeferredOpenTaskRequest({
    listId,
    openTaskRequest,
    ready: listMetaSettled && (listMetaIsError || todosSettled),
    canOpen: Boolean(listMeta && canEdit),
    resolveTask: (taskId) =>
      structuredTodos.find((t) => t.id === taskId) ?? rawTodos?.find((t) => t.id === taskId),
    onOpenTask: (targetTask) => {
      setModalVisible(false);
      setEditingTask(targetTask);
    },
    onHandled: onOpenTaskRequestHandled,
  });

  const triggerImpactHaptic = React.useCallback(() => {
    if (hapticsEnabled && Platform.OS !== 'web') {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    }
  }, [hapticsEnabled]);

  const hasListMeta = Boolean(listMeta);
  React.useEffect(() => {
    if (listId && hasListMeta) {
      void refetch();
    }
  }, [listId, hasListMeta, refetch]);

  const { setCompleted, isPendingId, isSlowPendingId } = useSetTodoCompleted(listId);

  // A widget checkbox or reminder Complete on a task with open subtasks opens the
  // app here: once the list has loaded, check the task off through the same path
  // as the in-app checkbox, which asks Yes / No / Cancel if subtasks are still open.
  const completeRequestId = openTaskRequest?.complete ? openTaskRequest.id : null;
  const completeRequestTaskId = openTaskRequest?.complete ? openTaskRequest.taskId : null;
  const handledCompleteRequestIdRef = React.useRef<number | null>(null);
  React.useEffect(() => {
    if (completeRequestId === null || !completeRequestTaskId || !listId) return;
    if (handledCompleteRequestIdRef.current === completeRequestId || !listMetaSettled) return;
    handledCompleteRequestIdRef.current = completeRequestId;
    if (!listMeta || !canEdit) {
      onOpenTaskRequestHandled?.();
      return;
    }
    void completeTaskFromRequest({
      queryClient,
      listId,
      taskId: completeRequestTaskId,
      refetch,
      setCompleted,
    }).finally(() => onOpenTaskRequestHandled?.());
  }, [
    completeRequestId,
    completeRequestTaskId,
    listId,
    listMetaSettled,
    listMeta,
    canEdit,
    queryClient,
    refetch,
    setCompleted,
    onOpenTaskRequestHandled,
  ]);
  const {
    toggleStartTodo,
    isPendingId: isStartPendingId,
    isSlowPendingId: isSlowStartPendingId,
  } = useStartTodo(listId);
  const [timerNow, setTimerNow] = useState(() => Date.now());
  const [isReschedulingOverdue, setIsReschedulingOverdue] = useState(false);
  const localTimeZone = getLocalTimeZone();
  const hasRunningTimer = Boolean(rawTodos?.some((t) => Boolean(t.startedAt) && !t.completed));
  React.useEffect(() => {
    const updateNow = () => setTimerNow(Date.now());
    const intervalId = setInterval(updateNow, 60_000);
    const subscription = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') {
        updateNow();
      }
    });
    return () => {
      clearInterval(intervalId);
      subscription.remove();
    };
  }, []);
  React.useEffect(() => {
    if (!hasRunningTimer) return undefined;
    let timer: ReturnType<typeof setTimeout>;
    const tick = () => {
      setTimerNow(Date.now());
      timer = setTimeout(tick, 60_000 - (Date.now() % 60_000) + 50);
    };
    tick();
    return () => {
      clearTimeout(timer);
    };
  }, [hasRunningTimer]);
  const editableOverdueCount = useMemo(
    () =>
      canEdit && !listMeta?.isArchived && rawTodos
        ? getEditableOverdueTasks(rawTodos, timerNow, localTimeZone).length
        : 0,
    [canEdit, listMeta?.isArchived, rawTodos, timerNow, localTimeZone],
  );
  const aiDigestInput = useMemo(() => {
    const overdueTasks: { text: string; priority?: string | null }[] = [];
    const todayTasks: { text: string; priority?: string | null }[] = [];
    if (!onDeviceAiUsable || !rawTodos) return { overdueTasks, todayTasks };
    const endOfToday = new Date(timerNow);
    endOfToday.setHours(23, 59, 59, 999);
    const endOfTodayMs = endOfToday.getTime();
    for (const todo of rawTodos) {
      if (todo.completed || !todo.reminderAt) continue;
      if (todo.reminderAt < timerNow) {
        overdueTasks.push({ text: todo.text, priority: todo.priority });
      } else if (todo.reminderAt <= endOfTodayMs) {
        todayTasks.push({ text: todo.text, priority: todo.priority });
      }
    }
    return { overdueTasks, todayTasks };
  }, [onDeviceAiUsable, rawTodos, timerNow]);
  const handleRescheduleListOverdue = React.useCallback(
    async (target: OverdueRescheduleTarget) => {
      if (!canEdit || listMeta?.isArchived || isReschedulingOverdue) return;
      if (!getMobileOnlineStatus()) {
        showToast("You're offline. Connect to reschedule overdue tasks.", 'error');
        return;
      }
      setIsReschedulingOverdue(true);
      try {
        const result = await rescheduleOverdue({
          target,
          timeZone: localTimeZone,
          listId,
        });
        const count = result?.updatedCount ?? 0;
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: ['todos', listId] }),
          queryClient.invalidateQueries({ queryKey: ['todos', 'all'] }),
          queryClient.invalidateQueries({ queryKey: ['smart-views'] }),
          queryClient.invalidateQueries({ queryKey: ['lists'] }),
        ]);
        void syncAllWidgets(queryClient).catch(() => {});
        const targetLabel = target === 'today' ? 'Today' : 'Tomorrow';
        if (count > 0) {
          showToast(
            `Rescheduled ${count} overdue task${count === 1 ? '' : 's'} to ${targetLabel}`,
            'success',
          );
        } else {
          showToast('No overdue tasks to reschedule', 'info');
        }
      } catch (err) {
        showToast(getErrorMessage(err, "Couldn't reschedule overdue tasks"), 'error');
      } finally {
        setIsReschedulingOverdue(false);
      }
    },
    [
      canEdit,
      isReschedulingOverdue,
      listId,
      listMeta?.isArchived,
      localTimeZone,
      queryClient,
      showToast,
    ],
  );
  const handleToggleStart = React.useCallback(
    (task: TodoItem, at: number) => {
      if (isTempTodoId(task.id)) return;
      setTimerNow(at);
      toggleStartTodo(task, at);
    },
    [toggleStartTodo],
  );
  const {
    recoveredDrafts,
    clearDraft: clearModalDraft,
    notifyReopenedModalClosed,
    handleModalSaveSuccess,
    handleModalSaveError,
  } = useModalDraftRecovery({
    listId,
    userId: user?.userId,
    rawTodos,
    onReopenTask: (task) => {
      setEditingTask(task);
    },
    onReopenSubtask: (subtask) => {
      setEditingTask(subtask);
    },
  });
  const {
    createMutation,
    updateMutation,
    reorderMutation,
    deleteMutation,
    reviewDeleteMutation,
    isSlowPendingId: isSlowTaskUpdateId,
  } = useTaskMutations(listId, {
    onModalSaveSuccess: handleModalSaveSuccess,
    onModalSaveError: handleModalSaveError,
  });

  const activeTopLevelTasks = useMemo(
    () => structuredTodos.filter((t) => !t.completed),
    [structuredTodos],
  );

  const getReorderSiblings = React.useCallback(
    (task: TodoItem): TodoItem[] => {
      if (!task.parentId) return activeTopLevelTasks;
      const parent = structuredTodos.find((p) => p.id === task.parentId);
      return (parent?.subtasks ?? []).filter((st) => !st.completed);
    },
    [activeTopLevelTasks, structuredTodos],
  );

  const toggleSubtasksExpanded = React.useCallback(
    (parentId: string) => {
      if (!expandedParentIds.has(parentId)) {
        markSubtaskEntryAnimating(parentId);
      }
      setExpandedParentIdsByList((prev) => {
        const current = prev[listId] ?? new Set<string>();
        const next = new Set(current);
        if (next.has(parentId)) {
          next.delete(parentId);
        } else {
          next.add(parentId);
        }
        return { ...prev, [listId]: next };
      });
    },
    [expandedParentIds, listId, markSubtaskEntryAnimating],
  );

  const expandParentForSubtask = React.useCallback(
    (parentId: string) => {
      if (!expandedParentIds.has(parentId)) {
        markSubtaskEntryAnimating(parentId);
      }
      setExpandedParentIdsByList((prev) => {
        const current = prev[listId] ?? new Set<string>();
        if (current.has(parentId)) return prev;
        const next = new Set(current);
        next.add(parentId);
        return { ...prev, [listId]: next };
      });
    },
    [expandedParentIds, listId, markSubtaskEntryAnimating],
  );

  const toggleCompletedSubtasksExpanded = React.useCallback(
    (parentId: string) => {
      if (!expandedCompletedSubtaskParentIds.has(parentId)) {
        markSubtaskEntryAnimating(parentId);
      }
      setExpandedCompletedSubtasksByList((prev) => {
        const current = prev[listId] ?? new Set<string>();
        const next = new Set(current);
        if (next.has(parentId)) {
          next.delete(parentId);
        } else {
          next.add(parentId);
        }
        return { ...prev, [listId]: next };
      });
    },
    [expandedCompletedSubtaskParentIds, listId, markSubtaskEntryAnimating],
  );

  const commitPriorityChange = React.useCallback(
    (task: TodoItem, nextPriority: PriorityLevel) => {
      if (isTempTodoId(task.id)) return;
      const currentPriority: PriorityLevel = task.priority || 'none';
      if (currentPriority === nextPriority) return;
      const previous = queryClient.getQueryData<TodoItem[]>(['todos', listId]);
      updateMutation.mutate(
        { id: task.id, payload: { priority: nextPriority } },
        {
          onError: () => {
            if (previous !== undefined) {
              queryClient.setQueryData(['todos', listId], previous);
            }
            void queryClient.invalidateQueries({ queryKey: ['todos', listId] });
          },
        },
      );
      queryClient.setQueryData<TodoItem[]>(['todos', listId], (old) =>
        applyOptimisticTaskPriority(old, task.id, nextPriority),
      );
    },
    [listId, queryClient, updateMutation],
  );

  const handleDeleteTask = (task: TodoItem) => {
    if (!canEdit || task.pendingDelete || isTempTodoId(task.id)) return;
    triggerImpactHaptic();
    // Collaborators delete tasks they added right away; others need approval.
    const deletesDirectly = isOwner || Boolean(task.canDeleteDirectly);
    const title = deletesDirectly ? 'Delete Task' : 'Request task deletion?';
    const message = deletesDirectly
      ? `Are you sure you want to delete "${task.text}"?`
      : `Ask the owner to delete "${task.text}"? They'll need to approve before it's removed.`;
    showAppAlert(title, message, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: deletesDirectly ? 'Delete' : 'Send request',
        style: 'destructive',
        onPress: () => deleteMutation.mutate({ id: task.id, deletesDirectly }),
      },
    ]);
  };

  const ownerPendingRequests = useMemo(
    () => (isOwner ? pendingDeleteRequests : []),
    [isOwner, pendingDeleteRequests],
  );

  const canViewActivity = isOwner;
  const [showActivity, setShowActivity] = useState(false);
  const [activityEntries, setActivityEntries] = useState<ListActivityEntry[]>([]);
  const [activityLoading, setActivityLoading] = useState(false);
  const [activityHasMore, setActivityHasMore] = useState(false);
  const [activityError, setActivityError] = useState(false);

  const loadActivity = async (before: number | null, replace: boolean) => {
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

  const openActivity = () => {
    triggerImpactHaptic();
    setActivityEntries([]);
    setActivityHasMore(false);
    setActivityError(false);
    setShowActivity(true);
    void loadActivity(null, true);
  };

  const closeActivity = () => {
    setShowActivity(false);
    setActivityEntries([]);
    setActivityHasMore(false);
    setActivityError(false);
  };

  const [pendingHiddenDeleteIds, setPendingHiddenDeleteIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [bulkBusy, setBulkBusy] = useState(false);
  const [pendingDeleteController] = useState(() => createPendingBulkDeleteController());

  // Build flat rows with inline indented subtasks, collapsible completed sections,
  // and auto-expanded parent context when a subtask matches the active search query.
  const taskRows: TaskListRow[] = useMemo(
    () =>
      buildInlineTaskRows<TodoItem>({
        structuredTodos,
        searchQuery: search,
        sortMode: taskSortMode,
        expandedParentIds,
        expandedCompletedSubtaskParentIds,
        completedOpen,
        hiddenIds: pendingHiddenDeleteIds,
      }),
    [
      completedOpen,
      expandedCompletedSubtaskParentIds,
      expandedParentIds,
      pendingHiddenDeleteIds,
      search,
      structuredTodos,
      taskSortMode,
    ],
  );

  const handleReorderDragStart = React.useCallback(
    (task: TodoItem) => {
      triggerImpactHaptic();
      const allowPriorityChange = !task.parentId && taskSortMode === 'priority';
      lastPreviewPriorityRef.current = allowPriorityChange ? task.priority || 'none' : null;
      lastReorderTargetRef.current = null;
      setDraggingTask(task);
      setDragPreviewPriority(null);
      setDragPreviewLabel(null);
    },
    [taskSortMode, triggerImpactHaptic],
  );

  const handleReorderDragMove = React.useCallback(
    (task: TodoItem, dy: number) => {
      const siblings = getReorderSiblings(task);
      const heights = rowHeightsRef.current;
      const expandedSpan = task.parentId
        ? undefined
        : buildExpandedSubtaskSpanMap(taskRows, heights);
      const fallbackStepPx = task.parentId ? DEFAULT_SUBTASK_ROW_HEIGHT : DEFAULT_TASK_ROW_HEIGHT;
      const dragOpts = { rowHeights: heights, fallbackStepPx, extraSpanById: expandedSpan };
      if (taskSortMode === 'priority' && !task.parentId) {
        const outcome = resolvePriorityModeDragWithHeights(siblings, task.id, dy, dragOpts);
        if (outcome.kind === 'priority') {
          if (lastPreviewPriorityRef.current !== outcome.nextPriority) {
            lastPreviewPriorityRef.current = outcome.nextPriority;
            triggerImpactHaptic();
          }
          lastReorderTargetRef.current = null;
          setDragPreviewPriority(outcome.nextPriority);
          setDragPreviewLabel(null);
        } else if (outcome.kind === 'reorder') {
          lastPreviewPriorityRef.current = task.priority || 'none';
          if (lastReorderTargetRef.current !== outcome.targetIndex) {
            lastReorderTargetRef.current = outcome.targetIndex;
            triggerImpactHaptic();
          }
          setDragPreviewPriority(null);
          setDragPreviewLabel(`Position ${outcome.positionInGroup} of ${outcome.groupSize}`);
        } else {
          lastPreviewPriorityRef.current = task.priority || 'none';
          lastReorderTargetRef.current = null;
          setDragPreviewPriority(null);
          setDragPreviewLabel(null);
        }
        return;
      }

      const outcome = resolveListReorderDragWithHeights(siblings, task.id, dy, {
        sortMode: taskSortMode,
        ...dragOpts,
      });
      if (outcome.kind === 'reorder') {
        if (lastReorderTargetRef.current !== outcome.targetIndex) {
          lastReorderTargetRef.current = outcome.targetIndex;
          triggerImpactHaptic();
        }
        setDragPreviewLabel(`Position ${outcome.positionInGroup} of ${outcome.groupSize}`);
      } else {
        lastReorderTargetRef.current = null;
        setDragPreviewLabel(null);
      }
    },
    [getReorderSiblings, taskRows, taskSortMode, triggerImpactHaptic],
  );

  const handleReorderDragEnd = React.useCallback(
    (task: TodoItem, dy: number) => {
      lastPreviewPriorityRef.current = null;
      lastReorderTargetRef.current = null;
      setDraggingTask(null);
      setDragPreviewPriority(null);
      setDragPreviewLabel(null);
      if (isTempTodoId(task.id)) return;

      const siblings = getReorderSiblings(task);
      const targetParentId = task.parentId ?? null;
      const heights = rowHeightsRef.current;
      const expandedSpan = task.parentId
        ? undefined
        : buildExpandedSubtaskSpanMap(taskRows, heights);
      const fallbackStepPx = task.parentId ? DEFAULT_SUBTASK_ROW_HEIGHT : DEFAULT_TASK_ROW_HEIGHT;
      const dragOpts = { rowHeights: heights, fallbackStepPx, extraSpanById: expandedSpan };

      if (taskSortMode === 'priority' && !task.parentId) {
        const outcome = resolvePriorityModeDragWithHeights(siblings, task.id, dy, dragOpts);
        if (outcome.kind === 'priority') {
          commitPriorityChange(task, outcome.nextPriority);
        } else if (outcome.kind === 'reorder') {
          reorderMutation.mutate({ orderedIds: outcome.orderedGroupIds, parentId: null });
        }
        return;
      }

      const outcome = resolveListReorderDragWithHeights(siblings, task.id, dy, {
        sortMode: taskSortMode,
        ...dragOpts,
      });
      if (outcome.kind === 'reorder') {
        reorderMutation.mutate({ orderedIds: outcome.orderedIds, parentId: targetParentId });
      }
    },
    [commitPriorityChange, getReorderSiblings, reorderMutation, taskRows, taskSortMode],
  );

  const handleReorderDragCancel = React.useCallback(() => {
    lastPreviewPriorityRef.current = null;
    lastReorderTargetRef.current = null;
    setDraggingTask(null);
    setDragPreviewPriority(null);
    setDragPreviewLabel(null);
  }, []);

  const isListArchived = Boolean(listMeta?.isArchived);
  const canSelectInList = canEdit && !isListArchived;
  const selectableVisibleIds = useMemo(
    () =>
      canSelectInList
        ? taskRows
            .filter(
              (row): row is Extract<TaskListRow, { kind: 'task' }> =>
                row.kind === 'task' && !isTempTodoId(row.task.id),
            )
            .map((row) => row.task.id)
        : [],
    [canSelectInList, taskRows],
  );
  const selection = useTaskSelection(selectableVisibleIds);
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
  } = selection;

  // Exit selection mode if list becomes non-editable or archived.
  React.useEffect(() => {
    if (!canSelectInList && isSelectionMode) {
      exitSelectionMode();
    }
  }, [canSelectInList, exitSelectionMode, isSelectionMode]);

  const closeSearch = React.useCallback(() => {
    setSearch('');
    Keyboard.dismiss();
    setSearchVisible(false);
  }, []);

  // Exit selection mode, reorder mode, close search, and flush pending bulk deletes when switching lists.
  const prevListIdRef = React.useRef(listId);
  React.useEffect(() => {
    if (prevListIdRef.current === listId) return;
    prevListIdRef.current = listId;
    rowHeightsRef.current = {};
    exitSelectionMode();
    exitReorderMode();
    closeSearch();
    void pendingDeleteController.flush();
    dismissToast('bulk-delete-undo');
  }, [
    closeSearch,
    dismissToast,
    exitReorderMode,
    exitSelectionMode,
    listId,
    pendingDeleteController,
  ]);

  // Flush any pending bulk delete on unmount or when app moves to background/inactive.
  React.useEffect(() => {
    const sub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'background' || nextState === 'inactive') {
        void pendingDeleteController.flush();
        dismissToast('bulk-delete-undo');
      }
    });
    return () => {
      sub.remove();
      void pendingDeleteController.flush();
    };
  }, [dismissToast, pendingDeleteController]);

  const canReorderAny = useMemo(() => {
    if (!canEdit || isListArchived || isWishlist) return false;
    return taskRows.some((row) => {
      if (row.kind === 'task') {
        return (
          !isTempTodoId(row.task.id) &&
          (canDragTaskForPriority({ canEdit, sortMode: taskSortMode, task: row.task }) ||
            canDragTaskToReorder({
              canEdit,
              sortMode: taskSortMode,
              task: row.task,
              activeSiblings: activeTopLevelTasks,
            }))
        );
      }
      if (row.kind === 'subtask') {
        return (
          !isTempTodoId(row.task.id) &&
          canDragTaskToReorder({
            canEdit,
            sortMode: taskSortMode,
            task: row.task,
            activeSiblings: row.activeSiblings,
          })
        );
      }
      return false;
    });
  }, [activeTopLevelTasks, canEdit, isListArchived, isWishlist, taskRows, taskSortMode]);
  if (!canReorderAny && reorderModeActive) {
    setReorderModeActive(false);
    if (draggingTask) {
      setDraggingTask(null);
      setDragPreviewPriority(null);
      setDragPreviewLabel(null);
    }
  }

  const isReorderMode =
    reorderModeActive && prevListIdForReorder === listId && !isSelectionMode && canReorderAny;
  const enterReorderMode = React.useCallback(() => {
    if (!canReorderAny) return;
    exitSelectionMode();
    clearDragState();
    setReorderModeActive(true);
  }, [canReorderAny, clearDragState, exitSelectionMode]);

  // Android hardware back exits selection mode, reorder mode, or in-list search
  // instead of leaving the screen.
  React.useEffect(() => {
    if (!isSelectionMode && !isReorderMode && !searchVisible) return undefined;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (isSelectionMode) {
        exitSelectionMode();
      } else if (isReorderMode) {
        exitReorderMode();
      } else {
        closeSearch();
      }
      return true;
    });
    return () => sub.remove();
  }, [
    closeSearch,
    exitReorderMode,
    exitSelectionMode,
    isReorderMode,
    isSelectionMode,
    searchVisible,
  ]);

  const invalidateAfterBatch = React.useCallback(
    async (updatedListIds: readonly string[]) => {
      const targetListIds = new Set<string>([listId, ...updatedListIds]);
      await Promise.all([
        ...Array.from(targetListIds).map((id) =>
          queryClient.invalidateQueries({ queryKey: ['todos', id] }),
        ),
        queryClient.invalidateQueries({ queryKey: ['todos', 'all'] }),
        queryClient.invalidateQueries({ queryKey: ['lists'] }),
        queryClient.invalidateQueries({ queryKey: ['list_meta', listId] }),
        queryClient.invalidateQueries({ queryKey: ['smart-views'] }),
        queryClient.invalidateQueries({ queryKey: ['delete-requests', listId] }),
      ]);
      void syncAllWidgets(queryClient).catch(() => {});
    },
    [listId, queryClient],
  );

  const reconcileBatchNotifications = React.useCallback(
    async (
      action: 'complete' | 'reschedule' | 'delete' | 'move',
      ids: readonly string[],
      reminderAt?: number | null,
      moveTarget?: { listId: string; listName: string },
    ) => {
      if (ids.length === 0) return;
      const { cancelLocalNotification, scheduleLocalNotification } =
        await import('../services/notifications');
      if (action === 'complete' || action === 'delete' || reminderAt === null) {
        await Promise.all(
          ids.map((id) =>
            cancelLocalNotification(reminderNotificationIdentifier(id)).catch(() => {}),
          ),
        );
        return;
      }
      if (action === 'reschedule' && typeof reminderAt === 'number') {
        const todoById = new Map((rawTodos ?? []).map((t) => [t.id, t]));
        await Promise.all(
          ids.map(async (id) => {
            const notifId = reminderNotificationIdentifier(id);
            if (reminderAt <= Date.now()) {
              await cancelLocalNotification(notifId).catch(() => {});
              return;
            }
            const task = todoById.get(id);
            if (!task) return;
            await scheduleLocalNotification(
              notifId,
              listMeta?.name || 'Reminder',
              task.text,
              reminderAt,
              {
                todoId: id,
                listId,
                accountUserId: user?.userId,
                recurrence: task.recurrence,
                expectedReminderAt: reminderAt,
              },
            ).catch(() => {});
          }),
        );
        return;
      }
      if (action === 'move' && moveTarget) {
        const todoById = new Map((rawTodos ?? []).map((t) => [t.id, t]));
        const nowMs = Date.now();
        await Promise.all(
          ids.map(async (id) => {
            const task = todoById.get(id);
            if (!task || typeof task.reminderAt !== 'number' || task.reminderAt <= nowMs) {
              return;
            }
            const notifId = reminderNotificationIdentifier(id);
            await scheduleLocalNotification(
              notifId,
              moveTarget.listName || 'Reminder',
              task.text,
              task.reminderAt,
              {
                todoId: id,
                listId: moveTarget.listId,
                accountUserId: user?.userId,
                recurrence: task.recurrence,
                expectedReminderAt: task.reminderAt,
              },
            ).catch(() => {});
          }),
        );
      }
    },
    [listId, listMeta?.name, rawTodos, user?.userId],
  );

  const showBatchOutcomeToast = React.useCallback(
    (result: AggregatedMobileBatchResult) => {
      const msg = formatBatchResultToast(result);
      showToast(msg, result.failedError ? 'error' : 'success');
    },
    [showToast],
  );

  const eligibleMoveLists = useMemo(
    () =>
      allLists
        .filter(
          (l) =>
            l.id !== listId &&
            !l.archivedAt &&
            (l.ownerId === user?.userId || l.shareMode === 'public_edit'),
        )
        .map((l) => ({ id: l.id, name: l.name })),
    [allLists, listId, user?.userId],
  );

  const handleBulkComplete = React.useCallback(async () => {
    if (selectedIdList.length === 0 || bulkBusy) return;
    if (!getMobileOnlineStatus()) {
      showToast("You're offline. Connect to run bulk actions.", 'error');
      return;
    }
    setBulkBusy(true);
    try {
      const firstResult = await executeMobileBatchTodoAction({
        action: 'complete',
        ids: selectedIdList,
        completed: true,
        source: 'app',
      });

      if (firstResult.openSubtasksConflicts.length > 0 && !firstResult.failedError) {
        const conflictIds = firstResult.openSubtasksConflicts.map((c) => c.id);
        const totalOpen = firstResult.openSubtasksConflicts.reduce(
          (sum, c) => sum + Math.max(1, c.openSubtaskCount),
          0,
        );
        const totalPendingDelete = firstResult.openSubtasksConflicts.reduce(
          (sum, c) => sum + Math.max(0, c.pendingDeleteCount),
          0,
        );

        if (firstResult.completedIds.length > 0 || firstResult.rescheduledIds.length > 0) {
          await reconcileBatchNotifications('complete', [
            ...firstResult.completedIds,
            ...firstResult.rescheduledIds,
          ]);
          await invalidateAfterBatch(firstResult.updatedListIds);
        }

        setBulkBusy(false);
        promptOpenSubtasksAlert(
          totalOpen,
          (subtaskAction) => {
            void (async () => {
              if (!getMobileOnlineStatus()) {
                showToast("You're offline. Connect to run bulk actions.", 'error');
                return;
              }
              setBulkBusy(true);
              try {
                const followUp = await executeMobileBatchTodoAction({
                  action: 'complete',
                  ids: conflictIds,
                  completed: true,
                  subtaskAction,
                  source: 'app',
                });
                const combined: AggregatedMobileBatchResult = {
                  ...followUp,
                  completedIds: [...firstResult.completedIds, ...followUp.completedIds],
                  rescheduledIds: [...firstResult.rescheduledIds, ...followUp.rescheduledIds],
                  alreadyCompletedIds: [
                    ...firstResult.alreadyCompletedIds,
                    ...followUp.alreadyCompletedIds,
                  ],
                  skipped: [...firstResult.skipped, ...followUp.skipped],
                  updatedListIds: Array.from(
                    new Set([...firstResult.updatedListIds, ...followUp.updatedListIds]),
                  ),
                };
                await reconcileBatchNotifications('complete', [
                  ...followUp.completedIds,
                  ...followUp.rescheduledIds,
                ]);
                await invalidateAfterBatch(combined.updatedListIds);
                showBatchOutcomeToast(combined);
                exitSelectionMode();
              } finally {
                setBulkBusy(false);
              }
            })();
          },
          totalPendingDelete,
          () => {
            if (firstResult.completedIds.length > 0 || firstResult.rescheduledIds.length > 0) {
              showBatchOutcomeToast(firstResult);
              exitSelectionMode();
            }
          },
        );
        return;
      }

      await reconcileBatchNotifications('complete', [
        ...firstResult.completedIds,
        ...firstResult.rescheduledIds,
      ]);
      await invalidateAfterBatch(firstResult.updatedListIds);
      showBatchOutcomeToast(firstResult);
      if (!firstResult.failedError) {
        exitSelectionMode();
      }
    } finally {
      setBulkBusy(false);
    }
  }, [
    bulkBusy,
    exitSelectionMode,
    invalidateAfterBatch,
    reconcileBatchNotifications,
    selectedIdList,
    showBatchOutcomeToast,
    showToast,
  ]);

  const handleBulkReschedule = React.useCallback(
    async (reminderAt: number | null) => {
      if (selectedIdList.length === 0 || bulkBusy) return;
      if (!getMobileOnlineStatus()) {
        showToast("You're offline. Connect to run bulk actions.", 'error');
        return;
      }
      setBulkBusy(true);
      try {
        const result = await executeMobileBatchTodoAction({
          action: 'reschedule',
          ids: selectedIdList,
          reminderAt,
          updateRecurrenceAnchor: false,
        });
        await reconcileBatchNotifications('reschedule', result.rescheduledIds, reminderAt);
        await invalidateAfterBatch(result.updatedListIds);
        showBatchOutcomeToast(result);
        if (!result.failedError) {
          exitSelectionMode();
        }
      } finally {
        setBulkBusy(false);
      }
    },
    [
      bulkBusy,
      exitSelectionMode,
      invalidateAfterBatch,
      reconcileBatchNotifications,
      selectedIdList,
      showBatchOutcomeToast,
      showToast,
    ],
  );

  const handleBulkMove = React.useCallback(
    async (targetListId: string) => {
      if (selectedIdList.length === 0 || bulkBusy) return;
      if (!getMobileOnlineStatus()) {
        showToast("You're offline. Connect to run bulk actions.", 'error');
        return;
      }
      setBulkBusy(true);
      try {
        const result = await executeMobileBatchTodoAction({
          action: 'move',
          ids: selectedIdList,
          targetListId,
        });
        if (result.movedIds.length > 0) {
          const destList =
            eligibleMoveLists.find((l) => l.id === targetListId) ??
            allLists.find((l) => l.id === targetListId);
          await reconcileBatchNotifications('move', result.movedIds, undefined, {
            listId: targetListId,
            listName: destList?.name || 'Reminder',
          });
        }
        await invalidateAfterBatch(result.updatedListIds);
        showBatchOutcomeToast(result);
        if (!result.failedError) {
          exitSelectionMode();
        }
      } finally {
        setBulkBusy(false);
      }
    },
    [
      allLists,
      bulkBusy,
      eligibleMoveLists,
      exitSelectionMode,
      invalidateAfterBatch,
      reconcileBatchNotifications,
      selectedIdList,
      showBatchOutcomeToast,
      showToast,
    ],
  );

  const scheduleBulkDelete = React.useCallback(
    (idsToDelete: string[], undoToastMessage: string) => {
      const idSet = new Set(idsToDelete);
      setPendingHiddenDeleteIds((prev) => {
        const next = new Set(prev);
        for (const id of idsToDelete) next.add(id);
        return next;
      });
      exitSelectionMode();

      pendingDeleteController.schedule({
        ids: idsToDelete,
        durationMs: 5000,
        onRestore: () => {
          setPendingHiddenDeleteIds((prev) => {
            const next = new Set(prev);
            for (const id of idSet) next.delete(id);
            return next;
          });
        },
        onCommit: async (commitIds) => {
          const result = await executeMobileBatchTodoAction({
            action: 'delete',
            ids: commitIds,
          });
          const deletedSet = new Set(result.deletedIds);
          // Immediately unhide any tasks that were NOT deleted (e.g. delete requests,
          // already-requested, skipped, or failed) so they remain visible with their updated state.
          setPendingHiddenDeleteIds((prev) => {
            const next = new Set(prev);
            for (const id of commitIds) {
              if (!deletedSet.has(id)) {
                next.delete(id);
              }
            }
            return next;
          });

          if (result.deletedIds.length > 0) {
            await reconcileBatchNotifications('delete', result.deletedIds);
          }

          if (
            result.deletedIds.length > 0 ||
            result.requestedIds.length > 0 ||
            result.alreadyRequestedIds.length > 0
          ) {
            await invalidateAfterBatch(result.updatedListIds);
          }

          // Clear deleted IDs from pendingHiddenDeleteIds once the refreshed query settles
          // so deleted items never flash back into the list.
          if (result.deletedIds.length > 0) {
            setPendingHiddenDeleteIds((prev) => {
              const next = new Set(prev);
              for (const id of result.deletedIds) {
                next.delete(id);
              }
              return next;
            });
          }

          if (
            result.failedError ||
            result.requestedIds.length > 0 ||
            result.alreadyRequestedIds.length > 0 ||
            result.skipped.length > 0
          ) {
            showBatchOutcomeToast(result);
          }
        },
      });

      showToast(undoToastMessage, 'info', {
        id: 'bulk-delete-undo',
        durationMs: 5000,
        actions: [
          {
            label: 'Undo',
            testID: 'toast-undo-bulk-delete',
            variant: 'primary',
            onPress: () => {
              pendingDeleteController.undo();
            },
          },
        ],
      });
    },
    [
      exitSelectionMode,
      invalidateAfterBatch,
      pendingDeleteController,
      reconcileBatchNotifications,
      showBatchOutcomeToast,
      showToast,
    ],
  );

  const handleBulkDelete = React.useCallback(() => {
    if (selectedIdList.length === 0 || bulkBusy) return;
    if (!getMobileOnlineStatus()) {
      showToast("You're offline. Connect to run bulk actions.", 'error');
      return;
    }
    const selectedTasks = taskRows
      .filter(
        (r): r is Extract<TaskListRow, { kind: 'task' }> =>
          r.kind === 'task' && selectedIds.has(r.task.id),
      )
      .map((r) => r.task);
    const summary = summarizeBulkDeleteTargets(selectedTasks, {
      isOwner,
      currentUserId: user?.userId,
    });
    const copy = formatBulkDeleteCopy(summary);
    showAppAlert(copy.confirmTitle, copy.confirmMessage, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: copy.confirmButtonLabel,
        style: 'destructive',
        onPress: () => {
          scheduleBulkDelete(selectedIdList, copy.undoToastMessage);
        },
      },
    ]);
  }, [
    bulkBusy,
    isOwner,
    scheduleBulkDelete,
    selectedIdList,
    selectedIds,
    showToast,
    taskRows,
    user?.userId,
  ]);

  const ownerDisplayName = listMeta?.owner?.displayName ?? null;
  const ownershipLabel = listOwnershipLabel(isOwner, ownerDisplayName);

  if (listMetaLoading && !listMeta && !rawTodos) {
    return (
      <View style={[styles.container, styles.centered, { backgroundColor: theme.bg }]}>
        <ActivityIndicator color={theme.accent} size="large" />
        <Text style={[styles.loadingText, { color: theme.textMuted }]}>Loading list...</Text>
      </View>
    );
  }

  if (accessError && !(accessError.kind === 'NETWORK' && (rawTodos || listMeta))) {
    return (
      <View style={[styles.container, { backgroundColor: theme.bg }]}>
        <ListAccessErrorState
          kind={accessError.kind}
          requiresAuth={accessError.requiresAuth}
          onRetry={() => {
            void refetchListMeta();
          }}
          onGoToMyLists={onGoToMyLists}
        />
      </View>
    );
  }

  if (todosIsError && !rawTodos) {
    const classified = classifyListMetaError(todosError);
    return (
      <View style={[styles.container, { backgroundColor: theme.bg }]}>
        <ListAccessErrorState
          kind={classified.kind}
          onRetry={() => void refetch()}
          onGoToMyLists={onGoToMyLists}
        />
      </View>
    );
  }

  return (
    <View style={[styles.container, { backgroundColor: theme.bg }]}>
      {/* List context header */}
      {isSelectionMode ? (
        <View style={styles.listHeader} testID="tasks-selection-header">
          <Text
            testID="tasks-selection-count"
            style={[styles.selectionTitle, { color: theme.textPrimary }]}
            maxFontSizeMultiplier={1.3}
          >
            {selectedCount} selected
          </Text>
          <View style={styles.listHeaderActions}>
            <TouchableOpacity
              testID="tasks-select-all-btn"
              style={[
                styles.headerTextBtn,
                { backgroundColor: theme.inputBg, borderColor: theme.inputBorder },
              ]}
              onPress={() => {
                triggerImpactHaptic();
                if (isAllSelected) {
                  deselectAll();
                } else {
                  selectAll();
                }
              }}
              accessibilityRole="button"
              accessibilityLabel={isAllSelected ? 'Deselect all tasks' : 'Select all tasks'}
              hitSlop={{ top: 4, bottom: 4, left: 4, right: 4 }}
            >
              <Text style={[styles.headerTextBtnLabel, { color: theme.textPrimary }]}>
                {isAllSelected ? 'Deselect all' : 'Select all'}
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              testID="tasks-selection-done-btn"
              style={[
                styles.headerTextBtn,
                { backgroundColor: theme.accent, borderColor: theme.accent },
              ]}
              onPress={() => {
                triggerImpactHaptic();
                exitSelectionMode();
              }}
              accessibilityRole="button"
              accessibilityLabel="Done selecting"
              hitSlop={{ top: 4, bottom: 4, left: 4, right: 4 }}
            >
              <Text style={[styles.headerTextBtnLabel, { color: theme.onAccent }]}>Done</Text>
            </TouchableOpacity>
          </View>
        </View>
      ) : isReorderMode ? (
        <View style={styles.listHeader} testID="tasks-reorder-header">
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text
              testID="tasks-reorder-title"
              style={[styles.reorderHeaderTitle, { color: theme.textPrimary }]}
              numberOfLines={1}
              maxFontSizeMultiplier={1.3}
            >
              {taskSortMode === 'priority' ? 'Reorder & Priority' : 'Reorder tasks'}
            </Text>
            <Text
              style={[styles.reorderHeaderHint, { color: theme.textMuted }]}
              numberOfLines={2}
              maxFontSizeMultiplier={1.25}
            >
              {taskSortMode === 'priority'
                ? 'Drag handles to reorder within a tier or change priority.'
                : taskSortMode === 'manual'
                  ? 'Drag handles to change task order.'
                  : 'Drag tied handles to reorder, or switch to Manual sort.'}
            </Text>
          </View>
          <TouchableOpacity
            testID="tasks-reorder-done-btn"
            style={[
              styles.headerTextBtn,
              { backgroundColor: theme.accent, borderColor: theme.accent },
            ]}
            onPress={() => {
              triggerImpactHaptic();
              exitReorderMode();
            }}
            accessibilityRole="button"
            accessibilityLabel="Done reordering"
            hitSlop={{ top: 4, bottom: 4, left: 4, right: 4 }}
          >
            <Text style={[styles.headerTextBtnLabel, { color: theme.onAccent }]}>Done</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <View style={styles.listHeader}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <TasksHeaderTitle
              title={listMeta?.name || 'List'}
              textStyle={styles.listTitle}
              onPressPicker={
                onSelectList
                  ? () => {
                      triggerImpactHaptic();
                      setShowListPicker(true);
                    }
                  : undefined
              }
            />
            {!isOwner && ownershipLabel ? (
              <Text
                style={[styles.ownershipText, { color: theme.textMuted }]}
                maxFontSizeMultiplier={1.3}
              >
                {ownershipLabel}
              </Text>
            ) : null}
            {isWishlist ? (
              <View style={styles.wishlistHeaderRow}>
                <View
                  style={[
                    styles.wishlistHeaderBadge,
                    {
                      backgroundColor: 'rgba(16,185,129,0.14)',
                      borderColor: 'rgba(16,185,129,0.35)',
                    },
                  ]}
                >
                  <Text style={styles.wishlistHeaderBadgeText}>
                    🎁 Wishlist{isOwner && hideClaimsFromOwner ? ' · Surprise Mode ON' : ''}
                  </Text>
                </View>
                {isOwner ? (
                  <TouchableOpacity
                    style={[
                      styles.wishlistShareBtn,
                      { backgroundColor: theme.inputBg, borderColor: theme.inputBorder },
                    ]}
                    onPress={() => {
                      triggerImpactHaptic();
                      setShowShareListModal(true);
                    }}
                  >
                    <Text style={[styles.wishlistShareBtnText, { color: theme.textPrimary }]}>
                      Share
                    </Text>
                  </TouchableOpacity>
                ) : null}
              </View>
            ) : null}
          </View>
          <View style={styles.listHeaderActions}>
            {onDeviceAiUsable && onDeviceAiAvailability.supportsImages && canEdit && listMeta ? (
              <TouchableOpacity
                testID="tasks-scan-photo-btn"
                style={[
                  styles.headerIconBtn,
                  { backgroundColor: theme.inputBg, borderColor: theme.inputBorder },
                ]}
                onPress={() => {
                  triggerImpactHaptic();
                  setScanPhotoVisible(true);
                }}
                accessibilityRole="button"
                accessibilityLabel="Scan photo to tasks"
                hitSlop={{ top: 4, bottom: 4, left: 4, right: 4 }}
              >
                <Camera size={17} color={theme.accent} />
              </TouchableOpacity>
            ) : null}
            {listMeta ? (
              <TouchableOpacity
                testID="tasks-options-btn"
                style={[
                  styles.headerIconBtn,
                  { backgroundColor: theme.inputBg, borderColor: theme.inputBorder },
                ]}
                onPress={() => {
                  triggerImpactHaptic();
                  setShowListOptionsModal(true);
                }}
                accessibilityRole="button"
                accessibilityLabel={`List options for ${listMeta.name}`}
                hitSlop={{ top: 4, bottom: 4, left: 4, right: 4 }}
              >
                <MoreHorizontal size={17} color={theme.textSecondary} />
              </TouchableOpacity>
            ) : null}
          </View>
        </View>
      )}

      <OfflineQueueBanner />
      <OnDeviceAiDigestCard input={aiDigestInput} triggerImpact={triggerImpactHaptic} />

      {/* Expandable Search Input Row */}
      {searchVisible ? (
        <View
          style={[
            styles.searchRow,
            { backgroundColor: theme.inputBg, borderColor: theme.inputBorder },
          ]}
        >
          <Search size={18} color={theme.inputPlaceholder} />
          <TextInput
            style={[styles.searchInput, { color: theme.textPrimary }]}
            placeholder="Search tasks..."
            placeholderTextColor={theme.inputPlaceholder}
            value={search}
            onChangeText={setSearch}
            autoFocus
            accessibilityLabel="Search tasks"
          />
          {search.length > 0 ? (
            <TouchableOpacity
              onPress={() => setSearch('')}
              accessibilityRole="button"
              accessibilityLabel="Clear search"
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            >
              <X size={16} color={theme.textMuted} />
            </TouchableOpacity>
          ) : null}
          <TouchableOpacity
            testID="tasks-search-close-btn"
            onPress={() => {
              triggerImpactHaptic();
              closeSearch();
            }}
            accessibilityRole="button"
            accessibilityLabel="Close search"
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          >
            <Text style={[styles.searchCloseText, { color: theme.accent }]}>Close</Text>
          </TouchableOpacity>
        </View>
      ) : null}

      {listMeta && shareMode !== 'private' ? (
        <ListPermissionBanner
          shareMode={shareMode}
          isOwner={isOwner}
          canEdit={canEdit}
          ownerDisplayName={ownerDisplayName}
        />
      ) : null}

      {listMeta?.isArchived ? (
        <View
          style={[
            styles.archiveBanner,
            { backgroundColor: theme.accentLight, borderColor: theme.accent },
          ]}
          accessibilityRole="summary"
        >
          <Archive size={16} color={theme.accent} />
          <Text
            style={[styles.archiveBannerText, { color: theme.textPrimary }]}
            maxFontSizeMultiplier={1.3}
          >
            This list is archived — adding a task unarchives it for you.
          </Text>
          <TouchableOpacity
            style={[styles.archiveBannerBtn, { backgroundColor: theme.accent }]}
            onPress={handleArchiveOrUnarchiveActiveList}
            disabled={archivePending}
            accessibilityRole="button"
            accessibilityLabel={`Unarchive ${listMeta.name}`}
          >
            <Text style={styles.archiveBannerBtnText}>Unarchive</Text>
          </TouchableOpacity>
        </View>
      ) : null}

      {showArchivePrompt && listMeta ? (
        <View
          style={[
            styles.archiveBanner,
            {
              backgroundColor: theme.badgeSuccessBg,
              borderColor: theme.badgeSuccessBorder,
            },
          ]}
          accessibilityRole="summary"
        >
          <Text
            style={[styles.archiveBannerText, { color: theme.textPrimary }]}
            maxFontSizeMultiplier={1.3}
          >
            All tasks done! Archive this list?
          </Text>
          <View style={styles.archiveBannerActions}>
            <TouchableOpacity
              style={[styles.archiveBannerBtn, { backgroundColor: theme.accent }]}
              onPress={handleArchiveOrUnarchiveActiveList}
              disabled={archivePending}
              accessibilityRole="button"
              accessibilityLabel={`Archive ${listMeta.name}`}
            >
              <Text style={styles.archiveBannerBtnText}>Archive</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.archiveBannerDismissBtn, { backgroundColor: theme.inputBg }]}
              onPress={() => {
                setArchivePromptListId(null);
                void dismissArchivePromptForList(listId);
              }}
              accessibilityRole="button"
              accessibilityLabel="Not now"
            >
              <Text style={[styles.archiveBannerDismissText, { color: theme.textSecondary }]}>
                Not now
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      ) : null}

      {ownerPendingRequests.length > 0 ? (
        <View
          style={[
            styles.pendingRequestsPanel,
            { backgroundColor: theme.accentLight, borderColor: theme.accent },
          ]}
          accessibilityRole="summary"
        >
          <Text style={[styles.pendingRequestsTitle, { color: theme.accent }]}>
            Delete requests ({ownerPendingRequests.length})
          </Text>
          {ownerPendingRequests.map((req) => {
            const label =
              req.targetType === 'task'
                ? req.targetLabel
                  ? `Delete task "${req.targetLabel}"`
                  : 'Delete a task'
                : req.targetType === 'clear_completed'
                  ? 'Clear completed tasks'
                  : 'Delete this list';
            return (
              <View key={req.id} style={styles.pendingRequestRow}>
                <Text
                  style={[styles.pendingRequestLabel, { color: theme.textPrimary }]}
                  numberOfLines={2}
                >
                  {label}
                </Text>
                <View style={styles.pendingRequestActions}>
                  <TouchableOpacity
                    style={[styles.pendingActionBtn, { backgroundColor: theme.accent }]}
                    onPress={() =>
                      reviewDeleteMutation.mutate({ requestId: req.id, decision: 'approve' })
                    }
                    disabled={reviewDeleteMutation.isPending}
                    accessibilityRole="button"
                    accessibilityLabel={`Approve ${label}`}
                  >
                    <Text style={styles.pendingActionApproveText}>Approve</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[styles.pendingActionBtn, { backgroundColor: theme.inputBg }]}
                    onPress={() =>
                      reviewDeleteMutation.mutate({ requestId: req.id, decision: 'decline' })
                    }
                    disabled={reviewDeleteMutation.isPending}
                    accessibilityRole="button"
                    accessibilityLabel={`Decline ${label}`}
                  >
                    <Text style={[styles.pendingActionDeclineText, { color: theme.textSecondary }]}>
                      Decline
                    </Text>
                  </TouchableOpacity>
                </View>
              </View>
            );
          })}
        </View>
      ) : null}

      {showingCachedWhileOffline ? (
        <View
          style={[styles.offlineBanner, { backgroundColor: theme.accentLight }]}
          accessibilityRole="text"
        >
          <Text style={[styles.offlineText, { color: theme.accent }]}>
            Offline — showing a cached copy. Pull to retry.
          </Text>
        </View>
      ) : null}

      {editableOverdueCount > 0 ? (
        <View
          testID="tasks-overdue-triage-banner"
          style={[
            styles.overdueTriageBanner,
            {
              backgroundColor: `${theme.danger}18`,
              borderColor: `${theme.danger}44`,
            },
          ]}
        >
          <Text style={[styles.overdueTriageLabel, { color: theme.danger }]}>
            {editableOverdueCount} overdue
          </Text>
          <View style={styles.overdueTriageActions}>
            <TouchableOpacity
              testID="tasks-overdue-move-today"
              disabled={isReschedulingOverdue}
              onPress={() => void handleRescheduleListOverdue('today')}
              accessibilityRole="button"
              accessibilityLabel="Move overdue tasks to Today"
              hitSlop={6}
              style={[
                styles.overdueTriageBtn,
                {
                  backgroundColor: `${theme.danger}22`,
                  borderColor: theme.danger,
                  opacity: isReschedulingOverdue ? 0.55 : 1,
                },
              ]}
            >
              <Text style={[styles.overdueTriageBtnText, { color: theme.danger }]}>
                Move to Today
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              testID="tasks-overdue-move-tomorrow"
              disabled={isReschedulingOverdue}
              onPress={() => void handleRescheduleListOverdue('tomorrow')}
              accessibilityRole="button"
              accessibilityLabel="Move overdue tasks to Tomorrow"
              hitSlop={6}
              style={[
                styles.overdueTriageBtn,
                {
                  backgroundColor: theme.inputBg,
                  borderColor: theme.inputBorder,
                  opacity: isReschedulingOverdue ? 0.55 : 1,
                },
              ]}
            >
              <Text style={[styles.overdueTriageBtnText, { color: theme.textPrimary }]}>
                Tomorrow
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      ) : null}

      {draggingTask ? (
        <View
          pointerEvents="none"
          style={[
            styles.priorityDropBar,
            { backgroundColor: theme.cardBg, borderColor: theme.accent },
          ]}
          accessibilityLabel={
            taskSortMode === 'priority' && !draggingTask.parentId
              ? 'Priority drop targets'
              : 'Task reorder status'
          }
        >
          {taskSortMode === 'priority' && !draggingTask.parentId ? (
            <>
              <Text style={[styles.priorityDropLabel, { color: theme.textSecondary }]}>
                Release to set priority for &ldquo;{draggingTask.text}&rdquo;:
              </Text>
              <View style={styles.priorityDropChips}>
                {PRIORITY_LEVELS_DESC.map((level) => {
                  const isSelected = dragPreviewPriority === level;
                  const chipTint =
                    level === 'none' ? theme.textSecondary : priorityColor(level, theme);
                  return (
                    <View
                      key={level}
                      style={[
                        styles.priorityDropChip,
                        {
                          borderColor: isSelected ? chipTint : theme.cardBorder,
                          backgroundColor: isSelected ? `${chipTint}22` : theme.inputBg,
                        },
                      ]}
                      accessibilityLabel={PRIORITY_DROP_LABELS[level]}
                    >
                      <Text
                        style={[
                          styles.priorityDropChipText,
                          { color: isSelected ? chipTint : theme.textPrimary },
                        ]}
                      >
                        {PRIORITY_DROP_LABELS[level]}
                      </Text>
                    </View>
                  );
                })}
              </View>
              <Text style={[styles.reorderHintText, { color: theme.textMuted }]}>
                Drag within a priority tier to reorder, across tiers to change priority, or switch
                to Manual in List Details to order freely.
              </Text>
            </>
          ) : (
            <Text style={[styles.priorityDropLabel, { color: theme.textSecondary }]}>
              {taskSortMode === 'manual'
                ? draggingTask.parentId
                  ? `Release to reorder "${draggingTask.text}" under its parent task.`
                  : `Release to place "${draggingTask.text}" in your custom order.`
                : isTaskOrderFixedBySort({
                      sortMode: taskSortMode,
                      taskId: draggingTask.id,
                      activeSiblings: getReorderSiblings(draggingTask),
                      allowPriorityChange: !draggingTask.parentId,
                    })
                  ? `"${draggingTask.text}" can't move in this sort order — switch to Manual in List Details to order freely.`
                  : draggingTask.parentId
                    ? `Moving "${draggingTask.text}" among tied sibling subtasks — switch to Manual in List Details to order freely.`
                    : `Moving "${draggingTask.text}" among tied tasks — switch to Manual in List Details to order freely.`}
            </Text>
          )}
        </View>
      ) : null}

      {isLoading && !rawTodos ? (
        <View style={{ paddingTop: 8 }}>
          <TaskCardSkeleton />
          <TaskCardSkeleton />
          <TaskCardSkeleton />
        </View>
      ) : (
        <FlatList
          data={taskRows}
          scrollEnabled={!draggingTask}
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
          keyExtractor={(row) => {
            if (row.kind === 'completed-header') return 'completed-header';
            if (row.kind === 'subtask-completed-header') {
              return `subtask-completed-header-${row.parentId}`;
            }
            return row.task.id;
          }}
          contentContainerStyle={{
            paddingBottom:
              getListBottomPadding(insets.bottom) +
              (isSelectionMode && selectedCount > 0 ? (hasActiveTimer ? 158 : 84) : 0),
          }}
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
          ListEmptyComponent={
            <View style={styles.emptyContainer}>
              {todosIsError ? (
                <>
                  <Text style={[styles.emptyTitle, { color: theme.textPrimary }]}>
                    Couldn&apos;t load tasks
                  </Text>
                  <Text style={[styles.emptySub, { color: theme.textMuted }]}>
                    Check your connection and try again.
                  </Text>
                  <TouchableOpacity
                    style={[styles.retryBtn, { backgroundColor: theme.accent }]}
                    onPress={() => refetch()}
                    accessibilityRole="button"
                    accessibilityLabel="Retry loading tasks"
                  >
                    <Text style={styles.retryBtnText}>Retry</Text>
                  </TouchableOpacity>
                </>
              ) : (
                <>
                  <Text style={[styles.emptyTitle, { color: theme.textPrimary }]}>
                    No tasks found
                  </Text>
                  <Text style={[styles.emptySub, { color: theme.textMuted }]}>
                    {canEdit
                      ? 'Tap the + button to add your first task to this list.'
                      : 'No tasks in this shared list yet.'}
                  </Text>
                </>
              )}
            </View>
          }
          renderItem={({ item: row }) => {
            const isSearching = search.trim().length > 0;
            if (row.kind === 'completed-header') {
              return (
                <CompletedSectionHeader
                  count={row.count}
                  expanded={isSearching ? true : completedOpen}
                  disabled={isSearching}
                  onToggle={() => {
                    triggerImpactHaptic();
                    setCompletedOpenListId(completedOpen ? null : listId);
                  }}
                />
              );
            }
            if (row.kind === 'subtask-completed-header') {
              return (
                <View style={styles.subtaskCompletedHeaderWrap}>
                  <CompletedSectionHeader
                    count={row.count}
                    expanded={row.expanded}
                    itemLabel="subtasks"
                    disabled={isSearching}
                    onToggle={() => {
                      triggerImpactHaptic();
                      toggleCompletedSubtasksExpanded(row.parentId);
                    }}
                  />
                </View>
              );
            }
            if (row.kind === 'subtask') {
              return (
                <TaskRow
                  item={row.task}
                  isSubtask
                  animateSubtaskEntry={animatingParentIds.has(row.parentId)}
                  parentTitle={row.parentTitle}
                  parentCompleted={row.parentCompleted}
                  searchQuery={search}
                  canEdit={canEdit}
                  isOwner={isOwner}
                  hasUnsavedDraft={hasNonExpiredRecoveredDraftForTodo(recoveredDrafts, row.task.id)}
                  isPending={isPendingId(row.task.id) || isStartPendingId(row.task.id)}
                  isSlowPending={
                    isSlowPendingId(row.task.id) ||
                    isSlowTaskUpdateId(row.task.id) ||
                    isSlowStartPendingId(row.task.id)
                  }
                  canDragPriority={false}
                  reorderMode={isReorderMode}
                  onRowLayout={handleRowLayout}
                  canDragReorder={canDragTaskToReorder({
                    canEdit,
                    sortMode: taskSortMode,
                    task: row.task,
                    activeSiblings: row.activeSiblings,
                  })}
                  isDraggingReorder={draggingTask?.id === row.task.id}
                  dragPreviewLabel={draggingTask?.id === row.task.id ? dragPreviewLabel : null}
                  onReorderDragStart={handleReorderDragStart}
                  onReorderDragMove={handleReorderDragMove}
                  onReorderDragEnd={handleReorderDragEnd}
                  onReorderDragCancel={handleReorderDragCancel}
                  onToggleCompleted={(task) => setCompleted(task)}
                  onToggleStart={canEdit ? handleToggleStart : undefined}
                  now={timerNow}
                  timeZone={localTimeZone}
                  onEdit={(task) => {
                    if (isTempTodoId(task.id)) return;
                    setEditingTask(task);
                  }}
                />
              );
            }
            if (isWishlist) {
              return (
                <WishlistItemCard
                  item={row.task}
                  isOwner={isOwner}
                  canEdit={canEdit && !isListArchived}
                  isWishlistSurpriseMode={hideClaimsFromOwner}
                  onEdit={(item) => {
                    setEditingWishlistItem(item);
                    setWishlistModalVisible(true);
                  }}
                  onDelete={(item) => {
                    void handleDeleteWishlistItem(item);
                  }}
                  onClaim={handleClaimWishlistItem}
                  onUnclaim={handleUnclaimWishlistItem}
                />
              );
            }
            const hasMatchingSubtask = isSearching
              ? (row.task.subtasks ?? []).some((st) =>
                  st.text.toLowerCase().includes(search.trim().toLowerCase()),
                )
              : false;
            const parentSubtasksExpanded = isSearching
              ? hasMatchingSubtask
              : expandedParentIds.has(row.task.id);
            return (
              <TaskRow
                item={row.task}
                searchQuery={search}
                subtasksExpanded={parentSubtasksExpanded}
                canEdit={canEdit}
                isOwner={isOwner}
                hasUnsavedDraft={hasNonExpiredRecoveredDraftForTodo(recoveredDrafts, row.task.id)}
                isPending={isPendingId(row.task.id) || isStartPendingId(row.task.id)}
                isSlowPending={
                  isSlowPendingId(row.task.id) ||
                  isSlowTaskUpdateId(row.task.id) ||
                  isSlowStartPendingId(row.task.id)
                }
                canDragPriority={canDragTaskForPriority({
                  canEdit,
                  sortMode: taskSortMode,
                  task: row.task,
                })}
                reorderMode={isReorderMode}
                onRowLayout={handleRowLayout}
                isDraggingPriority={
                  draggingTask?.id === row.task.id && dragPreviewPriority !== null
                }
                dragPreviewPriority={draggingTask?.id === row.task.id ? dragPreviewPriority : null}
                canDragReorder={canDragTaskToReorder({
                  canEdit,
                  sortMode: taskSortMode,
                  task: row.task,
                  activeSiblings: activeTopLevelTasks,
                })}
                isDraggingReorder={draggingTask?.id === row.task.id && dragPreviewPriority === null}
                dragPreviewLabel={draggingTask?.id === row.task.id ? dragPreviewLabel : null}
                onReorderDragStart={handleReorderDragStart}
                onReorderDragMove={handleReorderDragMove}
                onReorderDragEnd={handleReorderDragEnd}
                onReorderDragCancel={handleReorderDragCancel}
                onToggleCompleted={(task) => setCompleted(task)}
                onToggleStart={canEdit ? handleToggleStart : undefined}
                now={timerNow}
                timeZone={localTimeZone}
                onEdit={(task) => {
                  if (isTempTodoId(task.id)) return;
                  setEditingTask(task);
                }}
                onToggleSubtasksExpanded={
                  isSearching
                    ? undefined
                    : (task) => {
                        if (isTempTodoId(task.id)) return;
                        triggerImpactHaptic();
                        toggleSubtasksExpanded(task.id);
                      }
                }
                selectionMode={isSelectionMode}
                isSelected={selectedIds.has(row.task.id)}
                isSelectable={canSelectInList && !isTempTodoId(row.task.id)}
                onToggleSelect={(task) => toggleSelect(task.id)}
                onEnterSelectionMode={(task) => {
                  triggerImpactHaptic();
                  exitReorderMode();
                  enterSelectionMode(task.id);
                }}
              />
            );
          }}
        />
      )}

      {canEdit && !isSelectionMode && !isReorderMode && (
        <TouchableOpacity
          style={[styles.fab, { backgroundColor: theme.accent, bottom: fabBottom }]}
          onPress={() => {
            triggerImpactHaptic();
            if (isWishlist) {
              setEditingWishlistItem(null);
              setWishlistModalVisible(true);
            } else {
              setEditingTask(null);
              setCreatingSubtaskForParent(null);
              setModalVisible(true);
            }
          }}
          accessibilityRole="button"
          accessibilityLabel="Add task"
        >
          <Plus size={26} color="#FFFFFF" />
        </TouchableOpacity>
      )}

      <BulkActionBar
        visible={isSelectionMode && selectedCount > 0}
        selectedCount={selectedCount}
        isBusy={bulkBusy}
        availableLists={eligibleMoveLists}
        bottomOffset={
          hasActiveTimer ? FLOATING_TAB_BAR_HEIGHT + Math.max(insets.bottom, 12) + 74 : undefined
        }
        onComplete={() => void handleBulkComplete()}
        onReschedule={(reminderAt) => void handleBulkReschedule(reminderAt)}
        onMoveToList={(targetListId) => void handleBulkMove(targetListId)}
        onDelete={handleBulkDelete}
      />

      <TaskModal
        visible={modalVisible}
        isSubtask={Boolean(creatingSubtaskForParent)}
        parentTaskTitle={
          creatingSubtaskForParent
            ? (rawTodos?.find((t) => t.id === creatingSubtaskForParent.id)?.text ??
              creatingSubtaskForParent.text)
            : undefined
        }
        currentListId={listId}
        availableLists={allLists
          .filter(
            (l) => !l.archivedAt && (l.ownerId === user?.userId || l.shareMode === 'public_edit'),
          )
          .map((l) => ({ id: l.id, name: l.name }))}
        initialText={creatingSubtaskForParent ? undefined : activeNewTaskPrefill?.text}
        initialPriority={creatingSubtaskForParent ? undefined : activeNewTaskPrefill?.priority}
        initialReminderAt={
          creatingSubtaskForParent
            ? undefined
            : activeNewTaskPrefill?.dueDate
              ? new Date(`${activeNewTaskPrefill.dueDate}T09:00:00`).getTime()
              : undefined
        }
        onClose={() => {
          setModalVisible(false);
          setCreatingSubtaskForParent(null);
          setActiveNewTaskPrefill(null);
        }}
        onSave={(task) => {
          if (!canEdit) return;
          if (creatingSubtaskForParent) {
            expandParentForSubtask(creatingSubtaskForParent.id);
            createMutation.mutate({
              text: task.text,
              priority: task.priority,
              durationMinutes: task.durationMinutes ?? null,
              recurrence: 'none',
              parentId: creatingSubtaskForParent.id,
              listId,
            });
            return;
          }
          createMutation.mutate(task);
        }}
      />

      <ScanPhotoToTasksModal
        visible={scanPhotoVisible}
        lists={allLists
          .filter(
            (l) => !l.archivedAt && (l.ownerId === user?.userId || l.shareMode === 'public_edit'),
          )
          .map((l) => ({ id: l.id, name: l.name }))}
        onClose={() => setScanPhotoVisible(false)}
        onSaveTasks={(tasks) => {
          if (!canEdit) return;
          tasks.forEach((task) => {
            createMutation.mutate({
              text: task.notes ? `${task.title} — ${task.notes}` : task.title,
              priority: task.priority,
              recurrence: 'none',
              listId: task.suggestedListId ?? listId,
            });
          });
        }}
      />

      <TaskModal
        visible={!!editingTask}
        isEditing
        isSubtask={Boolean(editingTask?.parentId)}
        parentTaskTitle={
          editingTask?.parentId
            ? rawTodos?.find((t) => t.id === editingTask.parentId)?.text
            : undefined
        }
        taskId={editingTask?.id}
        currentListId={listId}
        availableLists={allLists
          .filter(
            (l) => !l.archivedAt && (l.ownerId === user?.userId || l.shareMode === 'public_edit'),
          )
          .map((l) => ({ id: l.id, name: l.name }))}
        initialText={editingTask?.text}
        initialPriority={editingTask?.priority}
        initialRecurrence={editingTask?.recurrence}
        initialDurationMinutes={editingTask?.durationMinutes}
        initialReminderAt={editingTask?.reminderAt}
        isCompleted={Boolean(editingTask?.completed)}
        isTimerRunning={Boolean(editingTask?.startedAt)}
        onStartTimer={
          editingTask &&
          canEdit &&
          !editingTask.completed &&
          !editingTask.startedAt &&
          !isTempTodoId(editingTask.id)
            ? () => {
                const at = Date.now();
                handleToggleStart(editingTask, at);
                setEditingTask((prev) =>
                  prev && prev.id === editingTask.id ? { ...prev, startedAt: at } : prev,
                );
              }
            : undefined
        }
        onAddSubtask={
          editingTask &&
          canEdit &&
          !editingTask.parentId &&
          !editingTask.completed &&
          !isTempTodoId(editingTask.id)
            ? () => {
                const parent = editingTask;
                setTimeout(() => {
                  if (!isMountedRef.current) return;
                  setCreatingSubtaskForParent(parent);
                  setModalVisible(true);
                }, 120);
              }
            : undefined
        }
        onAddSubtasksBatch={
          editingTask &&
          canEdit &&
          !editingTask.parentId &&
          !editingTask.completed &&
          !isTempTodoId(editingTask.id)
            ? (titles) => {
                expandParentForSubtask(editingTask.id);
                titles.forEach((title) => {
                  createMutation.mutate({
                    text: title,
                    priority: 'none',
                    durationMinutes: null,
                    recurrence: 'none',
                    parentId: editingTask.id,
                    listId,
                  });
                });
              }
            : undefined
        }
        recoveredDraft={editingTask ? (recoveredDrafts[editingTask.id] ?? null) : null}
        onDiscardDraft={() => editingTask && clearModalDraft(editingTask.id)}
        onClose={() => {
          const closedId = editingTask?.id;
          setEditingTask(null);
          notifyReopenedModalClosed(closedId);
        }}
        onSave={(updated, editMeta, saveOptions) => {
          if (!editingTask || !canEdit || isTempTodoId(editingTask.id)) return undefined;
          if (editMeta) {
            const hasListMove = Boolean(
              !editingTask.parentId &&
              editMeta.payload.listId &&
              editMeta.payload.listId !== listId,
            );
            if (editMeta.dirtyFields.length === 0 && !hasListMove) {
              if (recoveredDrafts[editingTask.id]) {
                clearModalDraft(editingTask.id);
              }
              return undefined;
            }
            const mutationVars = {
              id: editingTask.id,
              payload: editMeta.payload,
              modalDraft: {
                kind: editingTask.parentId ? ('subtask' as const) : ('task' as const),
                todoId: editingTask.id,
                listId,
                dirtyFields: editMeta.dirtyFields,
                draftValues: editMeta.draftValues,
                baseFields: editMeta.baseFields,
                fromDraftSavedAt: editMeta.fromDraftSavedAt,
              },
            };
            if (saveOptions?.waitForSave) {
              return new Promise<void>((resolve, reject) => {
                updateMutation.mutate(mutationVars, {
                  onSuccess: () => resolve(),
                  onError: (err) =>
                    reject(
                      err instanceof Error
                        ? err
                        : new Error(getErrorMessage(err, "Couldn't save task")),
                    ),
                });
              });
            }
            updateMutation.mutate(mutationVars);
            return undefined;
          }
          if (saveOptions?.waitForSave) {
            return new Promise<void>((resolve, reject) => {
              updateMutation.mutate(
                { id: editingTask.id, payload: updated },
                {
                  onSuccess: () => resolve(),
                  onError: (err) =>
                    reject(
                      err instanceof Error
                        ? err
                        : new Error(getErrorMessage(err, "Couldn't save task")),
                    ),
                },
              );
            });
          }
          updateMutation.mutate({ id: editingTask.id, payload: updated });
          return undefined;
        }}
        onDelete={() => {
          if (editingTask) {
            handleDeleteTask(editingTask);
          }
        }}
      />

      {onSelectList ? (
        <ListPickerSheet
          visible={showListPicker}
          onClose={() => setShowListPicker(false)}
          lists={allLists}
          activeListId={listId}
          onSelectList={onSelectList}
          onCreateList={onCreateList}
          onOpenListsManager={onSwitchLists}
        />
      ) : null}

      <ListOptionsModal
        visible={showListOptionsModal}
        list={listMeta ?? null}
        taskCount={structuredTodos.length}
        onClose={() => setShowListOptionsModal(false)}
        onSearchTasks={() => {
          triggerImpactHaptic();
          setSearchVisible(true);
        }}
        onSelectTasks={
          canSelectInList && selectableVisibleIds.length > 0
            ? () => {
                triggerImpactHaptic();
                exitReorderMode();
                enterSelectionMode();
              }
            : undefined
        }
        onReorderTasks={
          canReorderAny
            ? () => {
                triggerImpactHaptic();
                enterReorderMode();
              }
            : undefined
        }
        onToggleArchive={handleArchiveOrUnarchiveActiveList}
        onShareAccess={() => setShowShareListModal(true)}
        onEditDetails={() => setShowEditListModal(true)}
        onViewActivity={canViewActivity ? openActivity : undefined}
        onDeleteList={() => {
          if (!listMeta) return;
          triggerImpactHaptic();
          const isListOwner = listMeta.isOwner !== false;
          const title = isListOwner ? 'Delete List' : 'Request list deletion?';
          const message = isListOwner
            ? `Are you sure you want to delete "${listMeta.name}" and all its tasks?`
            : `Ask the owner to delete "${listMeta.name}"? They'll need to approve before the list is removed.`;
          showAppAlert(title, message, [
            { text: 'Cancel', style: 'cancel' },
            {
              text: isListOwner ? 'Delete' : 'Send request',
              style: 'destructive',
              onPress: () => {
                deleteActiveListMutation.mutate({
                  id: listId,
                  deletesDirectly: isListOwner,
                });
              },
            },
          ]);
        }}
      />

      <EditListModal
        visible={showEditListModal}
        list={listMeta ?? null}
        onClose={() => setShowEditListModal(false)}
      />

      <ShareListModal
        visible={showShareListModal}
        list={listMeta ?? null}
        onClose={() => setShowShareListModal(false)}
      />

      <WishlistItemModal
        visible={wishlistModalVisible}
        editingItem={editingWishlistItem}
        onClose={() => {
          setWishlistModalVisible(false);
          setEditingWishlistItem(null);
        }}
        onSave={(draft) => {
          void handleSaveWishlistItem(draft);
        }}
      />

      <MobileModal
        visible={showActivity}
        onRequestClose={closeActivity}
        keyboardAvoiding={false}
        overlayColor="rgba(0,0,0,0.45)"
        dismissAccessibilityLabel="Close activity"
        contentStyle={[
          styles.activitySheet,
          {
            backgroundColor: theme.surface,
            borderColor: theme.cardBorder,
            paddingBottom: getSheetBottomPadding(insets.bottom, spacing.lg),
          },
        ]}
      >
        <Text style={[styles.activityTitle, { color: theme.textPrimary }]}>Activity</Text>
        <Text style={[styles.activitySubtitle, { color: theme.textMuted }]}>
          Recent changes to this list (last 90 days). Only you can see this.
        </Text>
        {activityLoading && activityEntries.length === 0 ? (
          <ActivityIndicator color={theme.accent} style={{ marginVertical: 24 }} />
        ) : activityError && activityEntries.length === 0 ? (
          <TouchableOpacity
            onPress={() => void loadActivity(null, true)}
            accessibilityRole="button"
          >
            <Text style={[styles.activityEmpty, { color: theme.accent }]}>
              {"Couldn't load activity. Tap to retry."}
            </Text>
          </TouchableOpacity>
        ) : (
          <ScrollView
            style={styles.activityScroll}
            contentContainerStyle={{ paddingBottom: 16 }}
            overScrollMode="never"
            nestedScrollEnabled
          >
            {activityEntries.length === 0 ? (
              <Text style={[styles.activityEmpty, { color: theme.textMuted }]}>
                No activity yet on this list.
              </Text>
            ) : (
              activityEntries.map((entry) => (
                <View
                  key={entry.id}
                  style={[
                    styles.activityRow,
                    { backgroundColor: theme.inputBg, borderColor: theme.inputBorder },
                  ]}
                >
                  <View style={styles.activityRowHeader}>
                    <Text style={[styles.activityAction, { color: theme.textPrimary }]}>
                      {describeListActivityAction(entry.action)}
                    </Text>
                    <Text style={[styles.activityWhen, { color: theme.textMuted }]}>
                      {new Date(entry.createdAt).toLocaleString(undefined, {
                        month: 'short',
                        day: 'numeric',
                        hour: 'numeric',
                        minute: '2-digit',
                      })}
                    </Text>
                  </View>
                  <Text style={[styles.activityActor, { color: theme.textSecondary }]}>
                    {entry.actorLabel}
                    {entry.actorType !== 'owner' ? ` · ${entry.actorType}` : ''}
                  </Text>
                  {entry.summary ? (
                    <Text style={[styles.activitySummary, { color: theme.textMuted }]}>
                      {entry.summary}
                    </Text>
                  ) : null}
                  {entry.clientIp ? (
                    <Text style={[styles.activityIp, { color: theme.textMuted }]}>
                      IP {entry.clientIp}
                    </Text>
                  ) : null}
                </View>
              ))
            )}
            {activityHasMore && activityEntries.length > 0 ? (
              <TouchableOpacity
                style={[styles.activityLoadMore, { backgroundColor: theme.accentLight }]}
                disabled={activityLoading}
                onPress={() => {
                  const oldest = activityEntries[activityEntries.length - 1]?.createdAt;
                  if (oldest == null) return;
                  void loadActivity(oldest, false);
                }}
                accessibilityRole="button"
                accessibilityLabel="Load more activity"
              >
                <Text style={[styles.activityLoadMoreText, { color: theme.accent }]}>
                  {activityLoading ? 'Loading…' : 'Load more'}
                </Text>
              </TouchableOpacity>
            ) : null}
          </ScrollView>
        )}
        <View style={[styles.activityFooter, { backgroundColor: theme.surface }]}>
          <TouchableOpacity
            style={[styles.activityCloseBtn, { backgroundColor: theme.accent }]}
            onPress={closeActivity}
            accessibilityRole="button"
            accessibilityLabel="Close activity"
          >
            <Text style={styles.activityCloseText}>Close</Text>
          </TouchableOpacity>
        </View>
      </MobileModal>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    paddingHorizontal: spacing.md,
    paddingTop: spacing.sm,
  },
  centered: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  loadingText: {
    marginTop: spacing.sm,
    fontSize: typography.sm,
    fontWeight: '500',
  },
  subtaskCompletedHeaderWrap: {
    marginLeft: 24,
    paddingLeft: 10,
  },
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 16,
    borderWidth: 1,
    paddingHorizontal: 14,
    height: 46,
    gap: 8,
    marginBottom: 10,
  },
  headerIconBtn: {
    width: 36,
    height: 36,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  listHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginBottom: spacing.xs,
  },
  listHeaderActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 0,
  },
  selectionTitle: {
    flex: 1,
    fontSize: typography.lg,
    fontWeight: '800',
  },
  reorderHeaderTitle: {
    fontSize: typography.lg,
    fontWeight: '800',
  },
  reorderHeaderHint: {
    fontSize: typography.xs,
    fontWeight: '500',
    marginTop: 2,
  },
  headerTextBtn: {
    minHeight: 36,
    paddingHorizontal: 8,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTextBtnLabel: {
    fontSize: typography.sm,
    fontWeight: '700',
  },
  listTitle: {
    fontSize: typography.xl,
    fontWeight: '800',
    letterSpacing: -0.3,
  },
  ownershipText: {
    fontSize: typography.sm,
    fontWeight: '500',
    marginTop: 2,
  },
  searchCloseText: {
    fontSize: typography.sm,
    fontWeight: '600',
  },
  activitySheet: {
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    borderWidth: 1,
    paddingHorizontal: spacing.md,
    paddingTop: spacing.md,
    paddingBottom: spacing.lg,
    maxHeight: '80%',
    overflow: 'hidden',
  },
  activityTitle: {
    fontSize: typography.lg,
    fontWeight: '800',
  },
  activitySubtitle: {
    fontSize: typography.xs,
    fontWeight: '500',
    marginTop: 4,
    marginBottom: spacing.sm,
  },
  activityScroll: {
    maxHeight: 420,
    flexShrink: 1,
    overflow: 'hidden',
  },
  activityFooter: {
    flexShrink: 0,
  },
  activityEmpty: {
    fontSize: typography.sm,
    textAlign: 'center',
    paddingVertical: 24,
  },
  activityRow: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    marginBottom: 8,
    gap: 4,
  },
  activityRowHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 8,
  },
  activityAction: {
    fontSize: typography.sm,
    fontWeight: '700',
    flex: 1,
  },
  activityWhen: {
    fontSize: typography.xs,
    fontWeight: '500',
  },
  activityActor: {
    fontSize: typography.xs,
    fontWeight: '600',
  },
  activitySummary: {
    fontSize: typography.xs,
    fontWeight: '500',
  },
  activityIp: {
    fontSize: typography.xs,
    fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
  },
  activityLoadMore: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 12,
    borderRadius: 12,
    marginTop: 4,
    minHeight: MIN_TOUCH_TARGET,
  },
  activityLoadMoreText: {
    fontSize: typography.sm,
    fontWeight: '700',
  },
  activityCloseBtn: {
    marginTop: spacing.sm,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 14,
    borderRadius: 14,
    minHeight: MIN_TOUCH_TARGET,
  },
  activityCloseText: {
    color: '#FFFFFF',
    fontSize: typography.sm,
    fontWeight: '800',
  },
  offlineBanner: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
    marginBottom: 10,
  },
  offlineText: {
    fontSize: typography.xs,
    fontWeight: '600',
    textAlign: 'center',
  },
  priorityDropBar: {
    position: 'absolute',
    top: spacing.sm,
    left: spacing.md,
    right: spacing.md,
    zIndex: 20,
    elevation: 6,
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 8,
  },
  priorityDropLabel: {
    fontSize: typography.xs,
    fontWeight: '700',
  },
  priorityDropChips: {
    flexDirection: 'row',
    gap: 8,
  },
  priorityDropChip: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderRadius: 10,
    paddingVertical: 6,
  },
  priorityDropChipText: {
    fontSize: typography.xs,
    fontWeight: '700',
  },
  reorderHintText: {
    fontSize: typography.xs,
    lineHeight: 16,
  },
  searchInputWrapper: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 16,
    borderWidth: 1,
    paddingHorizontal: 14,
    height: 46,
    gap: 8,
  },
  searchInput: {
    flex: 1,
    minWidth: 0,
    fontSize: typography.sm,
    height: '100%',
  },
  iconBtn: {
    width: MIN_TOUCH_TARGET + 2,
    height: MIN_TOUCH_TARGET + 2,
    borderRadius: 16,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyContainer: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 60,
  },
  emptyTitle: {
    fontSize: typography.lg,
    fontWeight: '700',
    marginBottom: 6,
  },
  emptySub: {
    fontSize: typography.sm,
    textAlign: 'center',
    maxWidth: 240,
  },
  retryBtn: {
    marginTop: spacing.md,
    paddingHorizontal: 20,
    paddingVertical: 12,
    borderRadius: 12,
    minHeight: MIN_TOUCH_TARGET,
    justifyContent: 'center',
  },
  retryBtnText: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
  fab: {
    position: 'absolute',
    right: 20,
    bottom: getFabBottomOffset(0),
    width: 56,
    height: 56,
    borderRadius: 28,
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 8,
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.25,
    shadowRadius: 12,
  },
  pendingRequestsPanel: {
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.sm,
    marginBottom: spacing.sm,
    gap: 8,
  },
  pendingRequestsTitle: {
    fontSize: typography.xs,
    fontWeight: '800',
    textTransform: 'uppercase',
    letterSpacing: 0.4,
  },
  pendingRequestRow: {
    gap: 8,
  },
  pendingRequestLabel: {
    fontSize: typography.sm,
    fontWeight: '600',
  },
  pendingRequestActions: {
    flexDirection: 'row',
    gap: 8,
  },
  pendingActionBtn: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
    minHeight: MIN_TOUCH_TARGET - 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pendingActionApproveText: {
    color: '#FFFFFF',
    fontSize: typography.sm,
    fontWeight: '700',
  },
  pendingActionDeclineText: {
    fontSize: typography.sm,
    fontWeight: '700',
  },
  archiveBanner: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: spacing.xs,
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.sm,
    marginBottom: spacing.sm,
  },
  archiveBannerText: {
    flex: 1,
    minWidth: 160,
    fontSize: typography.sm,
    fontWeight: '600',
  },
  archiveBannerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  archiveBannerBtn: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
    minHeight: MIN_TOUCH_TARGET - 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  archiveBannerBtnText: {
    color: '#FFFFFF',
    fontSize: typography.sm,
    fontWeight: '700',
  },
  archiveBannerDismissBtn: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
    minHeight: MIN_TOUCH_TARGET - 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  archiveBannerDismissText: {
    fontSize: typography.sm,
    fontWeight: '600',
  },
  overdueTriageBanner: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.xs,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: spacing.sm,
    paddingVertical: 8,
    marginBottom: spacing.sm,
  },
  overdueTriageLabel: {
    fontSize: typography.xs,
    fontWeight: '800',
  },
  overdueTriageActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  overdueTriageBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
    minHeight: 32,
    alignItems: 'center',
    justifyContent: 'center',
  },
  overdueTriageBtnText: {
    fontSize: typography.xs,
    fontWeight: '700',
  },
  wishlistHeaderRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 6,
    marginTop: 4,
  },
  wishlistHeaderBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    borderWidth: 1,
  },
  wishlistHeaderBadgeText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#10b981',
  },
  wishlistShareBtn: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    borderWidth: 1,
  },
  wishlistShareBtnText: {
    fontSize: 11,
    fontWeight: '700',
  },
});
