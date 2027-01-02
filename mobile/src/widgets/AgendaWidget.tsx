import { createWidget } from 'expo-widgets';
import { Box, Row, Column, Text, Button, LazyColumn } from '@expo/ui/jetpack-compose';
import {
  padding,
  paddingAll,
  fillMaxSize,
  fillMaxWidth,
  size,
  width,
  background,
  cornerRadius,
  openURL,
} from '@expo/ui/jetpack-compose/modifiers';
import type { AgendaWidgetSnapshot, WidgetTaskItem } from '../shared/widget-snapshot';

export function AgendaWidget(
  props: AgendaWidgetSnapshot,
  environment: {
    colorScheme?: 'light' | 'dark';
    date?: Date;
    widgetSize?: { width: number; height: number };
    width?: number;
    height?: number;
  },
) {
  'widget';
  const isDark = environment?.colorScheme !== 'light';

  const widgetWidth = environment?.widgetSize?.width ?? environment?.width ?? 300;
  const isNarrowHeader = widgetWidth < 240;
  const countLabel =
    props?.totalCount > 0
      ? isNarrowHeader
        ? `${props.totalCount}`
        : `${props.totalCount} due`
      : '0';
  const countWidth = countLabel.length * 7 + 14;
  const overdueLabel =
    props?.overdueCount > 0 && !isNarrowHeader ? `${props.overdueCount} overdue` : '';
  const overdueWidth = overdueLabel ? overdueLabel.length * 7 + 14 + 4 : 0;
  const titleWidth = Math.max(48, widgetWidth - 24 - countWidth - overdueWidth - 12);

  // Task rows: fixed text width so long task names truncate cleanly without
  // squeezing the checkbox or undo button.
  const undoButtonWidth = 52;
  const bg = isDark ? '#18181B' : '#FFFFFF';
  const cardBg = isDark ? '#27272A' : '#F4F4F5';
  const textPrimary = isDark ? '#F4F4F5' : '#18181B';
  const textMuted = isDark ? '#A1A1AA' : '#71717A';
  const accent = '#6366F1';
  const accentLight = isDark ? '#312E81' : '#EEF2FF';

  // Logged-out state
  if (!props?.isLoggedIn) {
    return (
      <Column
        modifiers={[fillMaxSize(), paddingAll(16), background(bg), cornerRadius(16)]}
        horizontalAlignment="center"
        verticalArrangement="center"
      >
        <Text style={{ fontSize: 20, fontWeight: '800' }} color={textPrimary}>
          sYnX
        </Text>
        <Text
          style={{ fontSize: 13, fontWeight: '500' }}
          color={textMuted}
          modifiers={[padding(0, 4, 0, 12)]}
        >
          {"Sign in to view today's agenda"}
        </Text>
        <Button
          colors={{ containerColor: accent, contentColor: '#FFFFFF' }}
          modifiers={[padding(16, 8, 16, 8), cornerRadius(12), openURL('synx://')]}
        >
          <Text style={{ fontSize: 13, fontWeight: 'bold' }} color="#FFFFFF">
            Open sYnX
          </Text>
        </Button>
      </Column>
    );
  }

  const displayTasks = props.tasks || [];

  return (
    <Column modifiers={[fillMaxSize(), paddingAll(12), background(bg), cornerRadius(16)]}>
      {/* Header bar (tapping opens Calendar / Today tab; no quick-add button) */}
      <Row modifiers={[fillMaxWidth(), padding(0, 0, 0, 8)]} verticalAlignment="center">
        <Button
          colors={{ containerColor: 'transparent', contentColor: textPrimary }}
          modifiers={[width(titleWidth), openURL('synx://calendar')]}
        >
          <Row verticalAlignment="center">
            <Text style={{ fontSize: 15, fontWeight: 'bold' }} color={textPrimary} maxLines={1}>
              {isNarrowHeader ? '📅 Today' : "📅 Today's Agenda"}
            </Text>
          </Row>
        </Button>

        <Row modifiers={[fillMaxWidth()]} verticalAlignment="center" horizontalArrangement="end">
          {props.overdueCount > 0 && !isNarrowHeader ? (
            <Box
              modifiers={[
                padding(6, 2, 6, 2),
                background(isDark ? '#450A0A' : '#FEE2E2'),
                cornerRadius(6),
              ]}
            >
              <Text style={{ fontSize: 11, fontWeight: '700' }} color="#EF4444">
                {`${props.overdueCount} overdue`}
              </Text>
            </Box>
          ) : null}
          {props.overdueCount > 0 && !isNarrowHeader ? <Box modifiers={[width(4)]} /> : null}
          <Box modifiers={[padding(6, 2, 6, 2), background(cardBg), cornerRadius(6)]}>
            <Text style={{ fontSize: 11, fontWeight: '600' }} color={textMuted}>
              {countLabel}
            </Text>
          </Box>
        </Row>
      </Row>

      {/* Task list or empty state */}
      {displayTasks.length === 0 ? (
        <Column
          modifiers={[fillMaxSize()]}
          horizontalAlignment="center"
          verticalArrangement="center"
        >
          <Text style={{ fontSize: 14, fontWeight: '500' }} color={textMuted}>
            All caught up for today
          </Text>
        </Column>
      ) : (
        <LazyColumn
          modifiers={[fillMaxWidth(), fillMaxSize()]}
          verticalArrangement={{ spacedBy: 4 }}
        >
          {displayTasks.map((task: WidgetTaskItem) => {
            const canEdit = task.canEdit !== false;
            const taskListId = task.listId || '';
            const taskTextWidth = Math.max(60, widgetWidth - 24 - 12 - (canEdit ? 40 : 0) - 6 - 8);
            const pendingTextWidth = Math.max(48, taskTextWidth - undoButtonWidth - 6);
            const priorityDotColor =
              task.priority === 'high'
                ? '#EF4444'
                : task.priority === 'medium'
                  ? '#F59E0B'
                  : task.priority === 'low'
                    ? '#3B82F6'
                    : 'transparent';
            const isPendingComplete = task.pendingCompletedAt != null || task.completed;

            const listContextLabel = task.listTitle
              ? `${task.listEmoji ? `${task.listEmoji} ` : ''}${task.listTitle}`
              : '';

            if (canEdit && isPendingComplete) {
              const handleUndo = () => {
                'worklet';
                const now = Date.now();
                const existingTasks = props.tasks || [];
                const currentTask = existingTasks.find((t) => t.id === task.id);
                if (
                  !currentTask ||
                  (currentTask.pendingCompletedAt == null && !currentTask.completed)
                ) {
                  return undefined;
                }
                const opId = `w_${task.id}_${now}_${Math.floor(Math.random() * 1e9).toString(36)}`;
                const nextTasks = existingTasks.map((t) => {
                  if (t.id !== task.id) return t;
                  const restored: WidgetTaskItem = {
                    id: t.id,
                    text: t.text,
                    completed: false,
                    priority: t.priority,
                    recurrence: t.recurrence,
                  };
                  if (t.recurrenceAnchorAt != null)
                    restored.recurrenceAnchorAt = t.recurrenceAnchorAt;
                  if (t.reminderAt != null) restored.reminderAt = t.reminderAt;
                  if (t.reminderLabel != null) restored.reminderLabel = t.reminderLabel;
                  if (t.isOverdue != null) restored.isOverdue = t.isOverdue;
                  if (t.isRunning != null) restored.isRunning = t.isRunning;
                  if (t.subtaskProgress != null) restored.subtaskProgress = t.subtaskProgress;
                  if (t.hasOpenSubtasks != null) restored.hasOpenSubtasks = t.hasOpenSubtasks;
                  if (t.listId != null) restored.listId = t.listId;
                  if (t.listTitle != null) restored.listTitle = t.listTitle;
                  if (t.listEmoji != null) restored.listEmoji = t.listEmoji;
                  if (t.canEdit != null) restored.canEdit = t.canEdit;
                  return restored;
                });
                const wasOverdue = Boolean(currentTask.isOverdue);
                const nextOverdue = wasOverdue
                  ? (props.overdueCount || 0) + 1
                  : props.overdueCount || 0;
                const nextToday = !wasOverdue ? (props.todayCount || 0) + 1 : props.todayCount || 0;
                const nextTotal = (props.totalCount || 0) + 1;
                const pendingOps = [
                  ...(props.pendingOps || []),
                  {
                    todoId: task.id,
                    listId: currentTask.listId || '',
                    completed: false,
                    at: now,
                    opId,
                  },
                ];
                return {
                  ...props,
                  tasks: nextTasks,
                  overdueCount: nextOverdue,
                  todayCount: nextToday,
                  totalCount: nextTotal,
                  pendingOps,
                  lastTapAt: 0,
                };
              };

              return (
                <Row
                  key={task.id}
                  modifiers={[
                    fillMaxWidth(),
                    padding(6, 4, 6, 4),
                    background(cardBg),
                    cornerRadius(8),
                  ]}
                  verticalAlignment="center"
                >
                  <Button
                    target={`undo:${task.id}`}
                    colors={{ containerColor: 'transparent', contentColor: '#FFFFFF' }}
                    modifiers={[size(40, 32)]}
                    onClick={handleUndo}
                  >
                    <Box modifiers={[size(40, 32)]} contentAlignment="center">
                      <Box
                        modifiers={[size(18, 18), background(accent), cornerRadius(4)]}
                        contentAlignment="center"
                      >
                        <Text style={{ fontSize: 12, fontWeight: 'bold' }} color="#FFFFFF">
                          ✓
                        </Text>
                      </Box>
                    </Box>
                  </Button>
                  {priorityDotColor !== 'transparent' ? (
                    <Box modifiers={[size(6, 6), background(textMuted), cornerRadius(3)]} />
                  ) : null}
                  <Column modifiers={[width(pendingTextWidth), padding(6, 0, 4, 0)]}>
                    <Text
                      style={{
                        fontSize: 13,
                        fontWeight: '500',
                        textDecoration: 'lineThrough',
                      }}
                      color={textMuted}
                      maxLines={1}
                    >
                      {task.text}
                    </Text>
                    <Text style={{ fontSize: 10 }} color={textMuted} maxLines={1}>
                      {listContextLabel ? `Done · ${listContextLabel}` : 'Done'}
                    </Text>
                  </Column>
                  <Row
                    modifiers={[fillMaxWidth()]}
                    verticalAlignment="center"
                    horizontalArrangement="end"
                  >
                    <Button
                      target={`undo:${task.id}`}
                      colors={{ containerColor: accentLight, contentColor: accent }}
                      modifiers={[width(undoButtonWidth), padding(4, 5, 4, 5), cornerRadius(6)]}
                      onClick={handleUndo}
                    >
                      <Box modifiers={[fillMaxWidth()]} contentAlignment="center">
                        <Text
                          style={{ fontSize: 11, fontWeight: 'bold' }}
                          color={accent}
                          maxLines={1}
                        >
                          Undo
                        </Text>
                      </Box>
                    </Button>
                  </Row>
                </Row>
              );
            }

            if (canEdit) {
              const opensAppToComplete =
                Boolean(task.hasOpenSubtasks) && !(task.recurrence && task.recurrence !== 'none');
              return (
                <Row
                  key={task.id}
                  modifiers={[
                    fillMaxWidth(),
                    padding(6, 4, 6, 4),
                    background(cardBg),
                    cornerRadius(8),
                  ]}
                  verticalAlignment="center"
                >
                  <Button
                    target={opensAppToComplete ? undefined : `complete:${task.id}`}
                    colors={{ containerColor: 'transparent', contentColor: textPrimary }}
                    modifiers={
                      opensAppToComplete
                        ? [
                            size(40, 32),
                            openURL(
                              `synx://list/${encodeURIComponent(taskListId)}?task=${encodeURIComponent(task.id)}&action=completeTask`,
                            ),
                          ]
                        : [size(40, 32)]
                    }
                    onClick={
                      opensAppToComplete
                        ? undefined
                        : () => {
                            'worklet';
                            const now = Date.now();
                            const existingTasks = props.tasks || [];
                            const currentTask = existingTasks.find((t) => t.id === task.id);
                            if (
                              !currentTask ||
                              currentTask.pendingCompletedAt != null ||
                              currentTask.completed
                            ) {
                              return undefined;
                            }
                            if (
                              typeof props.lastTapAt === 'number' &&
                              now >= props.lastTapAt &&
                              now - props.lastTapAt < 800
                            ) {
                              return undefined;
                            }
                            const opId = `w_${task.id}_${now}_${Math.floor(Math.random() * 1e9).toString(36)}`;
                            const recurrence: string | null | undefined = currentTask.recurrence;
                            const isRecurring = Boolean(recurrence && recurrence !== 'none');
                            const nextTasks = existingTasks.map((t) =>
                              t.id === task.id
                                ? { ...t, completed: true, pendingCompletedAt: now }
                                : t,
                            );
                            const wasOverdue = currentTask.isOverdue;
                            const nextOverdue = wasOverdue
                              ? Math.max(0, (props.overdueCount || 0) - 1)
                              : props.overdueCount || 0;
                            const nextToday = !wasOverdue
                              ? Math.max(0, (props.todayCount || 0) - 1)
                              : props.todayCount || 0;
                            const nextTotal = Math.max(0, (props.totalCount || 0) - 1);
                            const pendingOps = [
                              ...(props.pendingOps || []),
                              {
                                todoId: task.id,
                                listId: currentTask.listId || '',
                                completed: true,
                                at: now,
                                opId,
                                ...(isRecurring
                                  ? { expectedReminderAt: currentTask.reminderAt ?? null }
                                  : {}),
                              },
                            ];
                            return {
                              ...props,
                              tasks: nextTasks,
                              overdueCount: nextOverdue,
                              todayCount: nextToday,
                              totalCount: nextTotal,
                              pendingOps,
                              lastTapAt: now,
                            };
                          }
                    }
                  >
                    <Box modifiers={[size(40, 32)]} contentAlignment="center">
                      <Box
                        modifiers={[
                          size(18, 18),
                          background(textMuted),
                          cornerRadius(4),
                          paddingAll(2),
                        ]}
                      >
                        <Box modifiers={[fillMaxSize(), background(cardBg), cornerRadius(3)]} />
                      </Box>
                    </Box>
                  </Button>
                  <Button
                    colors={{ containerColor: 'transparent', contentColor: textPrimary }}
                    modifiers={[
                      fillMaxWidth(),
                      openURL(
                        `synx://list/${encodeURIComponent(taskListId)}?task=${encodeURIComponent(task.id)}`,
                      ),
                    ]}
                  >
                    <Row modifiers={[fillMaxWidth()]} verticalAlignment="center">
                      {priorityDotColor !== 'transparent' ? (
                        <Box
                          modifiers={[size(6, 6), background(priorityDotColor), cornerRadius(3)]}
                        />
                      ) : null}
                      <Column modifiers={[width(taskTextWidth), padding(6, 0, 6, 0)]}>
                        <Text
                          style={{ fontSize: 13, fontWeight: '500' }}
                          color={textPrimary}
                          maxLines={1}
                        >
                          {task.text}
                        </Text>
                        {task.isRunning ||
                        task.subtaskProgress ||
                        task.reminderLabel ||
                        listContextLabel ? (
                          <Row verticalAlignment="center">
                            {task.isRunning ? (
                              <Text
                                style={{ fontSize: 10, fontWeight: 'bold' }}
                                color={accent}
                                maxLines={1}
                              >
                                {task.reminderLabel || task.subtaskProgress || listContextLabel
                                  ? '⏱ · '
                                  : '⏱'}
                              </Text>
                            ) : null}
                            {task.reminderLabel ? (
                              <Text
                                style={{
                                  fontSize: 10,
                                  fontWeight: task.isOverdue ? 'bold' : 'normal',
                                }}
                                color={task.isOverdue ? '#EF4444' : textMuted}
                                maxLines={1}
                              >
                                {task.subtaskProgress || listContextLabel
                                  ? `${task.reminderLabel} · `
                                  : task.reminderLabel}
                              </Text>
                            ) : null}
                            {task.subtaskProgress ? (
                              <Text style={{ fontSize: 10 }} color={textMuted} maxLines={1}>
                                {listContextLabel
                                  ? `${task.subtaskProgress} · `
                                  : task.subtaskProgress}
                              </Text>
                            ) : null}
                            {listContextLabel ? (
                              <Text style={{ fontSize: 10 }} color={textMuted} maxLines={1}>
                                {listContextLabel}
                              </Text>
                            ) : null}
                          </Row>
                        ) : null}
                      </Column>
                    </Row>
                  </Button>
                </Row>
              );
            }

            return (
              <Button
                key={task.id}
                colors={{ containerColor: 'transparent', contentColor: textPrimary }}
                modifiers={[
                  openURL(
                    `synx://list/${encodeURIComponent(taskListId)}?task=${encodeURIComponent(task.id)}`,
                  ),
                ]}
              >
                <Row
                  modifiers={[
                    fillMaxWidth(),
                    padding(6, 4, 6, 4),
                    background(cardBg),
                    cornerRadius(8),
                  ]}
                  verticalAlignment="center"
                >
                  {priorityDotColor !== 'transparent' ? (
                    <Box modifiers={[size(6, 6), background(priorityDotColor), cornerRadius(3)]} />
                  ) : null}
                  <Column modifiers={[width(taskTextWidth), padding(6, 0, 6, 0)]}>
                    <Text
                      style={{ fontSize: 13, fontWeight: '500' }}
                      color={textPrimary}
                      maxLines={1}
                    >
                      {task.text}
                    </Text>
                    {task.isRunning ||
                    task.subtaskProgress ||
                    task.reminderLabel ||
                    listContextLabel ? (
                      <Row verticalAlignment="center">
                        {task.isRunning ? (
                          <Text
                            style={{ fontSize: 10, fontWeight: 'bold' }}
                            color={accent}
                            maxLines={1}
                          >
                            {task.reminderLabel || task.subtaskProgress || listContextLabel
                              ? '⏱ · '
                              : '⏱'}
                          </Text>
                        ) : null}
                        {task.reminderLabel ? (
                          <Text
                            style={{
                              fontSize: 10,
                              fontWeight: task.isOverdue ? 'bold' : 'normal',
                            }}
                            color={task.isOverdue ? '#EF4444' : textMuted}
                            maxLines={1}
                          >
                            {task.subtaskProgress || listContextLabel
                              ? `${task.reminderLabel} · `
                              : task.reminderLabel}
                          </Text>
                        ) : null}
                        {task.subtaskProgress ? (
                          <Text style={{ fontSize: 10 }} color={textMuted} maxLines={1}>
                            {listContextLabel ? `${task.subtaskProgress} · ` : task.subtaskProgress}
                          </Text>
                        ) : null}
                        {listContextLabel ? (
                          <Text style={{ fontSize: 10 }} color={textMuted} maxLines={1}>
                            {listContextLabel}
                          </Text>
                        ) : null}
                      </Row>
                    ) : null}
                  </Column>
                </Row>
              </Button>
            );
          })}
        </LazyColumn>
      )}
    </Column>
  );
}

export const initialAgendaSnapshot: AgendaWidgetSnapshot = {
  tasks: [],
  overdueCount: 0,
  todayCount: 0,
  totalCount: 0,
  pendingOps: [],
  isLoggedIn: false,
  includeSharedLists: true,
  lastUpdated: 0,
};

export default createWidget('AgendaWidget', AgendaWidget, initialAgendaSnapshot);
