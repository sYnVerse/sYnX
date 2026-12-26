import { useCallback, useEffect, useRef, useState } from "react";
import * as Linking from "expo-linking";
import { setNotificationNavigationHandler } from "../services/accountSwitchBridge";
import { subscribeToTaskCompleteRequests } from "../services/taskCompleteRequests";
import type { SettingsSectionId } from "../screens/SettingsScreen";
import {
  parseDeepLinkUrl,
  type DeepLinkAction,
  type ParsedDeepLink,
  type PriorityLevel,
  type SmartViewKind,
  type SmartViewTask,
  type TodoList,
} from "../shared";
import {
  mapDeepLinkSettingsSection,
  type TabRouteName,
} from "./navigationRoutes";

export interface NewTaskRequest {
  id: number;
  listId: string | null;
  prefill?: {
    text?: string;
    priority?: PriorityLevel;
    dueDate?: string;
  };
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

function shouldToggleTimerForAction(task: SmartViewTask, action: DeepLinkAction | null): boolean {
  const isRunning = task.startedAt != null && !task.completed;
  if (action === "toggleTimer" || action === null) return true;
  if (action === "startTimer") return !isRunning;
  if (action === "stopTimer") return isRunning;
  return false;
}

function isStandardSmartView(view: string): view is SmartViewKind {
  return (
    view === "today" ||
    view === "upcoming" ||
    view === "overdue" ||
    view === "unscheduled"
  );
}

function isTimerAction(action: DeepLinkAction | null): boolean {
  return (
    action === "toggleTimer" ||
    action === "startTimer" ||
    action === "stopTimer"
  );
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

interface RouteContext {
  parsed: ParsedDeepLink;
  requestId: number;
  isColdStart: boolean;
  resetHistory: boolean;
}

export function useDeepLinkRouting(options: UseDeepLinkRoutingOptions) {
  const {
    userId,
    allListsData,
    allListsFetched,
    allSmartSourceTodos,
    smartViewsLoading,
    toggleSmartTimer,
    applyDeepLinkedList,
    switchToTab,
    setActiveSmartView,
    setActiveTimeInsights,
  } = options;

  const [newTaskRequest, setNewTaskRequest] = useState<NewTaskRequest | null>(null);
  const clearNewTaskRequest = useCallback(() => setNewTaskRequest(null), []);
  const [openTaskRequest, setOpenTaskRequest] = useState<OpenTaskRequest | null>(null);
  const clearOpenTaskRequest = useCallback(() => setOpenTaskRequest(null), []);
  const [pickPinnedListRequest, setPickPinnedListRequest] = useState<number | null>(null);
  const clearPickPinnedListRequest = useCallback(() => setPickPinnedListRequest(null), []);
  const [calendarDateRequest, setCalendarDateRequest] = useState<{
    id: number;
    date: string;
  } | null>(null);
  const clearCalendarDateRequest = useCallback(() => setCalendarDateRequest(null), []);
  const [settingsSectionRequest, setSettingsSectionRequest] = useState<{
    id: number;
    section: SettingsSectionId;
  } | null>(null);
  const clearSettingsSectionRequest = useCallback(() => setSettingsSectionRequest(null), []);
  const [listsSearchQueryRequest, setListsSearchQueryRequest] = useState<{
    id: number;
    query: string;
  } | null>(null);
  const clearListsSearchQueryRequest = useCallback(() => setListsSearchQueryRequest(null), []);
  const [newListRequestId, setNewListRequestId] = useState<number | null>(null);
  const clearNewListRequest = useCallback(() => setNewListRequestId(null), []);
  const [showArchivedRequestId, setShowArchivedRequestId] = useState<number | null>(null);
  const clearShowArchivedRequest = useCallback(() => setShowArchivedRequestId(null), []);

  const [pendingTimerTaskRequest, setPendingTimerTaskRequest] =
    useState<PendingTimerRequest | null>(null);
  const [pendingTaskOnlyRequest, setPendingTaskOnlyRequest] =
    useState<PendingTaskOnlyRequest | null>(null);
  const [pendingWishlistRequest, setPendingWishlistRequest] =
    useState<PendingWishlistRequest | null>(null);

  const allSmartSourceTodosRef = useRef(allSmartSourceTodos);
  const allListsDataRef = useRef(allListsData);
  const toggleSmartTimerRef = useRef(toggleSmartTimer);
  useEffect(() => {
    allSmartSourceTodosRef.current = allSmartSourceTodos;
    allListsDataRef.current = allListsData;
    toggleSmartTimerRef.current = toggleSmartTimer;
  }, [allSmartSourceTodos, allListsData, toggleSmartTimer]);

  const handleTimerLink = useCallback((ctx: RouteContext) => {
    const taskId = ctx.parsed.taskId;
    if (!taskId) return;
    const targetTask = allSmartSourceTodosRef.current.find((t) => t.id === taskId);
    if (!targetTask) {
      setPendingTimerTaskRequest({ id: ctx.requestId, taskId, action: ctx.parsed.action });
      return;
    }
    if (shouldToggleTimerForAction(targetTask, ctx.parsed.action)) {
      void toggleSmartTimerRef.current(targetTask);
    }
  }, []);

  const handleViewLink = useCallback(
    (ctx: RouteContext) => {
      const view = ctx.parsed.view;
      if (!view) return;
      if (view === "insights") {
        setActiveSmartView(null);
        setActiveTimeInsights(true);
        switchToTab("lists", { resetHistory: ctx.resetHistory });
        return;
      }
      if (isStandardSmartView(view)) {
        setActiveTimeInsights(false);
        setActiveSmartView(view);
        switchToTab("lists", { resetHistory: ctx.resetHistory });
        return;
      }
      if (view === "wishlist") {
        const wishlist = findActiveWishlist(allListsDataRef.current);
        if (wishlist) {
          setActiveSmartView(null);
          setActiveTimeInsights(false);
          applyDeepLinkedList(wishlist.id, { isColdStart: ctx.isColdStart });
          return;
        }
        setPendingWishlistRequest({ id: ctx.requestId, isColdStart: ctx.isColdStart });
      }
      switchToTab("lists", { resetHistory: ctx.resetHistory });
    },
    [applyDeepLinkedList, setActiveSmartView, setActiveTimeInsights, switchToTab]
  );

  const handleListOrTaskAction = useCallback(
    (ctx: RouteContext) => {
      const { parsed, requestId, isColdStart, resetHistory } = ctx;
      if (parsed.listId) {
        setActiveSmartView(null);
        setActiveTimeInsights(false);
        applyDeepLinkedList(parsed.listId, { isColdStart });
      } else if (parsed.tab === "tasks") {
        setActiveSmartView(null);
        setActiveTimeInsights(false);
        switchToTab("tasks", { resetHistory });
      }

      if (parsed.action === "newTask") {
        setActiveSmartView(null);
        setActiveTimeInsights(false);
        if (!parsed.listId) switchToTab("tasks", { resetHistory });
        setOpenTaskRequest(null);
        setNewTaskRequest(buildNewTaskRequest(requestId, parsed));
        return;
      }
      if (parsed.taskId) {
        const resolvedListId =
          parsed.listId ??
          allSmartSourceTodosRef.current.find((t) => t.id === parsed.taskId)?.listId ??
          null;
        if (!resolvedListId) {
          setPendingTaskOnlyRequest({
            id: requestId,
            taskId: parsed.taskId,
            action: parsed.action,
            isColdStart,
          });
          return;
        }
        if (!parsed.listId) {
          setActiveSmartView(null);
          setActiveTimeInsights(false);
          applyDeepLinkedList(resolvedListId, { isColdStart });
        }
        setNewTaskRequest(null);
        setOpenTaskRequest({
          id: requestId,
          listId: resolvedListId,
          taskId: parsed.taskId,
          ...(parsed.action === "completeTask" ? { complete: true } : {}),
        });
        return;
      }
      if (parsed.view) handleViewLink(ctx);
    },
    [applyDeepLinkedList, handleViewLink, setActiveSmartView, setActiveTimeInsights, switchToTab]
  );

  const handleDeepLink = useCallback(
    (url: string | null, opts?: { isColdStart?: boolean }) => {
      if (!url) return;
      const isColdStart = Boolean(opts?.isColdStart);
      const parsed = parseDeepLinkUrl(url);
      const ctx: RouteContext = {
        parsed,
        requestId: Date.now(),
        isColdStart,
        resetHistory: isColdStart,
      };

      if (parsed.action === "pickPinnedList") {
        setActiveSmartView(null);
        setActiveTimeInsights(false);
        switchToTab("lists", { resetHistory: ctx.resetHistory });
        setPickPinnedListRequest(ctx.requestId);
        return;
      }
      if (parsed.action === "openCalendar" || parsed.tab === "calendar") {
        switchToTab("calendar", { resetHistory: ctx.resetHistory });
        if (parsed.date) setCalendarDateRequest({ id: ctx.requestId, date: parsed.date });
        return;
      }
      if (parsed.tab === "settings") {
        switchToTab("settings", { resetHistory: ctx.resetHistory });
        if (parsed.settingsSection) {
          setSettingsSectionRequest({
            id: ctx.requestId,
            section: mapDeepLinkSettingsSection(parsed.settingsSection),
          });
        }
        return;
      }
      if (parsed.feature === "notifications" || parsed.feature === "reminders") {
        switchToTab("settings", { resetHistory: ctx.resetHistory });
        setSettingsSectionRequest({ id: ctx.requestId, section: "notifications" });
        return;
      }
      if (parsed.feature === "search") {
        setActiveSmartView(null);
        setActiveTimeInsights(false);
        switchToTab("lists", { resetHistory: ctx.resetHistory });
        setListsSearchQueryRequest({ id: ctx.requestId, query: parsed.query ?? "" });
        return;
      }
      if (parsed.feature === "plan" || parsed.feature === "voice" || parsed.inviteToken) {
        return;
      }
      if (parsed.feature === "timer" || (parsed.taskId && isTimerAction(parsed.action))) {
        handleTimerLink(ctx);
        return;
      }
      if (parsed.tab === "lists") {
        setActiveSmartView(null);
        setActiveTimeInsights(false);
        switchToTab("lists", { resetHistory: ctx.resetHistory });
        if (parsed.action === "newList") setNewListRequestId(ctx.requestId);
        if (parsed.archived) setShowArchivedRequestId(ctx.requestId);
        return;
      }
      if (parsed.view && !parsed.listId && !parsed.taskId) {
        handleViewLink(ctx);
        return;
      }
      handleListOrTaskAction(ctx);
    },
    [handleListOrTaskAction, handleTimerLink, handleViewLink, setActiveSmartView, setActiveTimeInsights, switchToTab]
  );

  useEffect(() => {
    if (!pendingTimerTaskRequest || !userId || smartViewsLoading) return;
    const targetTask = allSmartSourceTodos.find((t) => t.id === pendingTimerTaskRequest.taskId);
    const shouldClear = !targetTask && allListsFetched && allSmartSourceTodos.length > 0;
    if (!targetTask && !shouldClear) return;
    const request = pendingTimerTaskRequest;
    const handle = setTimeout(() => {
      setPendingTimerTaskRequest((current) => (current?.id === request.id ? null : current));
      if (targetTask && shouldToggleTimerForAction(targetTask, request.action)) {
        void toggleSmartTimerRef.current(targetTask);
      }
    }, 0);
    return () => clearTimeout(handle);
  }, [allListsFetched, allSmartSourceTodos, pendingTimerTaskRequest, smartViewsLoading, userId]);

  useEffect(() => {
    if (!pendingTaskOnlyRequest || !userId || smartViewsLoading) return;
    const targetTask = allSmartSourceTodos.find((t) => t.id === pendingTaskOnlyRequest.taskId);
    const shouldClear = !targetTask && allListsFetched && allSmartSourceTodos.length > 0;
    if (!targetTask && !shouldClear) return;
    const request = pendingTaskOnlyRequest;
    const handle = setTimeout(() => {
      setPendingTaskOnlyRequest((current) => (current?.id === request.id ? null : current));
      if (!targetTask) return;
      setActiveSmartView(null);
      setActiveTimeInsights(false);
      applyDeepLinkedList(targetTask.listId, { isColdStart: request.isColdStart });
      setNewTaskRequest(null);
      setOpenTaskRequest({
        id: request.id,
        listId: targetTask.listId,
        taskId: targetTask.id,
        ...(request.action === "completeTask" ? { complete: true } : {}),
      });
    }, 0);
    return () => clearTimeout(handle);
  }, [
    allListsFetched,
    allSmartSourceTodos,
    applyDeepLinkedList,
    pendingTaskOnlyRequest,
    setActiveSmartView,
    setActiveTimeInsights,
    smartViewsLoading,
    userId,
  ]);

  useEffect(() => {
    if (!pendingWishlistRequest || !userId || !allListsFetched) return;
    const wishlist = findActiveWishlist(allListsData);
    const request = pendingWishlistRequest;
    const handle = setTimeout(() => {
      setPendingWishlistRequest((current) => (current?.id === request.id ? null : current));
      if (!wishlist) return;
      setActiveSmartView(null);
      setActiveTimeInsights(false);
      applyDeepLinkedList(wishlist.id, { isColdStart: request.isColdStart });
    }, 0);
    return () => clearTimeout(handle);
  }, [
    allListsData,
    allListsFetched,
    applyDeepLinkedList,
    pendingWishlistRequest,
    setActiveSmartView,
    setActiveTimeInsights,
    userId,
  ]);

  useEffect(
    () => subscribeToTaskCompleteRequests((url) => handleDeepLink(url, { isColdStart: false })),
    [handleDeepLink]
  );

  useEffect(() => {
    setNotificationNavigationHandler((target) => {
      if (!target.listId) return;
      applyDeepLinkedList(target.listId, { isColdStart: false });
      if (!target.todoId) return;
      setNewTaskRequest(null);
      setOpenTaskRequest({
        id: Date.now(),
        listId: target.listId,
        taskId: target.todoId,
      });
    });
    return () => setNotificationNavigationHandler(null);
  }, [applyDeepLinkedList]);

  useEffect(() => {
    Linking.getInitialURL().then((url) => {
      handleDeepLink(url, { isColdStart: true });
    });
    const subscription = Linking.addEventListener("url", (event) => {
      handleDeepLink(event.url, { isColdStart: false });
    });
    return () => subscription.remove();
  }, [handleDeepLink]);

  return {
    newTaskRequest,
    setNewTaskRequest,
    clearNewTaskRequest,
    openTaskRequest,
    setOpenTaskRequest,
    clearOpenTaskRequest,
    pickPinnedListRequest,
    clearPickPinnedListRequest,
    calendarDateRequest,
    clearCalendarDateRequest,
    settingsSectionRequest,
    clearSettingsSectionRequest,
    listsSearchQueryRequest,
    clearListsSearchQueryRequest,
    newListRequestId,
    clearNewListRequest,
    showArchivedRequestId,
    clearShowArchivedRequest,
  };
}
