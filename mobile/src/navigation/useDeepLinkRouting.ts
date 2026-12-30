import { useCallback, useEffect, useRef, useState } from 'react';
import * as Linking from 'expo-linking';
import { setNotificationNavigationHandler } from '../services/accountSwitchBridge';
import { subscribeToTaskCompleteRequests } from '../services/taskCompleteRequests';
import type { SettingsSectionId } from '../screens/SettingsScreen';
import {
  parseDeepLinkUrl,
  type DeepLinkAction,
  type ParsedDeepLink,
  type PriorityLevel,
  type SelectableWidgetName,
  type SmartViewKind,
  type SmartViewTask,
  type TodoList,
} from '../shared';
import { mapDeepLinkSettingsSection, type TabRouteName } from './navigationRoutes';
import { useDeferredNewListRequest } from './useDeferredNewListRequest';

export interface NewTaskRequest {
  id: number;
  listId: string | null;
  prefill?: { text?: string; priority?: PriorityLevel; dueDate?: string };
}

export interface PickWidgetListRequest {
  id: number;
  widgetName: SelectableWidgetName;
}

export interface OpenTaskRequest {
  id: number;
  listId: string;
  taskId: string;
  complete?: boolean;
}

interface PendingTimerRequest {
  id: number;
  taskId: string;
  action: DeepLinkAction | null;
}

interface PendingTaskOnlyRequest {
  id: number;
  taskId: string;
  action: DeepLinkAction | null;
  isColdStart: boolean;
}

interface PendingWishlistRequest {
  id: number;
  isColdStart: boolean;
}

export interface UseDeepLinkRoutingOptions {
  userId?: string;
  allListsData: TodoList[];
  allListsFetched: boolean;
  allSmartSourceTodos: SmartViewTask[];
  smartViewsLoading: boolean;
  toggleSmartTimer: (task: SmartViewTask) => Promise<void> | void;
  applyDeepLinkedList: (listId: string, options?: { isColdStart?: boolean }) => void;
  switchToTab: (tab: TabRouteName, options?: { resetHistory?: boolean }) => void;
  setActiveSmartView: (kind: SmartViewKind | null) => void;
  setActiveTimeInsights: (active: boolean) => void;
}

interface RouteContext {
  parsed: ParsedDeepLink;
  requestId: number;
  isColdStart: boolean;
  resetHistory: boolean;
}

interface DeepLinkDispatchDeps {
  allSmartSourceTodosRef: React.MutableRefObject<SmartViewTask[]>;
  allListsDataRef: React.MutableRefObject<TodoList[]>;
  toggleSmartTimerRef: React.MutableRefObject<(task: SmartViewTask) => Promise<void> | void>;
  applyDeepLinkedList: (listId: string, options?: { isColdStart?: boolean }) => void;
  switchToTab: (tab: TabRouteName, options?: { resetHistory?: boolean }) => void;
  setActiveSmartView: (kind: SmartViewKind | null) => void;
  setActiveTimeInsights: (active: boolean) => void;
  setNewTaskRequest: (req: NewTaskRequest | null) => void;
  setOpenTaskRequest: (req: OpenTaskRequest | null) => void;
  setPickWidgetListRequest: (req: PickWidgetListRequest | null) => void;
  setCalendarDateRequest: (req: { id: number; date: string } | null) => void;
  setSettingsSectionRequest: (req: { id: number; section: SettingsSectionId } | null) => void;
  setListsSearchQueryRequest: (req: { id: number; query: string } | null) => void;
  setNewListRequestId: (id: number | null) => void;
  setShowArchivedRequestId: (id: number | null) => void;
  setPendingTimerTaskRequest: (req: PendingTimerRequest | null) => void;
  setPendingTaskOnlyRequest: (req: PendingTaskOnlyRequest | null) => void;
  setPendingWishlistRequest: (req: PendingWishlistRequest | null) => void;
}

function shouldToggleTimerForAction(task: SmartViewTask, action: DeepLinkAction | null): boolean {
  const isRunning = task.startedAt != null && !task.completed;
  if (action === 'toggleTimer' || action === null) return true;
  if (action === 'startTimer') return !isRunning;
  return action === 'stopTimer' && isRunning;
}

function isStandardSmartView(view: string): view is SmartViewKind {
  return view === 'today' || view === 'upcoming' || view === 'overdue' || view === 'unscheduled';
}

function isTimerAction(action: DeepLinkAction | null): boolean {
  return action === 'toggleTimer' || action === 'startTimer' || action === 'stopTimer';
}

function findActiveWishlist(lists: readonly TodoList[]): TodoList | undefined {
  return lists.find((l) => l.isWishlist && !l.archivedAt && !l.isArchived);
}

function buildNewTaskRequest(requestId: number, parsed: ParsedDeepLink): NewTaskRequest {
  return {
    id: requestId,
    listId: parsed.listId ?? null,
    ...(parsed.quickAdd
      ? {
          prefill: {
            text: parsed.quickAdd.text,
            priority: parsed.quickAdd.priority,
            dueDate: parsed.quickAdd.due,
          },
        }
      : {}),
  };
}

function clearListsSubViews(deps: DeepLinkDispatchDeps): void {
  deps.setActiveSmartView(null);
  deps.setActiveTimeInsights(false);
}

function tryDispatchListsDirect(ctx: RouteContext, deps: DeepLinkDispatchDeps): boolean {
  const { parsed, requestId, resetHistory } = ctx;
  if (parsed.action === 'pickPinnedList' || parsed.action === 'pickWidgetList') {
    const widgetName: SelectableWidgetName =
      parsed.action === 'pickPinnedList'
        ? 'PinnedListWidget'
        : (parsed.widgetName ?? 'CurrentListWidget');
    clearListsSubViews(deps);
    deps.switchToTab('lists', { resetHistory });
    deps.setPickWidgetListRequest({ id: requestId, widgetName });
    return true;
  }
  if (parsed.feature === 'search') {
    clearListsSubViews(deps);
    deps.switchToTab('lists', { resetHistory });
    deps.setListsSearchQueryRequest({ id: requestId, query: parsed.query ?? '' });
    return true;
  }
  return false;
}

function tryDispatchCalendarTarget(ctx: RouteContext, deps: DeepLinkDispatchDeps): boolean {
  const { parsed, requestId, resetHistory } = ctx;
  if (parsed.action !== 'openCalendar' && parsed.tab !== 'calendar') return false;
  deps.switchToTab('calendar', { resetHistory });
  if (parsed.date) deps.setCalendarDateRequest({ id: requestId, date: parsed.date });
  return true;
}

function tryDispatchNotificationsTarget(ctx: RouteContext, deps: DeepLinkDispatchDeps): boolean {
  const { parsed, requestId, resetHistory } = ctx;
  if (parsed.feature !== 'notifications' && parsed.feature !== 'reminders') return false;
  deps.switchToTab('settings', { resetHistory });
  deps.setSettingsSectionRequest({ id: requestId, section: 'notifications' });
  return true;
}

function tryDispatchSettingsTarget(ctx: RouteContext, deps: DeepLinkDispatchDeps): boolean {
  const { parsed, requestId, resetHistory } = ctx;
  if (parsed.tab !== 'settings') return false;
  deps.switchToTab('settings', { resetHistory });
  if (parsed.settingsSection) {
    deps.setSettingsSectionRequest({
      id: requestId,
      section: mapDeepLinkSettingsSection(parsed.settingsSection),
    });
  }
  return true;
}

function dispatchTimerLink(ctx: RouteContext, deps: DeepLinkDispatchDeps): void {
  const taskId = ctx.parsed.taskId;
  if (!taskId) return;
  const targetTask = deps.allSmartSourceTodosRef.current.find((t) => t.id === taskId);
  if (!targetTask) {
    deps.setPendingTimerTaskRequest({ id: ctx.requestId, taskId, action: ctx.parsed.action });
    return;
  }
  if (shouldToggleTimerForAction(targetTask, ctx.parsed.action)) {
    void deps.toggleSmartTimerRef.current(targetTask);
  }
}

function dispatchViewLink(ctx: RouteContext, deps: DeepLinkDispatchDeps): void {
  const view = ctx.parsed.view;
  if (!view) return;
  if (view === 'insights') {
    deps.setActiveSmartView(null);
    deps.setActiveTimeInsights(true);
    deps.switchToTab('lists', { resetHistory: ctx.resetHistory });
    return;
  }
  if (isStandardSmartView(view)) {
    deps.setActiveTimeInsights(false);
    deps.setActiveSmartView(view);
    deps.switchToTab('lists', { resetHistory: ctx.resetHistory });
    return;
  }
  if (view === 'wishlist') {
    const wishlist = findActiveWishlist(deps.allListsDataRef.current);
    if (wishlist) {
      clearListsSubViews(deps);
      deps.applyDeepLinkedList(wishlist.id, { isColdStart: ctx.isColdStart });
      return;
    }
    deps.setPendingWishlistRequest({ id: ctx.requestId, isColdStart: ctx.isColdStart });
  }
  deps.switchToTab('lists', { resetHistory: ctx.resetHistory });
}

function dispatchTaskTarget(ctx: RouteContext, deps: DeepLinkDispatchDeps): void {
  const { parsed, requestId, isColdStart } = ctx;
  const taskId = parsed.taskId;
  if (!taskId) return;
  const resolvedListId =
    parsed.listId ??
    deps.allSmartSourceTodosRef.current.find((t) => t.id === taskId)?.listId ??
    null;
  if (!resolvedListId) {
    deps.setPendingTaskOnlyRequest({
      id: requestId,
      taskId,
      action: parsed.action,
      isColdStart,
    });
    return;
  }
  if (!parsed.listId) {
    clearListsSubViews(deps);
    deps.applyDeepLinkedList(resolvedListId, { isColdStart });
  }
  deps.setNewTaskRequest(null);
  deps.setOpenTaskRequest({
    id: requestId,
    listId: resolvedListId,
    taskId,
    ...(parsed.action === 'completeTask' ? { complete: true } : {}),
  });
}

function dispatchListOrTaskLink(ctx: RouteContext, deps: DeepLinkDispatchDeps): void {
  const { parsed, requestId, isColdStart, resetHistory } = ctx;
  if (parsed.listId) {
    clearListsSubViews(deps);
    deps.applyDeepLinkedList(parsed.listId, { isColdStart });
  } else if (parsed.tab === 'tasks') {
    clearListsSubViews(deps);
    deps.switchToTab('tasks', { resetHistory });
  }

  if (parsed.action === 'newTask') {
    clearListsSubViews(deps);
    if (!parsed.listId) deps.switchToTab('tasks', { resetHistory });
    deps.setOpenTaskRequest(null);
    deps.setNewTaskRequest(buildNewTaskRequest(requestId, parsed));
    return;
  }
  if (parsed.taskId) {
    dispatchTaskTarget(ctx, deps);
    return;
  }
  if (parsed.view) dispatchViewLink(ctx, deps);
}

function isReservedDeepLink(parsed: ParsedDeepLink): boolean {
  return Boolean(parsed.feature === 'plan' || parsed.feature === 'voice' || parsed.inviteToken);
}

type DeepLinkHandler = (ctx: RouteContext, deps: DeepLinkDispatchDeps) => boolean;

function tryDispatchReservedLink(ctx: RouteContext): boolean {
  return isReservedDeepLink(ctx.parsed);
}

function tryDispatchTimerRoute(ctx: RouteContext, deps: DeepLinkDispatchDeps): boolean {
  const { parsed } = ctx;
  if (parsed.feature !== 'timer' && !(parsed.taskId && isTimerAction(parsed.action))) {
    return false;
  }
  dispatchTimerLink(ctx, deps);
  return true;
}

function tryDispatchListsTabRoute(ctx: RouteContext, deps: DeepLinkDispatchDeps): boolean {
  const { parsed, requestId, resetHistory } = ctx;
  if (parsed.tab !== 'lists') return false;
  clearListsSubViews(deps);
  deps.switchToTab('lists', { resetHistory });
  if (parsed.action === 'newList') deps.setNewListRequestId(requestId);
  if (parsed.archived) deps.setShowArchivedRequestId(requestId);
  return true;
}

function tryDispatchStandaloneViewRoute(ctx: RouteContext, deps: DeepLinkDispatchDeps): boolean {
  const { parsed } = ctx;
  if (!parsed.view || parsed.listId || parsed.taskId) return false;
  dispatchViewLink(ctx, deps);
  return true;
}

const DEEP_LINK_HANDLERS: readonly DeepLinkHandler[] = [
  tryDispatchListsDirect,
  tryDispatchCalendarTarget,
  tryDispatchSettingsTarget,
  tryDispatchNotificationsTarget,
  tryDispatchReservedLink,
  tryDispatchTimerRoute,
  tryDispatchListsTabRoute,
  tryDispatchStandaloneViewRoute,
];

function dispatchDeepLinkTarget(
  url: string | null,
  deps: DeepLinkDispatchDeps,
  opts?: { isColdStart?: boolean },
): void {
  if (!url) return;
  const isColdStart = Boolean(opts?.isColdStart);
  const ctx: RouteContext = {
    parsed: parseDeepLinkUrl(url),
    requestId: Date.now(),
    isColdStart,
    resetHistory: isColdStart,
  };
  const handled = DEEP_LINK_HANDLERS.some((handler) => handler(ctx, deps));
  if (!handled) dispatchListOrTaskLink(ctx, deps);
}

interface PendingResolutionOptions {
  userId?: string;
  allListsData: TodoList[];
  allListsFetched: boolean;
  allSmartSourceTodos: SmartViewTask[];
  smartViewsLoading: boolean;
  toggleSmartTimerRef: React.MutableRefObject<(task: SmartViewTask) => Promise<void> | void>;
  applyDeepLinkedList: (listId: string, options?: { isColdStart?: boolean }) => void;
  setActiveSmartView: (kind: SmartViewKind | null) => void;
  setActiveTimeInsights: (active: boolean) => void;
  setNewTaskRequest: (req: NewTaskRequest | null) => void;
  setOpenTaskRequest: (req: OpenTaskRequest | null) => void;
  pendingTimerTaskRequest: PendingTimerRequest | null;
  setPendingTimerTaskRequest: React.Dispatch<React.SetStateAction<PendingTimerRequest | null>>;
  pendingTaskOnlyRequest: PendingTaskOnlyRequest | null;
  setPendingTaskOnlyRequest: React.Dispatch<React.SetStateAction<PendingTaskOnlyRequest | null>>;
  pendingWishlistRequest: PendingWishlistRequest | null;
  setPendingWishlistRequest: React.Dispatch<React.SetStateAction<PendingWishlistRequest | null>>;
}

function shouldWaitForPendingTask(options: {
  hasTarget: boolean;
  allListsFetched: boolean;
  hasAnyTodos: boolean;
}): boolean {
  return !options.hasTarget && !(options.allListsFetched && options.hasAnyTodos);
}

function usePendingTimerEffect(opts: PendingResolutionOptions): void {
  const {
    pendingTimerTaskRequest: req,
    allSmartSourceTodos,
    allListsFetched,
    setPendingTimerTaskRequest,
    toggleSmartTimerRef,
  } = opts;
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = () => {
      if (!req || !opts.userId || opts.smartViewsLoading) return;
      const targetTask = allSmartSourceTodos.find((t) => t.id === req.taskId);
      if (
        shouldWaitForPendingTask({
          hasTarget: Boolean(targetTask),
          allListsFetched,
          hasAnyTodos: allSmartSourceTodos.length > 0,
        })
      ) {
        return;
      }
      timer = setTimeout(() => {
        setPendingTimerTaskRequest((cur) => (cur?.id === req.id ? null : cur));
        if (targetTask && shouldToggleTimerForAction(targetTask, req.action)) {
          void toggleSmartTimerRef.current(targetTask);
        }
      }, 0);
    };
    schedule();
    return () => {
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [
    allListsFetched,
    allSmartSourceTodos,
    opts.smartViewsLoading,
    opts.userId,
    req,
    setPendingTimerTaskRequest,
    toggleSmartTimerRef,
  ]);
}

function usePendingTaskOnlyEffect(opts: PendingResolutionOptions): void {
  const {
    pendingTaskOnlyRequest: req,
    allSmartSourceTodos,
    allListsFetched,
    setPendingTaskOnlyRequest,
    setActiveSmartView,
    setActiveTimeInsights,
    applyDeepLinkedList,
    setNewTaskRequest,
    setOpenTaskRequest,
  } = opts;
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = () => {
      if (!req || !opts.userId || opts.smartViewsLoading) return;
      const targetTask = allSmartSourceTodos.find((t) => t.id === req.taskId);
      if (
        shouldWaitForPendingTask({
          hasTarget: Boolean(targetTask),
          allListsFetched,
          hasAnyTodos: allSmartSourceTodos.length > 0,
        })
      ) {
        return;
      }
      timer = setTimeout(() => {
        setPendingTaskOnlyRequest((cur) => (cur?.id === req.id ? null : cur));
        if (!targetTask) return;
        setActiveSmartView(null);
        setActiveTimeInsights(false);
        applyDeepLinkedList(targetTask.listId, { isColdStart: req.isColdStart });
        setNewTaskRequest(null);
        setOpenTaskRequest({
          id: req.id,
          listId: targetTask.listId,
          taskId: targetTask.id,
          ...(req.action === 'completeTask' ? { complete: true } : {}),
        });
      }, 0);
    };
    schedule();
    return () => {
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [
    allListsFetched,
    allSmartSourceTodos,
    applyDeepLinkedList,
    opts.smartViewsLoading,
    opts.userId,
    req,
    setActiveSmartView,
    setActiveTimeInsights,
    setNewTaskRequest,
    setOpenTaskRequest,
    setPendingTaskOnlyRequest,
  ]);
}

function usePendingWishlistEffect(opts: PendingResolutionOptions): void {
  const {
    pendingWishlistRequest: req,
    allListsData,
    setPendingWishlistRequest,
    setActiveSmartView,
    setActiveTimeInsights,
    applyDeepLinkedList,
  } = opts;
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const schedule = () => {
      if (!req || !opts.userId || !opts.allListsFetched) return;
      const wishlist = findActiveWishlist(allListsData);
      timer = setTimeout(() => {
        setPendingWishlistRequest((cur) => (cur?.id === req.id ? null : cur));
        if (!wishlist) return;
        setActiveSmartView(null);
        setActiveTimeInsights(false);
        applyDeepLinkedList(wishlist.id, { isColdStart: req.isColdStart });
      }, 0);
    };
    schedule();
    return () => {
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [
    allListsData,
    applyDeepLinkedList,
    opts.allListsFetched,
    opts.userId,
    req,
    setActiveSmartView,
    setActiveTimeInsights,
    setPendingWishlistRequest,
  ]);
}

function usePendingDeepLinkEffects(opts: PendingResolutionOptions): void {
  usePendingTimerEffect(opts);
  usePendingTaskOnlyEffect(opts);
  usePendingWishlistEffect(opts);
}

function useDeepLinkSubscriptions(options: {
  handleDeepLink: (url: string | null, opts?: { isColdStart?: boolean }) => void;
  applyDeepLinkedList: (listId: string, opts?: { isColdStart?: boolean }) => void;
  setNewTaskRequest: (req: NewTaskRequest | null) => void;
  setOpenTaskRequest: (req: OpenTaskRequest | null) => void;
}): void {
  const { handleDeepLink, applyDeepLinkedList, setNewTaskRequest, setOpenTaskRequest } = options;

  useEffect(
    () => subscribeToTaskCompleteRequests((url) => handleDeepLink(url, { isColdStart: false })),
    [handleDeepLink],
  );

  useEffect(() => {
    setNotificationNavigationHandler((target) => {
      if (!target.listId) return;
      applyDeepLinkedList(target.listId, { isColdStart: false });
      if (!target.todoId) return;
      setNewTaskRequest(null);
      setOpenTaskRequest({ id: Date.now(), listId: target.listId, taskId: target.todoId });
    });
    return () => setNotificationNavigationHandler(null);
  }, [applyDeepLinkedList, setNewTaskRequest, setOpenTaskRequest]);

  useEffect(() => {
    void Linking.getInitialURL().then((url) => {
      handleDeepLink(url, { isColdStart: true });
    });
    const subscription = Linking.addEventListener('url', (event) => {
      handleDeepLink(event.url, { isColdStart: false });
    });
    return () => subscription.remove();
  }, [handleDeepLink]);
}

function useDeepLinkRequestState(userId?: string) {
  const [newTaskRequest, setNewTaskRequest] = useState<NewTaskRequest | null>(null);
  const [openTaskRequest, setOpenTaskRequest] = useState<OpenTaskRequest | null>(null);
  const [pickWidgetListRequest, setPickWidgetListRequest] = useState<PickWidgetListRequest | null>(
    null,
  );
  const [calendarDateRequest, setCalendarDateRequest] = useState<{
    id: number;
    date: string;
  } | null>(null);
  const [settingsSectionRequest, setSettingsSectionRequest] = useState<{
    id: number;
    section: SettingsSectionId;
  } | null>(null);
  const [listsSearchQueryRequest, setListsSearchQueryRequest] = useState<{
    id: number;
    query: string;
  } | null>(null);
  const [newListRequestId, setNewListRequestId] = useState<number | null>(null);
  const [showArchivedRequestId, setShowArchivedRequestId] = useState<number | null>(null);
  const [pendingTimerTaskRequest, setPendingTimerTaskRequest] =
    useState<PendingTimerRequest | null>(null);
  const [pendingTaskOnlyRequest, setPendingTaskOnlyRequest] =
    useState<PendingTaskOnlyRequest | null>(null);
  const [pendingWishlistRequest, setPendingWishlistRequest] =
    useState<PendingWishlistRequest | null>(null);

  const requestNewList = useCallback(
    () => setNewListRequestId((prev) => Math.max(Date.now(), (prev ?? 0) + 1)),
    [],
  );
  const requestNewListDeferred = useDeferredNewListRequest(requestNewList, userId);

  return {
    newTaskRequest,
    setNewTaskRequest,
    clearNewTaskRequest: useCallback(() => setNewTaskRequest(null), []),
    openTaskRequest,
    setOpenTaskRequest,
    clearOpenTaskRequest: useCallback(() => setOpenTaskRequest(null), []),
    pickWidgetListRequest,
    setPickWidgetListRequest,
    clearPickWidgetListRequest: useCallback(() => setPickWidgetListRequest(null), []),
    calendarDateRequest,
    setCalendarDateRequest,
    clearCalendarDateRequest: useCallback(() => setCalendarDateRequest(null), []),
    settingsSectionRequest,
    setSettingsSectionRequest,
    clearSettingsSectionRequest: useCallback(() => setSettingsSectionRequest(null), []),
    listsSearchQueryRequest,
    setListsSearchQueryRequest,
    clearListsSearchQueryRequest: useCallback(() => setListsSearchQueryRequest(null), []),
    newListRequestId,
    setNewListRequestId,
    requestNewList,
    requestNewListDeferred,
    clearNewListRequest: useCallback(() => setNewListRequestId(null), []),
    showArchivedRequestId,
    setShowArchivedRequestId,
    clearShowArchivedRequest: useCallback(() => setShowArchivedRequestId(null), []),
    pendingTimerTaskRequest,
    setPendingTimerTaskRequest,
    pendingTaskOnlyRequest,
    setPendingTaskOnlyRequest,
    pendingWishlistRequest,
    setPendingWishlistRequest,
  };
}

export function useDeepLinkRouting(options: UseDeepLinkRoutingOptions) {
  const reqs = useDeepLinkRequestState(options.userId);
  const allSmartSourceTodosRef = useRef(options.allSmartSourceTodos);
  const allListsDataRef = useRef(options.allListsData);
  const toggleSmartTimerRef = useRef(options.toggleSmartTimer);

  useEffect(() => {
    allSmartSourceTodosRef.current = options.allSmartSourceTodos;
    allListsDataRef.current = options.allListsData;
    toggleSmartTimerRef.current = options.toggleSmartTimer;
  }, [options.allSmartSourceTodos, options.allListsData, options.toggleSmartTimer]);

  const handleDeepLink = useCallback(
    (url: string | null, opts?: { isColdStart?: boolean }) => {
      dispatchDeepLinkTarget(
        url,
        {
          allSmartSourceTodosRef,
          allListsDataRef,
          toggleSmartTimerRef,
          applyDeepLinkedList: options.applyDeepLinkedList,
          switchToTab: options.switchToTab,
          setActiveSmartView: options.setActiveSmartView,
          setActiveTimeInsights: options.setActiveTimeInsights,
          ...reqs,
        },
        opts,
      );
    },
    [
      options.applyDeepLinkedList,
      options.setActiveSmartView,
      options.setActiveTimeInsights,
      options.switchToTab,
      reqs,
    ],
  );

  usePendingDeepLinkEffects({
    ...options,
    toggleSmartTimerRef,
    ...reqs,
  });

  useDeepLinkSubscriptions({
    handleDeepLink,
    applyDeepLinkedList: options.applyDeepLinkedList,
    setNewTaskRequest: reqs.setNewTaskRequest,
    setOpenTaskRequest: reqs.setOpenTaskRequest,
  });

  return {
    newTaskRequest: reqs.newTaskRequest,
    setNewTaskRequest: reqs.setNewTaskRequest,
    clearNewTaskRequest: reqs.clearNewTaskRequest,
    openTaskRequest: reqs.openTaskRequest,
    setOpenTaskRequest: reqs.setOpenTaskRequest,
    clearOpenTaskRequest: reqs.clearOpenTaskRequest,
    pickWidgetListRequest: reqs.pickWidgetListRequest,
    clearPickWidgetListRequest: reqs.clearPickWidgetListRequest,
    calendarDateRequest: reqs.calendarDateRequest,
    clearCalendarDateRequest: reqs.clearCalendarDateRequest,
    settingsSectionRequest: reqs.settingsSectionRequest,
    clearSettingsSectionRequest: reqs.clearSettingsSectionRequest,
    listsSearchQueryRequest: reqs.listsSearchQueryRequest,
    clearListsSearchQueryRequest: reqs.clearListsSearchQueryRequest,
    newListRequestId: reqs.newListRequestId,
    requestNewList: reqs.requestNewList,
    requestNewListDeferred: reqs.requestNewListDeferred,
    clearNewListRequest: reqs.clearNewListRequest,
    showArchivedRequestId: reqs.showArchivedRequestId,
    clearShowArchivedRequest: reqs.clearShowArchivedRequest,
  };
}
