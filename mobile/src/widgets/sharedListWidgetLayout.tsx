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
import type {
  ListWidgetSnapshot,
  WidgetBundledListEntry,
  WidgetSelectionMode,
  WidgetTaskItem,
} from '../shared/widget-snapshot';

/**
 * Shared `'widget'` layout compiled into a standalone string by `babel-preset-expo`.
 * Keep every helper inside this function body: the Android Hermes widget runtime
 * evaluates only the serialized function with UI globals and props/environment.
 */
export function listWidgetLayout(
  props: ListWidgetSnapshot,
  environment: { colorScheme?: 'light' | 'dark'; width?: number; height?: number },
) {
  'widget';
  const isDark = environment?.colorScheme !== 'light';
  const widgetWidth = environment?.width ?? 300;
  const isNarrowHeader = widgetWidth < 240;
  const isCrossListUpNext = props?.selectedMode === 'up-next' && !props?.listId;
  const countLabel = isCrossListUpNext
    ? `${props.totalCount}`
    : `${props.doneCount}/${props.totalCount}`;
  const countWidth = countLabel.length * 7 + 12;
  const addButtonWidth = props.canEdit ? (isNarrowHeader ? 36 : 64) : 0;
  const switchButtonWidth = 32;
  // Android widget rows can't share leftover space; reserve room for controls.
  const titleWidth = Math.max(
    48,
    widgetWidth - 24 - countWidth - (switchButtonWidth + 6) - addButtonWidth - 12,
  );
  const taskTextWidth = Math.max(60, widgetWidth - 24 - 12 - (props.canEdit ? 40 : 0) - 6 - 8);
  const undoButtonWidth = 52;
  const pendingTextWidth = Math.max(48, taskTextWidth - undoButtonWidth - 6);
  const widgetName = props?.widgetName || 'CurrentListWidget';
  const pickerDeepLink = `synx://pick-widget-list?widget=${encodeURIComponent(widgetName)}`;
  const effectiveMode: WidgetSelectionMode = props?.selectedMode || 'auto';
  const pickerOpen = Boolean(props?.pickerOpen);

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

  const restoreTask = (task: WidgetTaskItem): WidgetTaskItem => {
    const restored: WidgetTaskItem = {
      id: task.id,
      text: task.text,
      completed: false,
      priority: task.priority,
      recurrence: task.recurrence,
    };
    if (task.recurrenceAnchorAt != null) restored.recurrenceAnchorAt = task.recurrenceAnchorAt;
    if (task.reminderAt != null) restored.reminderAt = task.reminderAt;
    if (task.reminderLabel != null) restored.reminderLabel = task.reminderLabel;
    if (task.isOverdue != null) restored.isOverdue = task.isOverdue;
    if (task.isRunning != null) restored.isRunning = task.isRunning;
    if (task.subtaskProgress != null) restored.subtaskProgress = task.subtaskProgress;
    if (task.hasOpenSubtasks != null) restored.hasOpenSubtasks = task.hasOpenSubtasks;
    if (task.listId != null) restored.listId = task.listId;
    if (task.listTitle != null) restored.listTitle = task.listTitle;
    if (task.listEmoji != null) restored.listEmoji = task.listEmoji;
    if (task.canEdit != null) restored.canEdit = task.canEdit;
    return restored;
  };

  const patchBundledEntry = (
    entry: WidgetBundledListEntry,
    taskId: string,
    targetListId: string,
    completed: boolean,
    at: number,
    isRecurring: boolean,
  ): WidgetBundledListEntry => {
    const matchesList = Boolean(entry.listId && entry.listId === targetListId);
    const hasTask = Array.isArray(entry.tasks) && entry.tasks.some((t) => t.id === taskId);
    if (!matchesList && !hasTask) return entry;
    const nextTasks = (entry.tasks || []).map((t) => {
      if (t.id !== taskId) return t;
      return completed ? { ...t, completed: true, pendingCompletedAt: at } : restoreTask(t);
    });
    if (!matchesList || isRecurring) {
      return { ...entry, tasks: nextTasks };
    }
    const baseDone = entry.doneCount || 0;
    const nextDone = completed
      ? entry.totalCount > 0
        ? Math.min(baseDone + 1, entry.totalCount)
        : baseDone + 1
      : Math.max(0, baseDone - 1);
    return { ...entry, tasks: nextTasks, doneCount: nextDone };
  };

  const applySelectionToProps = (
    mode: WidgetSelectionMode,
    listId: string,
    entry: WidgetBundledListEntry | undefined,
  ) => {
    const now = Date.now();
    const fallbackTitle = mode === 'up-next' ? 'Up Next' : 'sYnX';
    const fallbackEmoji = mode === 'up-next' ? '⏰' : '📋';
    return {
      ...props,
      selectedMode: mode,
      selectedListId: listId,
      selectedChangedAt: now,
      pickerOpen: false,
      listId: entry ? entry.listId : listId,
      listTitle: entry ? entry.listTitle : fallbackTitle,
      categoryEmoji: entry ? entry.categoryEmoji : fallbackEmoji,
      canEdit: entry ? entry.canEdit : mode === 'up-next',
      isOwner: entry ? entry.isOwner : true,
      ownershipLabel: entry ? entry.ownershipLabel : '',
      tasks: entry ? entry.tasks || [] : [],
      doneCount: entry ? entry.doneCount || 0 : 0,
      totalCount: entry ? entry.totalCount || 0 : 0,
    };
  };

  const togglePicker = () => {
    'worklet';
    return {
      ...props,
      pickerOpen: !props.pickerOpen,
    };
  };

  const makeSelectAutoHandler = () => () => {
    'worklet';
    const bundled = props.availableLists || [];
    const targetId = props.autoListId || '';
    const match = (targetId && bundled.find((e) => e.listId === targetId)) || bundled[0];
    return applySelectionToProps('auto', '', match);
  };

  const makeSelectUpNextHandler = () => () => {
    'worklet';
    return applySelectionToProps('up-next', '', props.upNextEntry);
  };

  const makeSelectListHandler = (targetListId: string) => () => {
    'worklet';
    const match = (props.availableLists || []).find((e) => e.listId === targetListId);
    if (!match) return undefined;
    return applySelectionToProps('list', targetListId, match);
  };

  const makeUndoHandler = (taskId: string) => () => {
    'worklet';
    const now = Date.now();
    const existingTasks = props.tasks || [];
    const currentTask = existingTasks.find((t) => t.id === taskId);
    if (!currentTask || (currentTask.pendingCompletedAt == null && !currentTask.completed)) {
      return undefined;
    }
    const targetListId = currentTask.listId || props.listId;
    const opId = `w_${taskId}_${now}_${Math.floor(Math.random() * 1e9).toString(36)}`;
    const recurrence: string | null | undefined = currentTask.recurrence;
    const isRecurring = Boolean(recurrence && recurrence !== 'none');
    const nextTasks = existingTasks.map((t) => (t.id === taskId ? restoreTask(t) : t));
    const baseDone = props.doneCount || 0;
    const nextDone = isRecurring || isCrossListUpNext ? baseDone : Math.max(0, baseDone - 1);
    const nextOp = {
      todoId: taskId,
      listId: targetListId,
      completed: false,
      at: now,
      opId,
    };
    const nextAvailableLists = Array.isArray(props.availableLists)
      ? props.availableLists.map((entry) =>
          patchBundledEntry(entry, taskId, targetListId, false, now, isRecurring),
        )
      : undefined;
    const nextUpNextEntry = props.upNextEntry
      ? patchBundledEntry(props.upNextEntry, taskId, targetListId, false, now, isRecurring)
      : undefined;
    return {
      ...props,
      tasks: nextTasks,
      doneCount: nextDone,
      pendingOps: [...(props.pendingOps || []), nextOp],
      lastTapAt: 0,
      ...(nextAvailableLists ? { availableLists: nextAvailableLists } : {}),
      ...(nextUpNextEntry ? { upNextEntry: nextUpNextEntry } : {}),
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
    const targetListId = currentTask.listId || props.listId;
    const opId = `w_${taskId}_${now}_${Math.floor(Math.random() * 1e9).toString(36)}`;
    const recurrence: string | null | undefined = currentTask.recurrence;
    const isRecurring = Boolean(recurrence && recurrence !== 'none');
    const nextTasks = existingTasks.map((t) =>
      t.id === taskId ? { ...t, completed: true, pendingCompletedAt: now } : t,
    );
    const incremented = (props.doneCount || 0) + 1;
    const nextDone =
      isRecurring || isCrossListUpNext
        ? props.doneCount || 0
        : props.totalCount > 0
          ? Math.min(incremented, props.totalCount)
          : incremented;
    const nextOp = {
      todoId: taskId,
      listId: targetListId,
      completed: true,
      at: now,
      opId,
      ...(isRecurring ? { expectedReminderAt: currentTask.reminderAt ?? null } : {}),
    };
    const nextAvailableLists = Array.isArray(props.availableLists)
      ? props.availableLists.map((entry) =>
          patchBundledEntry(entry, taskId, targetListId, true, now, isRecurring),
        )
      : undefined;
    const nextUpNextEntry = props.upNextEntry
      ? patchBundledEntry(props.upNextEntry, taskId, targetListId, true, now, isRecurring)
      : undefined;
    return {
      ...props,
      tasks: nextTasks,
      doneCount: nextDone,
      pendingOps: [...(props.pendingOps || []), nextOp],
      lastTapAt: now,
      ...(nextAvailableLists ? { availableLists: nextAvailableLists } : {}),
      ...(nextUpNextEntry ? { upNextEntry: nextUpNextEntry } : {}),
    };
  };

  const renderTaskMeta = (task: WidgetTaskItem) => {
    const showListName = Boolean(isCrossListUpNext && task.listTitle);
    if (!task.isRunning && !task.subtaskProgress && !task.reminderLabel && !showListName) {
      return null;
    }
    const listLabel = showListName
      ? `${task.listEmoji ? `${task.listEmoji} ` : ''}${task.listTitle}`
      : '';
    const hasAfterTimer = Boolean(task.subtaskProgress || task.reminderLabel || listLabel);
    const hasAfterSubtask = Boolean(task.reminderLabel || listLabel);
    const subtaskText = hasAfterSubtask ? `${task.subtaskProgress} · ` : task.subtaskProgress;
    const reminderText = listLabel ? `${task.reminderLabel} · ` : task.reminderLabel;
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
            {reminderText}
          </Text>
        ) : null}
        {listLabel ? (
          <Text style={{ fontSize: 10 }} color={colors.textMuted} maxLines={1}>
            {listLabel}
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
    const taskListId = task.listId || props.listId;
    const opensAppToComplete = Boolean(task.hasOpenSubtasks) && !isRecurringTask(task);
    const completeModifiers = opensAppToComplete
      ? [size(40, 32), openURL(`synx://list/${taskListId}?task=${task.id}&action=completeTask`)]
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
          modifiers={[fillMaxWidth(), openURL(`synx://list/${taskListId}?task=${task.id}`)]}
        >
          {renderTaskContent(task, priorityDotColor)}
        </Button>
      </Row>
    );
  };

  const renderReadOnlyRow = (task: WidgetTaskItem, priorityDotColor: string) => {
    const taskListId = task.listId || props.listId;
    return (
      <Button
        key={task.id}
        colors={{ containerColor: 'transparent', contentColor: colors.textPrimary }}
        modifiers={[openURL(`synx://list/${taskListId}?task=${task.id}`)]}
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
  };

  const renderTaskRow = (task: WidgetTaskItem) => {
    const priorityDotColor = getPriorityDotColor(task.priority);
    const taskEditable = props.canEdit && task.canEdit !== false;
    if (taskEditable && isTaskDone(task)) {
      return renderPendingRow(task, priorityDotColor);
    }
    if (taskEditable) {
      return renderEditableRow(task, priorityDotColor);
    }
    return renderReadOnlyRow(task, priorityDotColor);
  };

  const renderPickerRow = (options: {
    key: string;
    target: string;
    emoji: string;
    title: string;
    badge?: string;
    selected: boolean;
    onClick: () => unknown;
  }) => {
    const badgeWidth = options.badge ? options.badge.length * 7 + 12 : 0;
    const checkWidth = options.selected ? 20 : 0;
    const labelWidth = Math.max(60, widgetWidth - 24 - 16 - 24 - badgeWidth - checkWidth - 8);
    return (
      <Button
        key={options.key}
        target={options.target}
        colors={{
          containerColor: options.selected ? colors.accentLight : colors.cardBg,
          contentColor: options.selected ? colors.accent : colors.textPrimary,
        }}
        modifiers={[fillMaxWidth(), padding(8, 6, 8, 6), cornerRadius(8)]}
        onClick={options.onClick}
      >
        <Row modifiers={[fillMaxWidth()]} verticalAlignment="center">
          <Text style={{ fontSize: 13 }} color={colors.textPrimary}>
            {options.emoji}
          </Text>
          <Box modifiers={[width(6)]} />
          <Text
            style={{ fontSize: 13, fontWeight: options.selected ? 'bold' : '500' }}
            color={options.selected ? colors.accent : colors.textPrimary}
            maxLines={1}
            modifiers={[width(labelWidth)]}
          >
            {options.title}
          </Text>
          <Row modifiers={[fillMaxWidth()]} verticalAlignment="center" horizontalArrangement="end">
            {options.badge ? (
              <Text style={{ fontSize: 11, fontWeight: '600' }} color={colors.textMuted}>
                {options.badge}
              </Text>
            ) : null}
            {options.selected ? (
              <Text
                style={{ fontSize: 13, fontWeight: 'bold' }}
                color={colors.accent}
                modifiers={[padding(6, 0, 0, 0)]}
              >
                ✓
              </Text>
            ) : null}
          </Row>
        </Row>
      </Button>
    );
  };

  const renderInlinePicker = () => {
    const bundled = props.availableLists || [];
    const upNextCount = props.upNextEntry ? `${props.upNextEntry.totalCount}` : undefined;
    return (
      <LazyColumn modifiers={[fillMaxWidth(), fillMaxSize()]} verticalArrangement={{ spacedBy: 4 }}>
        {renderPickerRow({
          key: 'picker-auto',
          target: 'select-list:auto',
          emoji: '✨',
          title: 'Active List (Auto)',
          selected: effectiveMode === 'auto',
          onClick: makeSelectAutoHandler(),
        })}
        {renderPickerRow({
          key: 'picker-up-next',
          target: 'select-list:up-next',
          emoji: '⏰',
          title: 'Up Next',
          badge: upNextCount,
          selected: effectiveMode === 'up-next',
          onClick: makeSelectUpNextHandler(),
        })}
        {bundled.map((entry) =>
          renderPickerRow({
            key: `picker-list-${entry.listId}`,
            target: `select-list:${entry.listId}`,
            emoji: entry.categoryEmoji || '📋',
            title: entry.listTitle || 'List',
            badge: `${entry.doneCount}/${entry.totalCount}`,
            selected: effectiveMode === 'list' && props.selectedListId === entry.listId,
            onClick: makeSelectListHandler(entry.listId),
          }),
        )}
        <Button
          key="picker-more"
          colors={{ containerColor: 'transparent', contentColor: colors.accent }}
          modifiers={[
            fillMaxWidth(),
            padding(8, 6, 8, 6),
            cornerRadius(8),
            openURL(pickerDeepLink),
          ]}
        >
          <Text style={{ fontSize: 12, fontWeight: '600' }} color={colors.accent} maxLines={1}>
            More lists in sYnX...
          </Text>
        </Button>
      </LazyColumn>
    );
  };

  const renderLoggedOut = () => {
    const isSignedInEmpty = props?.isLoggedIn && !props?.listId && !isCrossListUpNext;
    const hasBundledOptions = Boolean(props?.availableLists && props.availableLists.length > 0);
    const subtitle = isSignedInEmpty ? 'Choose a list to view here' : 'Sign in to view your tasks';
    const ctaLabel = isSignedInEmpty ? 'Choose a list' : 'Open sYnX';
    const ctaUrl = isSignedInEmpty ? pickerDeepLink : 'synx://';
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
        {isSignedInEmpty && hasBundledOptions ? (
          <Button
            target="toggle-picker"
            colors={{ containerColor: colors.accent, contentColor: '#FFFFFF' }}
            modifiers={[padding(16, 8, 16, 8), cornerRadius(12)]}
            onClick={togglePicker}
          >
            <Text style={{ fontSize: 13, fontWeight: 'bold' }} color="#FFFFFF">
              {ctaLabel}
            </Text>
          </Button>
        ) : (
          <Button
            colors={{ containerColor: colors.accent, contentColor: '#FFFFFF' }}
            modifiers={[padding(16, 8, 16, 8), cornerRadius(12), openURL(ctaUrl)]}
          >
            <Text style={{ fontSize: 13, fontWeight: 'bold' }} color="#FFFFFF">
              {ctaLabel}
            </Text>
          </Button>
        )}
      </Column>
    );
  };

  const renderHeader = () => {
    const showOwnershipBadge = Boolean(
      !isCrossListUpNext && props.ownershipLabel && props.ownershipLabel !== 'Yours',
    );
    const fallbackTitle = isCrossListUpNext ? 'Up Next' : 'My Tasks';
    const titleEmoji = props.categoryEmoji || (isCrossListUpNext ? '⏰' : '📋');
    const indicator = pickerOpen ? ' ▴' : ' ▾';
    const titleText = `${titleEmoji} ${props.listTitle || fallbackTitle}${indicator}`;
    const addUrl = props.listId ? `synx://list/${props.listId}?action=newTask` : 'synx://quick-add';
    return (
      <Row modifiers={[fillMaxWidth(), padding(0, 0, 0, 8)]} verticalAlignment="center">
        <Button
          target="toggle-picker"
          colors={{ containerColor: 'transparent', contentColor: colors.textPrimary }}
          modifiers={[width(titleWidth)]}
          onClick={togglePicker}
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
            target="toggle-picker"
            colors={{
              containerColor: pickerOpen ? colors.accentLight : colors.cardBg,
              contentColor: pickerOpen ? colors.accent : colors.textPrimary,
            }}
            modifiers={[padding(0, 4, 0, 4), width(switchButtonWidth), cornerRadius(8)]}
            onClick={togglePicker}
          >
            <Text
              style={{ fontSize: 13, fontWeight: 'bold' }}
              color={pickerOpen ? colors.accent : colors.textPrimary}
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
                openURL(addUrl),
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
      props.selectedMode === 'up-next' || props.categoryEmoji === '⏰'
        ? 'No upcoming reminders ⏰'
        : 'All caught up! 🎉';
    const addUrl = props.listId ? `synx://list/${props.listId}?action=newTask` : 'synx://quick-add';
    return (
      <Column modifiers={[fillMaxSize()]} horizontalAlignment="center" verticalArrangement="center">
        <Text style={{ fontSize: 14, fontWeight: '500' }} color={colors.textMuted}>
          {emptyLabel}
        </Text>
        {props.canEdit ? (
          <Button
            colors={{ containerColor: colors.cardBg, contentColor: colors.accent }}
            modifiers={[padding(12, 6, 12, 6), cornerRadius(8), openURL(addUrl)]}
          >
            <Text style={{ fontSize: 12, fontWeight: '600' }} color={colors.accent}>
              + Add task
            </Text>
          </Button>
        ) : null}
      </Column>
    );
  };

  if (!props?.isLoggedIn || (!props?.listId && !isCrossListUpNext && !pickerOpen)) {
    return renderLoggedOut();
  }

  const displayTasks = props.tasks || [];

  return (
    <Column modifiers={[fillMaxSize(), paddingAll(12), background(colors.bg), cornerRadius(16)]}>
      {renderHeader()}
      {pickerOpen ? (
        renderInlinePicker()
      ) : displayTasks.length === 0 ? (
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
