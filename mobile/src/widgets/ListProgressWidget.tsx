import { createWidget } from 'expo-widgets';
import {
  Box,
  Row,
  Column,
  Text,
  Button,
  Image,
  LazyColumn,
  LinearProgressIndicator,
} from '@expo/ui/jetpack-compose';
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
  ProgressBundledListSummary,
  ProgressWidgetSnapshot,
  WidgetSelectionMode,
} from '../shared/widget-snapshot';

export function ListProgressWidget(
  props: ProgressWidgetSnapshot,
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
  const widgetWidth = environment?.widgetSize?.width ?? environment?.width ?? 180;
  const bg = isDark ? '#18181B' : '#FFFFFF';
  const cardBg = isDark ? '#27272A' : '#F4F4F5';
  const textPrimary = isDark ? '#F4F4F5' : '#18181B';
  const textMuted = isDark ? '#A1A1AA' : '#71717A';
  const accent = '#6366F1';
  const accentLight = isDark ? '#312E81' : '#EEF2FF';
  // Ring colors match the web app's ProgressRing: slate-800/80 track, indigo-500 arc
  // and indigo-300 label (the web app is dark only; light mode uses slate-200 / indigo-600).
  const ringTrack = isDark ? '#CC1E293B' : '#E2E8F0';
  const ringLabel = isDark ? '#A5B4FC' : '#4F46E5';
  const pickerDeepLink = 'synx://pick-widget-list?widget=ListProgressWidget';
  const effectiveMode: WidgetSelectionMode = props?.selectedMode || 'auto';
  const pickerOpen = Boolean(props?.pickerOpen);

  const applySelection = (
    mode: WidgetSelectionMode,
    listId: string,
    summary: ProgressBundledListSummary | undefined,
  ) => ({
    ...props,
    selectedMode: mode,
    selectedListId: listId,
    selectedChangedAt: Date.now(),
    pickerOpen: false,
    listId: summary ? summary.listId : listId,
    listTitle: summary ? summary.listTitle : 'sYnX',
    categoryEmoji: summary ? summary.categoryEmoji : '📋',
    canEdit: summary ? summary.canEdit : false,
    doneCount: summary ? summary.doneCount : 0,
    totalCount: summary ? summary.totalCount : 0,
    progressPercent: summary ? summary.progressPercent : 0,
    nextTaskText: summary?.nextTaskText ?? null,
  });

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
    return applySelection('auto', '', match);
  };

  const makeSelectListHandler = (targetListId: string) => () => {
    'worklet';
    const match = (props.availableLists || []).find((e) => e.listId === targetListId);
    if (!match) return undefined;
    return applySelection('list', targetListId, match);
  };

  const cycleNextList = () => {
    'worklet';
    const bundled = props.availableLists || [];
    if (bundled.length === 0) return undefined;
    if (effectiveMode !== 'list') {
      return applySelection('list', bundled[0].listId, bundled[0]);
    }
    const idx = bundled.findIndex((e) => e.listId === props.selectedListId);
    const nextIdx = idx + 1;
    if (nextIdx >= bundled.length) {
      const targetId = props.autoListId || '';
      const autoMatch = (targetId && bundled.find((e) => e.listId === targetId)) || bundled[0];
      return applySelection('auto', '', autoMatch);
    }
    return applySelection('list', bundled[nextIdx].listId, bundled[nextIdx]);
  };

  // Logged-out state
  if (!props?.isLoggedIn || (!props?.listId && !pickerOpen)) {
    return (
      <Column
        modifiers={[fillMaxSize(), paddingAll(12), background(bg), cornerRadius(16)]}
        horizontalAlignment="center"
        verticalArrangement="center"
      >
        <Text style={{ fontSize: 16, fontWeight: '800' }} color={textPrimary}>
          sYnX
        </Text>
        <Button
          colors={{ containerColor: accent, contentColor: '#FFFFFF' }}
          modifiers={[padding(12, 6, 12, 6), cornerRadius(8), openURL('synx://')]}
        >
          <Text style={{ fontSize: 12, fontWeight: 'bold' }} color="#FFFFFF">
            Open sYnX
          </Text>
        </Button>
      </Column>
    );
  }

  const height = environment?.widgetSize?.height ?? environment?.height ?? 160;
  const isCompactStrip = height < 120;
  const progressPercent = Math.min(Math.max(Math.round(props.progressPercent || 0), 0), 100);
  const progressRatio = progressPercent / 100;

  // 2x1 Compact Strip Layout
  if (isCompactStrip) {
    const bundled = props.availableLists || [];
    const canCycle = bundled.length > 0;
    const nextCycleTarget = (() => {
      if (!canCycle) return 'cycle-list:auto';
      if (effectiveMode !== 'list') return `cycle-list:${bundled[0].listId}`;
      const idx = bundled.findIndex((e) => e.listId === props.selectedListId);
      const nextIdx = idx + 1;
      return nextIdx >= bundled.length
        ? 'cycle-list:auto'
        : `cycle-list:${bundled[nextIdx].listId}`;
    })();
    return (
      <Row
        modifiers={[fillMaxSize(), paddingAll(10), background(bg), cornerRadius(16)]}
        verticalAlignment="center"
        horizontalArrangement="spaceBetween"
      >
        <Button
          target={nextCycleTarget}
          colors={{ containerColor: 'transparent', contentColor: textPrimary }}
          modifiers={[padding(0, 0, 8, 0)]}
          onClick={canCycle ? cycleNextList : undefined}
        >
          <Column>
            <Text style={{ fontSize: 13, fontWeight: 'bold' }} color={textPrimary} maxLines={1}>
              {canCycle ? `${props.listTitle || 'sYnX'} ⇄` : props.listTitle || 'sYnX'}
            </Text>
            <Text style={{ fontSize: 11, fontWeight: '500' }} color={textMuted}>
              {`${props.doneCount}/${props.totalCount}`}
            </Text>
          </Column>
        </Button>

        <Box modifiers={[padding(4, 0, 8, 0)]}>
          <LinearProgressIndicator
            progress={progressRatio}
            color={accent}
            trackColor={ringTrack}
            modifiers={[size(90, 8), cornerRadius(4)]}
          />
        </Box>

        {props.canEdit ? (
          <Button
            colors={{ containerColor: accent, contentColor: '#FFFFFF' }}
            modifiers={[
              padding(8, 4, 8, 4),
              cornerRadius(8),
              openURL(`synx://list/${props.listId}?action=newTask`),
            ]}
          >
            <Text style={{ fontSize: 11, fontWeight: 'bold' }} color="#FFFFFF">
              + Add
            </Text>
          </Button>
        ) : null}
      </Row>
    );
  }

  // 2x2 Square Progress Ring Layout
  // The web ring is 56px with an 11px label. Use the same size when the widget is
  // tall enough, shrinking (down to 40dp) on short widgets so the button still fits.
  const ringSize = Math.min(56, Math.max(40, Math.floor(height - 124)));
  const ringFontSize = Math.max(10, Math.round((ringSize * 13) / 56));
  const titleIndicator = pickerOpen ? ' ▴' : ' ▾';

  const renderPickerRow = (options: {
    key: string;
    target: string;
    emoji: string;
    title: string;
    badge?: string;
    selected: boolean;
    onClick: () => unknown;
  }) => {
    const labelWidth = Math.max(44, widgetWidth - 24 - 16 - 24 - (options.selected ? 18 : 0) - 8);
    return (
      <Button
        key={options.key}
        target={options.target}
        colors={{
          containerColor: options.selected ? accentLight : cardBg,
          contentColor: options.selected ? accent : textPrimary,
        }}
        modifiers={[fillMaxWidth(), padding(6, 5, 6, 5), cornerRadius(8)]}
        onClick={options.onClick}
      >
        <Row modifiers={[fillMaxWidth()]} verticalAlignment="center">
          <Text style={{ fontSize: 11 }} color={textPrimary}>
            {options.emoji}
          </Text>
          <Box modifiers={[width(4)]} />
          <Text
            style={{ fontSize: 11, fontWeight: options.selected ? 'bold' : '500' }}
            color={options.selected ? accent : textPrimary}
            maxLines={1}
            modifiers={[width(labelWidth)]}
          >
            {options.title}
          </Text>
          {options.selected ? (
            <Text style={{ fontSize: 11, fontWeight: 'bold' }} color={accent}>
              ✓
            </Text>
          ) : options.badge ? (
            <Text style={{ fontSize: 10 }} color={textMuted}>
              {options.badge}
            </Text>
          ) : null}
        </Row>
      </Button>
    );
  };

  return (
    <Column
      modifiers={[fillMaxSize(), paddingAll(12), background(bg), cornerRadius(16)]}
      horizontalAlignment="center"
      verticalArrangement="spaceBetween"
    >
      {/* Title toggles inline list picker */}
      <Button
        target="toggle-picker"
        colors={{ containerColor: 'transparent', contentColor: textPrimary }}
        onClick={togglePicker}
      >
        <Text style={{ fontSize: 14, fontWeight: 'bold' }} color={textPrimary} maxLines={1}>
          {`${props.listTitle || 'sYnX'}${titleIndicator}`}
        </Text>
      </Button>

      {pickerOpen ? (
        <LazyColumn
          modifiers={[fillMaxWidth(), fillMaxSize()]}
          verticalArrangement={{ spacedBy: 4 }}
        >
          {renderPickerRow({
            key: 'progress-picker-auto',
            target: 'select-list:auto',
            emoji: '✨',
            title: 'Auto',
            selected: effectiveMode === 'auto',
            onClick: makeSelectAutoHandler(),
          })}
          {(props.availableLists || []).map((entry) =>
            renderPickerRow({
              key: `progress-picker-${entry.listId}`,
              target: `select-list:${entry.listId}`,
              emoji: entry.categoryEmoji || '📋',
              title: entry.listTitle || 'List',
              badge: `${entry.doneCount}/${entry.totalCount}`,
              selected: effectiveMode === 'list' && props.selectedListId === entry.listId,
              onClick: makeSelectListHandler(entry.listId),
            }),
          )}
          <Button
            key="progress-picker-more"
            colors={{ containerColor: 'transparent', contentColor: accent }}
            modifiers={[
              fillMaxWidth(),
              padding(6, 4, 6, 4),
              cornerRadius(8),
              openURL(pickerDeepLink),
            ]}
          >
            <Text style={{ fontSize: 11, fontWeight: '600' }} color={accent} maxLines={1}>
              More lists in sYnX...
            </Text>
          </Button>
        </LazyColumn>
      ) : null}

      {/* Progress ring opens the list */}
      {!pickerOpen ? (
        <Button
          colors={{ containerColor: 'transparent', contentColor: textPrimary }}
          modifiers={[openURL(`synx://list/${props.listId}`)]}
        >
          <Box modifiers={[size(ringSize, ringSize)]} contentAlignment="center">
            <Image
              source={{ uri: `synx_widget_ring_${isDark ? 'dark' : 'light'}_${progressPercent}` }}
              contentDescription={`${progressPercent}% complete`}
              modifiers={[size(ringSize, ringSize)]}
            />
            <Text
              style={{ fontSize: ringFontSize, fontWeight: 'bold' }}
              color={ringLabel}
              maxLines={1}
            >
              {`${progressPercent}%`}
            </Text>
          </Box>
        </Button>
      ) : null}

      {/* Counts & Preview */}
      {!pickerOpen ? (
        <Column horizontalAlignment="center">
          <Text style={{ fontSize: 11, fontWeight: '600' }} color={textMuted}>
            {`${props.doneCount} of ${props.totalCount} completed`}
          </Text>
          {props.nextTaskText ? (
            <Text
              style={{ fontSize: 10, fontWeight: '500' }}
              color={textMuted}
              maxLines={1}
              modifiers={[padding(0, 2, 0, 0)]}
            >
              {`Next: ${props.nextTaskText}`}
            </Text>
          ) : null}
        </Column>
      ) : null}

      {/* Add Task Button */}
      {!pickerOpen && props.canEdit ? (
        <Button
          colors={{ containerColor: accent, contentColor: '#FFFFFF' }}
          modifiers={[
            fillMaxWidth(),
            padding(6, 6, 6, 6),
            cornerRadius(10),
            openURL(`synx://list/${props.listId}?action=newTask`),
          ]}
        >
          <Text style={{ fontSize: 12, fontWeight: 'bold' }} color="#FFFFFF">
            + New Task
          </Text>
        </Button>
      ) : null}
    </Column>
  );
}

export const initialProgressSnapshot: ProgressWidgetSnapshot = {
  widgetName: 'ListProgressWidget',
  selectedMode: 'auto',
  listId: '',
  listTitle: 'sYnX',
  categoryEmoji: '📋',
  canEdit: false,
  doneCount: 0,
  totalCount: 0,
  progressPercent: 0,
  isLoggedIn: false,
  lastUpdated: 0,
};

export default createWidget('ListProgressWidget', ListProgressWidget, initialProgressSnapshot);
