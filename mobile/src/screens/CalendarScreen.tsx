import React, { useState, useEffect, useMemo } from 'react';
import {
  ActivityIndicator,
  View,
  Text,
  FlatList,
  ScrollView,
  StyleSheet,
  TouchableOpacity,
  RefreshControl,
} from 'react-native';
import { Calendar, DateData } from 'react-native-calendars';
import { useQuery } from '@tanstack/react-query';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  Clock,
  Check,
  ChevronDown,
  ChevronRight,
  Calendar as CalendarIcon,
  Plus,
  Bell,
  Flag,
} from 'lucide-react-native';
import { callMobileApi } from '../api/callMobileApi';
import { API_ENDPOINTS, TodoItem, TodoList, type PriorityLevel } from '../shared';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { useTimeStats } from '../hooks/useTimeStats';
import { useTimeFormatPreference } from '../hooks/useTimeFormatPreference';
import { formatLoggedTodayBadge } from '../shared';
import { TaskModal } from '../components/TaskModal';
import { ListPermissionBanner } from '../components/ListPermissionBanner';
import {
  typography,
  spacing,
  MIN_TOUCH_TARGET,
  getFabBottomOffset,
  getListBottomPadding,
} from '../theme/theme';
import {
  formatFriendlyDate,
  formatReminderTime,
  priorityColor,
  priorityLabel,
} from '../utils/format';
import { getErrorMessage, triggerImpactHaptic } from '../utils/feedback';
import { isTempTodoId } from '../utils/optimisticIds';
import { useSetTodoCompleted } from '../hooks/useSetTodoCompleted';
import { useTaskMutations } from '../hooks/useTaskMutations';
import { useResponsiveLayout } from '../hooks/useResponsiveLayout';

const getLocalDateString = (dateInput: Date | number = new Date()) => {
  const d = typeof dateInput === 'number' ? new Date(dateInput) : dateInput;
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
};

const SCHEDULE_ACTIONS_ROW_BASE = {
  flexDirection: 'row' as const,
  flexWrap: 'wrap' as const,
  alignItems: 'center' as const,
  gap: 8,
  marginBottom: 12,
};

export const CalendarScreen: React.FC<{
  listId: string;
  unscheduledCount?: number;
  onOpenUnscheduled?: () => void;
  initialDateRequest?: { id: number; date: string } | null;
  onInitialDateRequestHandled?: () => void;
}> = ({
  listId,
  unscheduledCount,
  onOpenUnscheduled,
  initialDateRequest,
  onInitialDateRequestHandled,
}) => {
  const { theme, resolvedMode, hapticsEnabled, isChristmasTheme } = useTheme();
  const { use24Hour } = useTimeFormatPreference();
  const { user } = useAuth();
  const { data: timeStats } = useTimeStats({
    range: '7d',
    enabled: Boolean(user?.userId),
  });
  const todaySeconds = timeStats?.dailySeries?.length
    ? (timeStats.dailySeries[timeStats.dailySeries.length - 1]?.totalSeconds ?? 0)
    : 0;
  const loggedTodayBadge = formatLoggedTodayBadge(todaySeconds);
  const insets = useSafeAreaInsets();
  const { width, isTwoPane, isTabletop, paneGap } = useResponsiveLayout();
  const fabBottom = getFabBottomOffset(insets.bottom);
  const today = getLocalDateString();
  const [selectedDate, setSelectedDate] = useState(today);
  const [handledDateRequestId, setHandledDateRequestId] = useState<number | null>(null);
  if (initialDateRequest && initialDateRequest.id !== handledDateRequestId) {
    setHandledDateRequestId(initialDateRequest.id);
    setSelectedDate(initialDateRequest.date);
  }
  useEffect(() => {
    if (handledDateRequestId !== null) {
      onInitialDateRequestHandled?.();
    }
  }, [handledDateRequestId, onInitialDateRequestHandled]);
  const [modalVisible, setModalVisible] = useState(false);
  const completedScopeKey = `${listId ?? ''}:${selectedDate}`;
  const [expandedCompletedScope, setExpandedCompletedScope] = useState<string | null>(null);
  const showCompleted = expandedCompletedScope === completedScopeKey;

  const { data: listMeta } = useQuery({
    queryKey: ['list_meta', listId],
    queryFn: async () => {
      const res = await callMobileApi<{ list: TodoList }>(API_ENDPOINTS.lists.get(listId ?? ''));
      return res.data.list;
    },
    enabled: !!listId,
    retry: (failureCount, error) => {
      const response =
        typeof error === 'object' && error !== null && 'response' in error ? error.response : null;
      const status =
        typeof response === 'object' && response !== null && 'status' in response
          ? response.status
          : undefined;
      if (status === 403 || status === 404) return false;
      return failureCount < 2;
    },
  });

  const canEdit = listMeta?.canEdit === true;
  const isOwner = listMeta?.isOwner === true;
  const shareMode = listMeta?.shareMode ?? 'private';
  const ownerDisplayName = listMeta?.owner?.displayName ?? null;

  const [isManualRefreshing, setIsManualRefreshing] = useState(false);
  const {
    data: todos,
    refetch,
    isError,
    error,
  } = useQuery({
    queryKey: ['todos', listId],
    queryFn: async () => {
      const res = await callMobileApi<{ todos: TodoItem[] }>(
        API_ENDPOINTS.todos.list(listId ?? ''),
      );
      return res.data.todos;
    },
    enabled: !!listId && !!listMeta,
  });

  const handleRefresh = async () => {
    setIsManualRefreshing(true);
    try {
      await refetch();
    } finally {
      setIsManualRefreshing(false);
    }
  };

  useEffect(() => {
    if (listId && listMeta) {
      void refetch();
    }
  }, [listId, listMeta, refetch]);

  const { setCompleted, isPendingId, isSlowPendingId } = useSetTodoCompleted(listId);
  const { createMutation } = useTaskMutations(listId);

  const markedDates: NonNullable<React.ComponentProps<typeof Calendar>['markedDates']> = {};
  (todos || []).forEach((t) => {
    if (t.completed || !t.reminderAt) return;
    const dateStr = getLocalDateString(t.reminderAt);
    markedDates[dateStr] = {
      marked: true,
      dotColor: theme.accent,
    };
  });

  markedDates[selectedDate] = {
    ...markedDates[selectedDate],
    selected: true,
    selectedColor: theme.accent,
    selectedTextColor: '#FFFFFF',
  };

  const selectedDateTodos = (todos || []).filter((t) => {
    if (t.completed) return false;
    if (!t.reminderAt) return selectedDate === today;
    return getLocalDateString(t.reminderAt) === selectedDate;
  });

  const completedDateTodos = (todos || []).filter((t) => {
    if (!t.completed || !t.reminderAt) return false;
    return getLocalDateString(t.reminderAt) === selectedDate;
  });

  const renderTodoCard = (item: TodoItem) => {
    const prio: PriorityLevel = item.priority || 'none';
    return (
      <View
        key={item.id}
        style={[
          styles.todoCard,
          {
            backgroundColor: theme.cardBg,
            borderColor: theme.cardBorder,
            shadowColor: theme.shadowColor,
          },
        ]}
      >
        <TouchableOpacity
          disabled={!canEdit || isTempTodoId(item.id)}
          style={[
            styles.checkboxHit,
            (!canEdit || isPendingId(item.id) || isTempTodoId(item.id)) && {
              opacity: canEdit ? 0.85 : 0.7,
            },
          ]}
          onPress={() => {
            if (!canEdit || isTempTodoId(item.id)) return;
            setCompleted(item);
          }}
          accessibilityRole="checkbox"
          accessibilityState={{
            checked: item.completed,
            disabled: !canEdit || isTempTodoId(item.id),
          }}
          accessibilityLabel={`Mark ${item.text} ${item.completed ? 'incomplete' : 'complete'}`}
        >
          <View
            style={[
              styles.checkbox,
              {
                borderColor: item.completed && isChristmasTheme ? theme.success : theme.accent,
              },
              item.completed && {
                backgroundColor: isChristmasTheme ? theme.success : theme.accent,
              },
            ]}
          >
            {item.completed && <Check size={12} color="#FFFFFF" strokeWidth={3} />}
          </View>
        </TouchableOpacity>

        <View style={{ flex: 1 }}>
          <Text
            style={[
              styles.todoText,
              { color: theme.textPrimary },
              item.completed && {
                textDecorationLine: 'line-through',
                color: theme.textMuted,
              },
            ]}
            maxFontSizeMultiplier={1.4}
          >
            {item.text}
          </Text>
          <View style={styles.badgeRow}>
            {prio !== 'none' && (
              <View
                style={[styles.pillBadge, { backgroundColor: priorityColor(prio, theme) + '22' }]}
              >
                <Flag size={11} color={priorityColor(prio, theme)} />
                <Text style={[styles.pillBadgeText, { color: priorityColor(prio, theme) }]}>
                  {priorityLabel(prio)}
                </Text>
              </View>
            )}
            {item.reminderAt ? (
              <View style={[styles.pillBadge, { backgroundColor: theme.accentLight }]}>
                <Bell size={11} color={theme.accent} />
                <Text style={[styles.pillBadgeText, { color: theme.accent }]}>
                  {formatReminderTime(item.reminderAt, undefined, use24Hour)}
                </Text>
              </View>
            ) : null}
            {isSlowPendingId(item.id) ? (
              <View style={[styles.pillBadge, { backgroundColor: theme.accentLight }]}>
                <ActivityIndicator size="small" color={theme.accent} />
                <Text style={[styles.pillBadgeText, { color: theme.accent }]}>Saving…</Text>
              </View>
            ) : null}
          </View>
        </View>

        {item.durationMinutes ? (
          <View style={[styles.durationBadge, { backgroundColor: theme.accentLight }]}>
            <Clock size={11} color={theme.accent} />
            <Text style={[styles.durationText, { color: theme.accent }]}>
              {item.durationMinutes}m
            </Text>
          </View>
        ) : null}
      </View>
    );
  };

  const completedSectionNode =
    completedDateTodos.length > 0 ? (
      <View style={styles.completedSection}>
        <TouchableOpacity
          testID="calendar-completed-toggle"
          style={[
            styles.completedToggle,
            { backgroundColor: theme.cardBg, borderColor: theme.cardBorder },
          ]}
          onPress={() => {
            triggerImpactHaptic(hapticsEnabled);
            setExpandedCompletedScope((prev) =>
              prev === completedScopeKey ? null : completedScopeKey,
            );
          }}
          accessibilityRole="button"
          accessibilityState={{ expanded: showCompleted }}
          accessibilityLabel={`Completed tasks, ${completedDateTodos.length}`}
        >
          {showCompleted ? (
            <ChevronDown size={16} color={theme.textMuted} />
          ) : (
            <ChevronRight size={16} color={theme.textMuted} />
          )}
          <Text
            style={[styles.completedToggleText, { color: theme.textMuted }]}
            maxFontSizeMultiplier={1.3}
          >
            Completed ({completedDateTodos.length})
          </Text>
        </TouchableOpacity>
        {showCompleted ? completedDateTodos.map(renderTodoCard) : null}
      </View>
    ) : null;

  // 9:00 AM on the selected day, for the add-task sheet. Pure (no Date.now()), so
  // the sheet's initial reminder doesn't change on every render.
  const selectedDate9AMTimestamp = useMemo(() => {
    const [y, m, d] = selectedDate.split('-').map(Number);
    const time = new Date(y, m - 1, d, 9, 0, 0, 0).getTime();
    return Number.isNaN(time) ? undefined : time;
  }, [selectedDate]);

  const bannerNode = listMeta ? (
    <ListPermissionBanner
      shareMode={shareMode}
      isOwner={isOwner}
      canEdit={canEdit}
      ownerDisplayName={ownerDisplayName}
    />
  ) : null;

  const calendarNode = (
    <View style={styles.calendarCard}>
      <Calendar
        key={resolvedMode}
        current={selectedDate}
        onDayPress={(day: DateData) => {
          triggerImpactHaptic(hapticsEnabled);
          setSelectedDate(day.dateString);
        }}
        markedDates={markedDates}
        theme={{
          calendarBackground: theme.surface,
          textSectionTitleColor: theme.textMuted,
          selectedDayBackgroundColor: theme.accent,
          selectedDayTextColor: '#FFFFFF',
          todayTextColor: theme.accent,
          dayTextColor: theme.textPrimary,
          textDisabledColor: theme.textMuted + '50',
          dotColor: theme.accent,
          selectedDotColor: '#FFFFFF',
          arrowColor: theme.accent,
          monthTextColor: theme.textPrimary,
          indicatorColor: theme.accent,
          textDayFontWeight: '600',
          textMonthFontWeight: '700',
          textDayHeaderFontWeight: '600',
          textDayFontSize: 14,
          textMonthFontSize: 16,
          textDayHeaderFontSize: 12,
        }}
        style={{
          borderRadius: 20,
          overflow: 'hidden',
        }}
      />
    </View>
  );

  const showScheduleActions = Boolean(loggedTodayBadge || onOpenUnscheduled);
  const reserveFabColumn = canEdit && !isTwoPane && !isTabletop;

  const scheduleNode = (
    <>
      <View style={styles.scheduleHeader}>
        <CalendarIcon size={16} color={theme.accent} />
        <Text
          style={[styles.scheduleTitle, { color: theme.textPrimary }]}
          maxFontSizeMultiplier={1.35}
        >
          Schedule for {formatFriendlyDate(selectedDate)}
        </Text>
      </View>

      {showScheduleActions ? (
        <View style={[SCHEDULE_ACTIONS_ROW_BASE, { paddingRight: reserveFabColumn ? 72 : 0 }]}>
          {loggedTodayBadge ? (
            <View
              style={[
                styles.loggedTodayBadge,
                { backgroundColor: `${theme.accent}22`, borderColor: `${theme.accent}44` },
              ]}
            >
              <Text style={[styles.loggedTodayBadgeText, { color: theme.accent }]}>
                {loggedTodayBadge}
              </Text>
            </View>
          ) : null}
          {onOpenUnscheduled ? (
            <TouchableOpacity
              testID="calendar-unscheduled-btn"
              style={[
                styles.unscheduledPill,
                { backgroundColor: theme.cardBg, borderColor: theme.cardBorder },
              ]}
              onPress={() => {
                triggerImpactHaptic(hapticsEnabled);
                onOpenUnscheduled();
              }}
              accessibilityRole="button"
              accessibilityLabel={
                unscheduledCount != null
                  ? `Unscheduled tasks, ${unscheduledCount}`
                  : 'Unscheduled tasks'
              }
              hitSlop={8}
            >
              <Text
                style={[styles.unscheduledPillText, { color: theme.textPrimary }]}
                numberOfLines={1}
                maxFontSizeMultiplier={1.25}
              >
                {unscheduledCount != null ? `Unscheduled (${unscheduledCount})` : 'Unscheduled'}
              </Text>
            </TouchableOpacity>
          ) : null}
        </View>
      ) : null}

      {isError && !todos ? (
        <View style={styles.emptyContainer}>
          <Text style={[styles.emptyText, { color: theme.textMuted }]}>
            {getErrorMessage(error, "Couldn't load schedule.")}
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
      ) : (
        <FlatList
          data={selectedDateTodos}
          keyExtractor={(item) => item.id}
          contentContainerStyle={{ paddingBottom: getListBottomPadding(insets.bottom) }}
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
              <Text style={[styles.emptyText, { color: theme.textMuted }]}>
                {completedDateTodos.length > 0
                  ? 'No active tasks scheduled for this date.'
                  : 'No tasks scheduled for this date.'}
              </Text>
            </View>
          }
          ListFooterComponent={completedSectionNode ?? undefined}
          renderItem={({ item }) => renderTodoCard(item)}
        />
      )}
    </>
  );

  const fabNode = canEdit ? (
    <TouchableOpacity
      style={[
        styles.fab,
        {
          backgroundColor: theme.accent,
          bottom: fabBottom,
          right: isTwoPane ? 20 : Math.max(20, insets.right + 12),
        },
      ]}
      onPress={() => {
        triggerImpactHaptic(hapticsEnabled);
        setModalVisible(true);
      }}
      accessibilityRole="button"
      accessibilityLabel="Add task for selected date"
    >
      <Plus size={24} color="#FFFFFF" />
    </TouchableOpacity>
  ) : null;

  const modalNode = (
    <TaskModal
      visible={modalVisible}
      onClose={() => setModalVisible(false)}
      baseDay={selectedDate}
      initialReminderAt={selectedDate9AMTimestamp}
      onSave={(newTodo) => {
        if (!canEdit) return;
        createMutation.mutate(newTodo);
      }}
    />
  );

  if (isTabletop) {
    return (
      <View style={[styles.container, { backgroundColor: theme.bg }]}>
        {bannerNode}
        <ScrollView
          testID="calendar-tabletop-top"
          style={styles.tabletopTopPane}
          showsVerticalScrollIndicator={false}
        >
          {calendarNode}
        </ScrollView>
        <View testID="calendar-tabletop-bottom" style={styles.tabletopBottomPane}>
          {scheduleNode}
          {fabNode}
        </View>
        {modalNode}
      </View>
    );
  }

  if (isTwoPane) {
    const calendarPaneWidth = Math.min(
      400,
      Math.max(260, Math.floor((width - spacing.md * 2 - paneGap) * 0.48)),
    );
    return (
      <View style={[styles.container, { backgroundColor: theme.bg }]}>
        {bannerNode}
        <View style={styles.twoPaneRow}>
          <ScrollView
            testID="calendar-two-pane-left"
            style={[
              styles.twoPaneCalendarPane,
              {
                width: calendarPaneWidth,
                marginRight: paneGap,
              },
            ]}
            contentContainerStyle={{ paddingBottom: getListBottomPadding(insets.bottom) }}
            showsVerticalScrollIndicator={false}
          >
            {calendarNode}
          </ScrollView>
          <View testID="calendar-two-pane-right" style={styles.twoPaneSchedulePane}>
            {scheduleNode}
          </View>
        </View>
        {fabNode}
        {modalNode}
      </View>
    );
  }

  return (
    <View style={[styles.container, { backgroundColor: theme.bg }]}>
      {bannerNode}
      {calendarNode}
      {scheduleNode}
      {fabNode}
      {modalNode}
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    paddingHorizontal: spacing.md,
    paddingTop: spacing.sm,
  },
  twoPaneRow: {
    flex: 1,
    flexDirection: 'row',
  },
  twoPaneCalendarPane: {
    flexGrow: 0,
    flexShrink: 0,
  },
  twoPaneSchedulePane: {
    flex: 1,
  },
  tabletopTopPane: {
    flex: 1,
  },
  tabletopBottomPane: {
    flex: 1,
    paddingTop: spacing.sm,
  },
  calendarCard: {
    borderRadius: 20,
    overflow: 'hidden',
    marginBottom: spacing.md,
    elevation: 4,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.1,
    shadowRadius: 10,
  },
  scheduleHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 8,
  },
  scheduleTitle: {
    fontSize: typography.md,
    fontWeight: '700',
    flex: 1,
  },
  loggedTodayBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    borderWidth: 1,
  },
  loggedTodayBadgeText: {
    fontSize: typography.xs,
    fontWeight: '700',
  },
  unscheduledPill: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: 1,
    minHeight: 28,
    alignItems: 'center',
    justifyContent: 'center',
  },
  unscheduledPillText: {
    fontSize: typography.xs,
    fontWeight: '700',
  },
  emptyContainer: {
    paddingVertical: 30,
    alignItems: 'center',
  },
  emptyText: {
    fontSize: typography.sm,
  },
  retryBtn: {
    marginTop: 12,
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: 12,
    minHeight: MIN_TOUCH_TARGET,
    justifyContent: 'center',
  },
  retryText: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
  todoCard: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 14,
    borderRadius: 16,
    borderWidth: 1,
    marginBottom: 10,
    gap: 8,
  },
  checkboxHit: {
    width: MIN_TOUCH_TARGET,
    height: MIN_TOUCH_TARGET,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkbox: {
    width: 20,
    height: 20,
    borderRadius: 6,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  todoText: {
    fontSize: typography.sm,
    fontWeight: '500',
  },
  badgeRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 4,
  },
  pillBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
    gap: 4,
  },
  pillBadgeText: {
    fontSize: typography.xs,
    fontWeight: '600',
  },
  durationBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
    gap: 4,
  },
  durationText: {
    fontSize: typography.xs,
    fontWeight: '700',
  },
  completedSection: {
    marginTop: 8,
  },
  completedToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 12,
    borderWidth: 1,
    marginBottom: 10,
    minHeight: MIN_TOUCH_TARGET,
  },
  completedToggleText: {
    fontSize: typography.sm,
    fontWeight: '600',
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
    elevation: 6,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 8,
  },
});
