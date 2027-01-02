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
import { createWidget } from 'expo-widgets';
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
  environment: {
    colorScheme?: 'light' | 'dark';
    date?: Date;
    widgetSize?: { width: number; height: number };
    width?: number;
    height?: number;
  },
) {
  'widget';

  const getColors = (isDark: boolean) =>
    isDark
      ? {
          bg: '#18181B',
          cardBg: '#27272A',
          textPrimary: '#F4F4F5',
          textMuted: '#A1A1AA',
          accent: '#6366F1',
          accentLight: '#312E81',
        }
      : {
          bg: '#FFFFFF',
          cardBg: '#F4F4F5',
          textPrimary: '#18181B',
          textMuted: '#71717A',
          accent: '#6366F1',
          accentLight: '#EEF2FF',
        };

  const getHeaderWidths = (config: { widgetWidth: number; countLabel: string }) => {
    const isNarrowHeader = config.widgetWidth < 240;
    const countWidth = config.countLabel.length * 7 + 12;
    const addButtonWidth = props.canEdit ? (isNarrowHeader ? 36 : 64) : 0;
    const switchButtonWidth = 32;
    // Android widget rows can't share leftover space; reserve room for controls.
    const titleWidth = Math.max(
      48,
      config.widgetWidth - 24 - countWidth - (switchButtonWidth + 6) - addButtonWidth - 12,
    );
    return { isNarrowHeader, addButtonWidth, switchButtonWidth, titleWidth };
  };

  const getTaskWidths = (widgetWidth: number) => {
    const reserved = props.canEdit ? 40 : 0;
    const taskTextWidth = Math.max(60, widgetWidth - 24 - 12 - reserved - 6 - 8);
    const undoButtonWidth = 52;
    const pendingTextWidth = Math.max(48, taskTextWidth - undoButtonWidth - 6);
    return { taskTextWidth, undoButtonWidth, pendingTextWidth };
  };

  const getCountLabel = (isCrossListUpNext: boolean) =>
    isCrossListUpNext ? `${props.totalCount}` : `${props.doneCount}/${props.totalCount}`;

  const getWidgetIdentity = () => {
    const widgetName = props?.widgetName || 'CurrentListWidget';
    return {
      pickerDeepLink: `synx://pick-widget-list?widget=${encodeURIComponent(widgetName)}`,
      effectiveMode: props?.selectedMode || 'auto',
      pickerOpen: Boolean(props?.pickerOpen),
    };
  };

  const getLayoutMetrics = () => {
    const isDark = environment?.colorScheme !== 'light';
    const widgetWidth = environment?.widgetSize?.width ?? environment?.width ?? 300;
    const isCrossListUpNext = props?.selectedMode === 'up-next' && !props?.listId;
    const countLabel = getCountLabel(isCrossListUpNext);
    return {
      isDark,
      widgetWidth,
      isCrossListUpNext,
      countLabel,
      ...getHeaderWidths({ widgetWidth, countLabel }),
      ...getTaskWidths(widgetWidth),
      ...getWidgetIdentity(),
      colors: getColors(isDark),
    };
  };

  const layout = getLayoutMetrics();
  const { colors, isCrossListUpNext, pickerOpen, pickerDeepLink, effectiveMode } = layout;

  const priorityColors: Record<WidgetTaskItem['priority'], string> = {
    high: '#EF4444',
    medium: '#F59E0B',
    low: '#3B82F6',
    none: 'transparent',
  };

  const isRecurringTask = (task: WidgetTaskItem) => {
    const recurrence: string | null | undefined = task.recurrence;
    return Boolean(recurrence && recurrence !== 'none');
  };

  const isTaskDone = (task: WidgetTaskItem) => task.pendingCompletedAt != null || task.completed;

  const restoreTask = (task: WidgetTaskItem): WidgetTaskItem => {
    const restored: WidgetTaskItem = { ...task, completed: false };
    delete restored.pendingCompletedAt;
    return restored;
  };

  const nextEntryDoneCount = (entry: WidgetBundledListEntry, completed: boolean) => {
    const baseDone = entry.doneCount || 0;
    if (!completed) return Math.max(0, baseDone - 1);
    return entry.totalCount > 0 ? Math.min(baseDone + 1, entry.totalCount) : baseDone + 1;
  };

  const patchBundledEntry = (
    entry: WidgetBundledListEntry,
    patch: {
      taskId: string;
      targetListId: string;
      completed: boolean;
      at: number;
      isRecurring: boolean;
    },
  ): WidgetBundledListEntry => {
    const matchesList = Boolean(entry.listId && entry.listId === patch.targetListId);
    const entryTasks = Array.isArray(entry.tasks) ? entry.tasks : [];
    const hasTask = entryTasks.some((t) => t.id === patch.taskId);
    if (!matchesList && !hasTask) return entry;
    const nextTasks = entryTasks.map((t) => {
      if (t.id !== patch.taskId) return t;
      return patch.completed
        ? { ...t, completed: true, pendingCompletedAt: patch.at }
        : restoreTask(t);
    });
    if (!matchesList || patch.isRecurring) {
      return { ...entry, tasks: nextTasks };
    }
    return {
      ...entry,
      tasks: nextTasks,
      doneCount: nextEntryDoneCount(entry, patch.completed),
    };
  };

  const applySelectionToProps = (selection: {
    mode: WidgetSelectionMode;
    listId: string;
    entry: WidgetBundledListEntry | undefined;
  }) => {
    const { mode, listId, entry } = selection;
    const fallbackTitle = mode === 'up-next' ? 'Up Next' : 'sYnX';
    const fallbackEmoji = mode === 'up-next' ? '⏰' : '📋';
    const base = {
      selectedMode: mode,
      selectedListId: listId,
      selectedChangedAt: Date.now(),
      pickerOpen: false,
    };
    if (!entry) {
      return {
        ...props,
        ...base,
        listId,
        listTitle: fallbackTitle,
        categoryEmoji: fallbackEmoji,
        canEdit: mode === 'up-next',
        isOwner: true,
        ownershipLabel: '',
        tasks: [],
        doneCount: 0,
        totalCount: 0,
      };
    }
    return {
      ...props,
      ...base,
      listId: entry.listId,
      listTitle: entry.listTitle,
      categoryEmoji: entry.categoryEmoji,
      canEdit: entry.canEdit,
      isOwner: entry.isOwner,
      ownershipLabel: entry.ownershipLabel,
      tasks: entry.tasks || [],
      doneCount: entry.doneCount || 0,
      totalCount: entry.totalCount || 0,
    };
  };

  const patchRelatedBundles = (patch: {
    taskId: string;
    targetListId: string;
    completed: boolean;
    at: number;
    isRecurring: boolean;
  }) => {
    const nextAvailableLists = Array.isArray(props.availableLists)
      ? props.availableLists.map((entry) => patchBundledEntry(entry, patch))
      : undefined;
    const nextUpNextEntry = props.upNextEntry
      ? patchBundledEntry(props.upNextEntry, patch)
      : undefined;
    return {
      ...(nextAvailableLists ? { availableLists: nextAvailableLists } : {}),
      ...(nextUpNextEntry ? { upNextEntry: nextUpNextEntry } : {}),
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
    return applySelectionToProps({ mode: 'auto', listId: '', entry: match });
  };

  const makeSelectUpNextHandler = () => () => {
    'worklet';
    return applySelectionToProps({ mode: 'up-next', listId: '', entry: props.upNextEntry });
  };

  const makeSelectListHandler = (targetListId: string) => () => {
    'worklet';
    const match = (props.availableLists || []).find((e) => e.listId === targetListId);
    if (!match) return undefined;
    return applySelectionToProps({ mode: 'list', listId: targetListId, entry: match });
  };

  const makeUndoHandler = (taskId: string) => () => {
    'worklet';
    const now = Date.now();
    const existingTasks = props.tasks || [];
    const currentTask = existingTasks.find((t) => t.id === taskId);
    if (!currentTask || !isTaskDone(currentTask)) {
      return undefined;
    }
    const targetListId = currentTask.listId || props.listId;
    const opId = `w_${taskId}_${now}_${Math.floor(Math.random() * 1e9).toString(36)}`;
    const isRecurring = isRecurringTask(currentTask);
    const nextTasks = existingTasks.map((t) => (t.id === taskId ? restoreTask(t) : t));
    const baseDone = props.doneCount || 0;
    const nextDone = isRecurring || isCrossListUpNext ? baseDone : Math.max(0, baseDone - 1);
    const nextOp = { todoId: taskId, listId: targetListId, completed: false, at: now, opId };
    return {
      ...props,
      tasks: nextTasks,
      doneCount: nextDone,
      pendingOps: [...(props.pendingOps || []), nextOp],
      lastTapAt: 0,
      ...patchRelatedBundles({ taskId, targetListId, completed: false, at: now, isRecurring }),
    };
  };

  const makeCompleteHandler = (taskId: string) => () => {
    'worklet';
    const now = Date.now();
    const existingTasks = props.tasks || [];
    const currentTask = existingTasks.find((t) => t.id === taskId);
    if (!currentTask || isTaskDone(currentTask)) {
      return undefined;
    }
    const lastTap = props.lastTapAt;
    if (typeof lastTap === 'number' && now >= lastTap && now - lastTap < 800) {
      return undefined;
    }
    const targetListId = currentTask.listId || props.listId;
    const opId = `w_${taskId}_${now}_${Math.floor(Math.random() * 1e9).toString(36)}`;
    const isRecurring = isRecurringTask(currentTask);
    const nextTasks = existingTasks.map((t) =>
      t.id === taskId ? { ...t, completed: true, pendingCompletedAt: now } : t,
    );
    const incremented = (props.doneCount || 0) + 1;
    const capped = props.totalCount > 0 ? Math.min(incremented, props.totalCount) : incremented;
    const nextDone = isRecurring || isCrossListUpNext ? props.doneCount || 0 : capped;
    const nextOp = {
      todoId: taskId,
      listId: targetListId,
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
      ...patchRelatedBundles({ taskId, targetListId, completed: true, at: now, isRecurring }),
    };
  };

  const buildMetaSegments = (task: WidgetTaskItem) => {
    const showListName = Boolean(isCrossListUpNext && task.listTitle);
    const emojiPrefix = task.listEmoji ? `${task.listEmoji} ` : '';
    const listLabel = showListName ? `${emojiPrefix}${task.listTitle}` : '';
    const segments: Array<{ kind: string; text: string; color: string; bold: boolean }> = [];
    if (task.isRunning) {
      segments.push({ kind: 'timer', text: '⏱', color: colors.accent, bold: true });
    }
    if (task.subtaskProgress) {
      segments.push({
        kind: 'subtask',
        text: task.subtaskProgress,
        color: colors.textMuted,
        bold: false,
      });
    }
    if (task.reminderLabel) {
      segments.push({
        kind: 'reminder',
        text: task.reminderLabel,
        color: task.isOverdue ? '#EF4444' : colors.textMuted,
        bold: Boolean(task.isOverdue),
      });
    }
    if (listLabel) {
      segments.push({ kind: 'list', text: listLabel, color: colors.textMuted, bold: false });
    }
    return segments;
  };

  const renderTaskMeta = (task: WidgetTaskItem) => {
    const segments = buildMetaSegments(task);
    if (segments.length === 0) return null;
    const lastIndex = segments.length - 1;
    return (
      <Row verticalAlignment="center">
        {segments.map((segment, index) => (
          <Text
            key={index}
            style={{ fontSize: 10, fontWeight: segment.bold ? 'bold' : 'normal' }}
            color={segment.color}
            maxLines={1}
          >
            {index < lastIndex ? `${segment.text} · ` : segment.text}
          </Text>
        ))}
      </Row>
    );
  };

  const renderTaskContent = (row: { task: WidgetTaskItem; priorityDotColor: string }) => (
    <Row modifiers={[fillMaxWidth()]} verticalAlignment="center">
      {row.priorityDotColor !== 'transparent' ? (
        <Box modifiers={[size(6, 6), background(row.priorityDotColor), cornerRadius(3)]} />
      ) : null}
      <Column modifiers={[width(layout.taskTextWidth), padding(6, 0, 6, 0)]}>
        <Text style={{ fontSize: 13, fontWeight: '500' }} color={colors.textPrimary} maxLines={1}>
          {row.task.text}
        </Text>
        {renderTaskMeta(row.task)}
      </Column>
    </Row>
  );

  const renderPendingRow = (row: { task: WidgetTaskItem; priorityDotColor: string }) => {
    const { task, priorityDotColor } = row;
    const handleUndo = makeUndoHandler(task.id);
    const hasMeta = buildMetaSegments(task).some((seg) => seg.kind !== 'list');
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
        <Column modifiers={[width(layout.pendingTextWidth), padding(6, 0, 4, 0)]}>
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
            modifiers={[width(layout.undoButtonWidth), padding(4, 5, 4, 5), cornerRadius(6)]}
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

  const renderEditableRow = (row: { task: WidgetTaskItem; priorityDotColor: string }) => {
    const { task } = row;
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
          {renderTaskContent(row)}
        </Button>
      </Row>
    );
  };

  const renderReadOnlyRow = (row: { task: WidgetTaskItem; priorityDotColor: string }) => {
    const taskListId = row.task.listId || props.listId;
    return (
      <Button
        key={row.task.id}
        colors={{ containerColor: 'transparent', contentColor: colors.textPrimary }}
        modifiers={[openURL(`synx://list/${taskListId}?task=${row.task.id}`)]}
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
          {renderTaskContent(row)}
        </Row>
      </Button>
    );
  };

  const renderTaskRow = (task: WidgetTaskItem) => {
    const row = { task, priorityDotColor: priorityColors[task.priority] ?? 'transparent' };
    const taskEditable = props.canEdit && task.canEdit !== false;
    if (taskEditable && isTaskDone(task)) return renderPendingRow(row);
    if (taskEditable) return renderEditableRow(row);
    return renderReadOnlyRow(row);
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
    const labelWidth = Math.max(
      60,
      layout.widgetWidth - 24 - 16 - 24 - badgeWidth - checkWidth - 8,
    );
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

  const getEmptyCardAction = () => {
    const needsSignIn = !props?.isLoggedIn;
    const hasTarget = Boolean(props?.listId) || isCrossListUpNext;
    if (needsSignIn || hasTarget) {
      return {
        subtitle: 'Sign in to view your tasks',
        ctaLabel: 'Open sYnX',
        ctaUrl: 'synx://',
        opensInlinePicker: false,
      };
    }
    return {
      subtitle: 'Choose a list to view here',
      ctaLabel: 'Choose a list',
      ctaUrl: pickerDeepLink,
      opensInlinePicker: Boolean(props?.availableLists?.length),
    };
  };

  const renderLoggedOut = () => {
    const card = getEmptyCardAction();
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
          {card.subtitle}
        </Text>
        {card.opensInlinePicker ? (
          <Button
            target="toggle-picker"
            colors={{ containerColor: colors.accent, contentColor: '#FFFFFF' }}
            modifiers={[padding(16, 8, 16, 8), cornerRadius(12)]}
            onClick={togglePicker}
          >
            <Text style={{ fontSize: 13, fontWeight: 'bold' }} color="#FFFFFF">
              {card.ctaLabel}
            </Text>
          </Button>
        ) : (
          <Button
            colors={{ containerColor: colors.accent, contentColor: '#FFFFFF' }}
            modifiers={[padding(16, 8, 16, 8), cornerRadius(12), openURL(card.ctaUrl)]}
          >
            <Text style={{ fontSize: 13, fontWeight: 'bold' }} color="#FFFFFF">
              {card.ctaLabel}
            </Text>
          </Button>
        )}
      </Column>
    );
  };

  const getHeaderData = () => {
    const fallbackTitle = isCrossListUpNext ? 'Up Next' : 'My Tasks';
    const titleEmoji = props.categoryEmoji || (isCrossListUpNext ? '⏰' : '📋');
    const indicator = pickerOpen ? ' ▴' : ' ▾';
    return {
      showOwnershipBadge: Boolean(
        !isCrossListUpNext && props.ownershipLabel && props.ownershipLabel !== 'Yours',
      ),
      titleText: `${titleEmoji} ${props.listTitle || fallbackTitle}${indicator}`,
      addUrl: props.listId ? `synx://list/${props.listId}?action=newTask` : 'synx://quick-add',
    };
  };

  const renderHeaderControls = (addUrl: string) => {
    const switchBg = pickerOpen ? colors.accentLight : colors.cardBg;
    const switchFg = pickerOpen ? colors.accent : colors.textPrimary;
    const addPadX = layout.isNarrowHeader ? 0 : 8;
    return (
      <Row modifiers={[fillMaxWidth()]} verticalAlignment="center" horizontalArrangement="end">
        <Box modifiers={[padding(6, 2, 6, 2), background(colors.cardBg), cornerRadius(6)]}>
          <Text style={{ fontSize: 11, fontWeight: '600' }} color={colors.textMuted}>
            {layout.countLabel}
          </Text>
        </Box>
        <Box modifiers={[width(6)]} />
        <Button
          target="toggle-picker"
          colors={{ containerColor: switchBg, contentColor: switchFg }}
          modifiers={[padding(0, 4, 0, 4), width(layout.switchButtonWidth), cornerRadius(8)]}
          onClick={togglePicker}
        >
          <Text style={{ fontSize: 13, fontWeight: 'bold' }} color={switchFg} maxLines={1}>
            ⇄
          </Text>
        </Button>
        {props.canEdit ? (
          <Row verticalAlignment="center">
            <Box modifiers={[width(6)]} />
            <Button
              colors={{ containerColor: colors.accent, contentColor: '#FFFFFF' }}
              modifiers={[
                padding(addPadX, 4, addPadX, 4),
                width(layout.addButtonWidth),
                cornerRadius(8),
                openURL(addUrl),
              ]}
            >
              <Text style={{ fontSize: 12, fontWeight: 'bold' }} color="#FFFFFF" maxLines={1}>
                {layout.isNarrowHeader ? '+' : '+ Add'}
              </Text>
            </Button>
          </Row>
        ) : null}
      </Row>
    );
  };

  const renderHeader = () => {
    const header = getHeaderData();
    return (
      <Row modifiers={[fillMaxWidth(), padding(0, 0, 0, 8)]} verticalAlignment="center">
        <Button
          target="toggle-picker"
          colors={{ containerColor: 'transparent', contentColor: colors.textPrimary }}
          modifiers={[width(layout.titleWidth)]}
          onClick={togglePicker}
        >
          <Row verticalAlignment="center">
            <Text
              style={{ fontSize: 15, fontWeight: 'bold' }}
              color={colors.textPrimary}
              maxLines={1}
            >
              {header.titleText}
            </Text>
            {header.showOwnershipBadge ? (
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
        {renderHeaderControls(header.addUrl)}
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

export const CurrentListWidget = listWidgetLayout;

export const initialSnapshot: ListWidgetSnapshot = {
  widgetName: 'CurrentListWidget',
  selectedMode: 'auto',
  listId: '',
  listTitle: 'sYnX',
  categoryEmoji: '📋',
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

export default createWidget('CurrentListWidget', listWidgetLayout, initialSnapshot);
