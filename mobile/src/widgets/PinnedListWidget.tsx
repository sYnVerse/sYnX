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
import type { ListWidgetSnapshot, WidgetTaskItem } from '../shared/widget-snapshot';

export function PinnedListWidget(
  props: ListWidgetSnapshot,
  environment: { colorScheme?: 'light' | 'dark'; width?: number; height?: number },
) {
  'widget';
  const isDark = environment?.colorScheme !== 'light';
  const widgetWidth = environment?.width ?? 300;
  const isNarrowHeader = widgetWidth < 240;
  const countLabel = `${props.doneCount}/${props.totalCount}`;
  const countWidth = countLabel.length * 7 + 12;
  const addButtonWidth = props.canEdit ? (isNarrowHeader ? 36 : 64) : 0;
  const switchButtonWidth = 32;
  // Android widget rows can't share leftover space; reserve room for controls.
  const titleWidth = Math.max(
    48,
    widgetWidth - 24 - countWidth - (switchButtonWidth + 6) - addButtonWidth - 12,
  );
  // Fixed text width keeps long titles from squeezing metadata into a tall column.
  const taskTextWidth = Math.max(60, widgetWidth - 24 - 12 - (props.canEdit ? 40 : 0) - 6 - 8);
  const undoButtonWidth = 52;
  const pendingTextWidth = Math.max(48, taskTextWidth - undoButtonWidth - 6);

  const colors = {
    bg: isDark ? '#18181B' : '#FFFFFF',
    cardBg: isDark ? '#27272A' : '#F4F4F5',
    textPrimary: isDark ? '#F4F4F5' : '#18181B',
    textMuted: isDark ? '#A1A1AA' : '#71717A',
    accent: '#6366F1',
    accentLight: isDark ? '#312E81' : '#EEF2FF',
  };

  const getPriorityDotColor = (priority: WidgetTaskItem['priority']) => {
    if (priority === 'high') return '#EF4444';
    if (priority === 'medium') return '#F59E0B';
    if (priority === 'low') return '#3B82F6';
    return 'transparent';
  };

  const isRecurringTask = (task: WidgetTaskItem) => {
    const recurrence: string | null | undefined = task.recurrence;
    return Boolean(recurrence && recurrence !== 'none');
  };

  const isTaskDone = (task: WidgetTaskItem) => task.pendingCompletedAt != null || task.completed;

  const renderTaskMeta = (task: WidgetTaskItem) => {
    if (!task.isRunning && !task.subtaskProgress && !task.reminderLabel) {
      return null;
    }
    const hasAfterTimer = Boolean(task.subtaskProgress || task.reminderLabel);
    const subtaskText = task.reminderLabel ? `${task.subtaskProgress} · ` : task.subtaskProgress;
    return (
      <Row verticalAlignment="center">
        {task.isRunning ? (
          <Text style={{ fontSize: 10, fontWeight: 'bold' }} color={colors.accent} maxLines={1}>
            {hasAfterTimer ? '⏱ · ' : '⏱'}
          </Text>
        ) : null}
        {task.subtaskProgress ? (
          <Text style={{ fontSize: 10 }} color={colors.textMuted} maxLines={1}>
            {subtaskText}
          </Text>
        ) : null}
        {task.reminderLabel ? (
          <Text
            style={{
              fontSize: 10,
              fontWeight: task.isOverdue ? 'bold' : 'normal',
            }}
            color={task.isOverdue ? '#EF4444' : colors.textMuted}
            maxLines={1}
          >
            {task.reminderLabel}
          </Text>
        ) : null}
      </Row>
    );
  };

  const renderTaskContent = (task: WidgetTaskItem, priorityDotColor: string) => (
    <Row modifiers={[fillMaxWidth()]} verticalAlignment="center">
      {priorityDotColor !== 'transparent' ? (
        <Box modifiers={[size(6, 6), background(priorityDotColor), cornerRadius(3)]} />
      ) : null}
      <Column modifiers={[width(taskTextWidth), padding(6, 0, 6, 0)]}>
        <Text style={{ fontSize: 13, fontWeight: '500' }} color={colors.textPrimary} maxLines={1}>
          {task.text}
        </Text>
        {renderTaskMeta(task)}
      </Column>
    </Row>
  );

  const makeUndoHandler = (taskId: string) => () => {
    'worklet';
    const now = Date.now();
    const existingTasks = props.tasks || [];
    const currentTask = existingTasks.find((t) => t.id === taskId);
    if (!currentTask || (currentTask.pendingCompletedAt == null && !currentTask.completed)) {
      return undefined;
    }
    const opId = `w_${taskId}_${now}_${Math.floor(Math.random() * 1e9).toString(36)}`;
    const recurrence: string | null | undefined = currentTask.recurrence;
    const isRecurring = Boolean(recurrence && recurrence !== 'none');
    const nextTasks = existingTasks.map((t) => {
      if (t.id !== taskId) return t;
      const restored: WidgetTaskItem = {
        id: t.id,
        text: t.text,
        completed: false,
        priority: t.priority,
        recurrence: t.recurrence,
      };
      if (t.recurrenceAnchorAt != null) restored.recurrenceAnchorAt = t.recurrenceAnchorAt;
      if (t.reminderAt != null) restored.reminderAt = t.reminderAt;
      if (t.reminderLabel != null) restored.reminderLabel = t.reminderLabel;
      if (t.isOverdue != null) restored.isOverdue = t.isOverdue;
      if (t.isRunning != null) restored.isRunning = t.isRunning;
      if (t.subtaskProgress != null) restored.subtaskProgress = t.subtaskProgress;
      if (t.hasOpenSubtasks != null) restored.hasOpenSubtasks = t.hasOpenSubtasks;
      return restored;
    });
    const baseDone = props.doneCount || 0;
    const nextDone = isRecurring ? baseDone : Math.max(0, baseDone - 1);
    const nextOp = {
      todoId: taskId,
      listId: props.listId,
      completed: false,
      at: now,
      opId,
    };
    return {
      ...props,
      tasks: nextTasks,
      doneCount: nextDone,
      pendingOps: [...(props.pendingOps || []), nextOp],
      lastTapAt: 0,
    };
  };

  const makeCompleteHandler = (taskId: string) => () => {
    'worklet';
    const now = Date.now();
    const existingTasks = props.tasks || [];
    const currentTask = existingTasks.find((t) => t.id === taskId);
    if (!currentTask || currentTask.pendingCompletedAt != null || currentTask.completed) {
      return undefined;
    }
    const lastTap = props.lastTapAt;
    if (typeof lastTap === 'number' && now >= lastTap && now - lastTap < 800) {
      return undefined;
    }
    const opId = `w_${taskId}_${now}_${Math.floor(Math.random() * 1e9).toString(36)}`;
    const recurrence: string | null | undefined = currentTask.recurrence;
    const isRecurring = Boolean(recurrence && recurrence !== 'none');
    const nextTasks = existingTasks.map((t) =>
      t.id === taskId ? { ...t, completed: true, pendingCompletedAt: now } : t,
    );
    const incremented = (props.doneCount || 0) + 1;
    const nextDone = isRecurring
      ? props.doneCount || 0
      : props.totalCount > 0
        ? Math.min(incremented, props.totalCount)
        : incremented;
    const nextOp = {
      todoId: taskId,
      listId: props.listId,
      completed: true,
      at: now,
      opId,
      ...(isRecurring ? { expectedReminderAt: currentTask.reminderAt ?? null } : {}),
    };
    return {
      ...props,
      tasks: nextTasks,
      doneCount: nextDone,
      pendingOps: [...(props.pendingOps || []), nextOp],
      lastTapAt: now,
    };
  };

  const renderPendingRow = (task: WidgetTaskItem, priorityDotColor: string) => {
    const handleUndo = makeUndoHandler(task.id);
    const hasMeta = Boolean(task.isRunning || task.subtaskProgress || task.reminderLabel);
    return (
      <Row
        key={task.id}
        modifiers={[
          fillMaxWidth(),
          padding(6, 4, 6, 4),
          background(colors.cardBg),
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
              modifiers={[size(18, 18), background(colors.accent), cornerRadius(4)]}
              contentAlignment="center"
            >
              <Text style={{ fontSize: 12, fontWeight: 'bold' }} color="#FFFFFF">
                ✓
              </Text>
            </Box>
          </Box>
        </Button>
        {priorityDotColor !== 'transparent' ? (
          <Box modifiers={[size(6, 6), background(colors.textMuted), cornerRadius(3)]} />
        ) : null}
        <Column modifiers={[width(pendingTextWidth), padding(6, 0, 4, 0)]}>
          <Text
            style={{ fontSize: 13, fontWeight: '500', textDecoration: 'lineThrough' }}
            color={colors.textMuted}
            maxLines={1}
          >
            {task.text}
          </Text>
          {hasMeta ? (
            <Text style={{ fontSize: 10 }} color={colors.textMuted} maxLines={1}>
              Done
            </Text>
          ) : null}
        </Column>
        <Row modifiers={[fillMaxWidth()]} verticalAlignment="center" horizontalArrangement="end">
          <Button
            target={`undo:${task.id}`}
            colors={{ containerColor: colors.accentLight, contentColor: colors.accent }}
            modifiers={[width(undoButtonWidth), padding(4, 5, 4, 5), cornerRadius(6)]}
            onClick={handleUndo}
          >
            <Box modifiers={[fillMaxWidth()]} contentAlignment="center">
              <Text style={{ fontSize: 11, fontWeight: 'bold' }} color={colors.accent} maxLines={1}>
                Undo
              </Text>
            </Box>
          </Button>
        </Row>
      </Row>
    );
  };

  const renderEditableRow = (task: WidgetTaskItem, priorityDotColor: string) => {
    const opensAppToComplete = Boolean(task.hasOpenSubtasks) && !isRecurringTask(task);
    const completeModifiers = opensAppToComplete
      ? [size(40, 32), openURL(`synx://list/${props.listId}?task=${task.id}&action=completeTask`)]
      : [size(40, 32)];
    return (
      <Row
        key={task.id}
        modifiers={[
          fillMaxWidth(),
          padding(6, 4, 6, 4),
          background(colors.cardBg),
          cornerRadius(8),
        ]}
        verticalAlignment="center"
      >
        <Button
          target={opensAppToComplete ? undefined : `complete:${task.id}`}
          colors={{ containerColor: 'transparent', contentColor: colors.textPrimary }}
          modifiers={completeModifiers}
          onClick={opensAppToComplete ? undefined : makeCompleteHandler(task.id)}
        >
          <Box modifiers={[size(40, 32)]} contentAlignment="center">
            <Box
              modifiers={[
                size(18, 18),
                background(colors.textMuted),
                cornerRadius(4),
                paddingAll(2),
              ]}
            >
              <Box modifiers={[fillMaxSize(), background(colors.cardBg), cornerRadius(3)]} />
            </Box>
          </Box>
        </Button>
        <Button
          colors={{ containerColor: 'transparent', contentColor: colors.textPrimary }}
          modifiers={[fillMaxWidth(), openURL(`synx://list/${props.listId}?task=${task.id}`)]}
        >
          {renderTaskContent(task, priorityDotColor)}
        </Button>
      </Row>
    );
  };

  const renderReadOnlyRow = (task: WidgetTaskItem, priorityDotColor: string) => (
    <Button
      key={task.id}
      colors={{ containerColor: 'transparent', contentColor: colors.textPrimary }}
      modifiers={[openURL(`synx://list/${props.listId}?task=${task.id}`)]}
    >
      <Row
        modifiers={[
          fillMaxWidth(),
          padding(6, 4, 6, 4),
          background(colors.cardBg),
          cornerRadius(8),
        ]}
        verticalAlignment="center"
      >
        {renderTaskContent(task, priorityDotColor)}
      </Row>
    </Button>
  );

  const renderTaskRow = (task: WidgetTaskItem) => {
    const priorityDotColor = getPriorityDotColor(task.priority);
    if (props.canEdit && isTaskDone(task)) {
      return renderPendingRow(task, priorityDotColor);
    }
    if (props.canEdit) {
      return renderEditableRow(task, priorityDotColor);
    }
    return renderReadOnlyRow(task, priorityDotColor);
  };

  const renderUnpinnedState = () => {
    const isUnpinnedSignedIn = props?.isLoggedIn && !props?.listId;
    const subtitle = isUnpinnedSignedIn
      ? 'Choose a list to pin here'
      : 'Pin a list in sYnX to view here';
    const targetUrl = isUnpinnedSignedIn ? 'synx://pick-pinned-list' : 'synx://';
    const ctaLabel = isUnpinnedSignedIn ? 'Choose a list' : 'Open sYnX';
    return (
      <Column
        modifiers={[fillMaxSize(), paddingAll(16), background(colors.bg), cornerRadius(16)]}
        horizontalAlignment="center"
        verticalArrangement="center"
      >
        <Text style={{ fontSize: 20, fontWeight: '800' }} color={colors.textPrimary}>
          sYnX
        </Text>
        <Text
          style={{ fontSize: 13, fontWeight: '500' }}
          color={colors.textMuted}
          modifiers={[padding(0, 4, 0, 12)]}
        >
          {subtitle}
        </Text>
        <Button
          colors={{ containerColor: colors.accent, contentColor: '#FFFFFF' }}
          modifiers={[padding(16, 8, 16, 8), cornerRadius(12), openURL(targetUrl)]}
        >
          <Text style={{ fontSize: 13, fontWeight: 'bold' }} color="#FFFFFF">
            {ctaLabel}
          </Text>
        </Button>
      </Column>
    );
  };

  const renderHeader = () => {
    const showOwnershipBadge = Boolean(props.ownershipLabel && props.ownershipLabel !== 'Yours');
    const titleText = `${props.categoryEmoji || '📌'} ${props.listTitle || 'Pinned List'}`;
    return (
      <Row modifiers={[fillMaxWidth(), padding(0, 0, 0, 8)]} verticalAlignment="center">
        <Button
          colors={{ containerColor: 'transparent', contentColor: colors.textPrimary }}
          modifiers={[width(titleWidth), openURL(`synx://list/${props.listId}`)]}
        >
          <Row verticalAlignment="center">
            <Text
              style={{ fontSize: 15, fontWeight: 'bold' }}
              color={colors.textPrimary}
              maxLines={1}
            >
              {titleText}
            </Text>
            {showOwnershipBadge ? (
              <Box
                modifiers={[padding(6, 2, 6, 2), background(colors.accentLight), cornerRadius(6)]}
              >
                <Text style={{ fontSize: 10, fontWeight: '600' }} color={colors.accent}>
                  {props.ownershipLabel}
                </Text>
              </Box>
            ) : null}
          </Row>
        </Button>
        <Row modifiers={[fillMaxWidth()]} verticalAlignment="center" horizontalArrangement="end">
          <Box modifiers={[padding(6, 2, 6, 2), background(colors.cardBg), cornerRadius(6)]}>
            <Text style={{ fontSize: 11, fontWeight: '600' }} color={colors.textMuted}>
              {countLabel}
            </Text>
          </Box>
          <Box modifiers={[width(6)]} />
          <Button
            colors={{ containerColor: colors.cardBg, contentColor: colors.textPrimary }}
            modifiers={[
              padding(0, 4, 0, 4),
              width(switchButtonWidth),
              cornerRadius(8),
              openURL('synx://pick-pinned-list'),
            ]}
          >
            <Text
              style={{ fontSize: 13, fontWeight: 'bold' }}
              color={colors.textPrimary}
              maxLines={1}
            >
              ⇄
            </Text>
          </Button>
          {props.canEdit ? <Box modifiers={[width(6)]} /> : null}
          {props.canEdit ? (
            <Button
              colors={{ containerColor: colors.accent, contentColor: '#FFFFFF' }}
              modifiers={[
                padding(isNarrowHeader ? 0 : 8, 4, isNarrowHeader ? 0 : 8, 4),
                width(addButtonWidth),
                cornerRadius(8),
                openURL(`synx://list/${props.listId}?action=newTask`),
              ]}
            >
              <Text style={{ fontSize: 12, fontWeight: 'bold' }} color="#FFFFFF" maxLines={1}>
                {isNarrowHeader ? '+' : '+ Add'}
              </Text>
            </Button>
          ) : null}
        </Row>
      </Row>
    );
  };

  const renderEmptyState = () => {
    const emptyLabel =
      props.categoryEmoji === '⏰' ? 'No upcoming reminders ⏰' : 'All caught up! 🎉';
    return (
      <Column modifiers={[fillMaxSize()]} horizontalAlignment="center" verticalArrangement="center">
        <Text style={{ fontSize: 14, fontWeight: '500' }} color={colors.textMuted}>
          {emptyLabel}
        </Text>
        {props.canEdit ? (
          <Button
            colors={{ containerColor: colors.cardBg, contentColor: colors.accent }}
            modifiers={[
              padding(12, 6, 12, 6),
              cornerRadius(8),
              openURL(`synx://list/${props.listId}?action=newTask`),
            ]}
          >
            <Text style={{ fontSize: 12, fontWeight: '600' }} color={colors.accent}>
              + Add task
            </Text>
          </Button>
        ) : null}
      </Column>
    );
  };

  if (!props?.isLoggedIn || !props?.listId) {
    return renderUnpinnedState();
  }

  const displayTasks = props.tasks || [];

  return (
    <Column modifiers={[fillMaxSize(), paddingAll(12), background(colors.bg), cornerRadius(16)]}>
      {renderHeader()}
      {displayTasks.length === 0 ? (
        renderEmptyState()
      ) : (
        <LazyColumn
          modifiers={[fillMaxWidth(), fillMaxSize()]}
          verticalArrangement={{ spacedBy: 4 }}
        >
          {displayTasks.map(renderTaskRow)}
        </LazyColumn>
      )}
    </Column>
  );
}

export const initialSnapshot: ListWidgetSnapshot = {
  listId: '',
  listTitle: 'sYnX',
  categoryEmoji: '📌',
  canEdit: false,
  isOwner: true,
  ownershipLabel: '',
  tasks: [],
  doneCount: 0,
  totalCount: 0,
  pendingOps: [],
  isLoggedIn: false,
  lastUpdated: 0,
};

export default createWidget('PinnedListWidget', PinnedListWidget, initialSnapshot);
