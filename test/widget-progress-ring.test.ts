import { describe, it, expect, vi } from 'vitest';
import type { ReactNode } from 'react';
// Plain CommonJS so the Expo config plugin can load it at prebuild.
import ring from '../mobile/plugins/widget-progress-ring.js';
import appJson from '../mobile/app.json';
import type { ProgressWidgetSnapshot } from '../shared/widget-snapshot';
import { findAll, collectText } from './helpers/jsxTree';

const uiMocks = vi.hoisted(() => {
  const jsx = (type: unknown, props: Record<string, unknown> | null, key?: unknown) => {
    if (typeof type === 'function') {
      return Reflect.apply(type, undefined, [props ?? {}]);
    }
    return { type, props: props ?? {}, key: key ?? null };
  };
  const jsxRuntime = { jsx, jsxs: jsx, jsxDEV: jsx, Fragment: Symbol.for('react.fragment') };

  const makePrimitive =
    (type: string) => (props: Record<string, unknown> & { children?: ReactNode }) => ({
      type,
      props,
    });

  const jetpackCompose = {
    Box: makePrimitive('Box'),
    Row: makePrimitive('Row'),
    Column: makePrimitive('Column'),
    Text: makePrimitive('Text'),
    Button: makePrimitive('Button'),
    LazyColumn: makePrimitive('LazyColumn'),
    Image: makePrimitive('Image'),
    LinearProgressIndicator: makePrimitive('LinearProgressIndicator'),
  };

  const modifiers = {
    padding: (start: number, top: number, end: number, bottom: number) => ({
      $type: 'padding',
      start,
      top,
      end,
      bottom,
    }),
    paddingAll: (all: number) => ({ $type: 'paddingAll', all }),
    fillMaxSize: () => ({ $type: 'fillMaxSize' }),
    fillMaxWidth: () => ({ $type: 'fillMaxWidth' }),
    size: (width: number, height: number) => ({ $type: 'size', width, height }),
    width: (width: number) => ({ $type: 'width', width }),
    background: (color: string) => ({ $type: 'background', color }),
    cornerRadius: (radius: number) => ({ $type: 'cornerRadius', radius }),
    openURL: (url: string) => ({ $type: 'openURL', url }),
  };

  const expoWidgets = {
    createWidget: vi.fn((_name: string, _layout: unknown, initialProps?: unknown) => ({
      reload: vi.fn(),
      updateTimeline: vi.fn(),
      updateSnapshot: vi.fn(),
      getSnapshot: vi.fn(() => initialProps ?? null),
    })),
  };

  return { jsxRuntime, jetpackCompose, modifiers, expoWidgets };
});

vi.mock('react/jsx-runtime', () => uiMocks.jsxRuntime);
vi.mock('../node_modules/react/jsx-runtime', () => uiMocks.jsxRuntime);
vi.mock('../node_modules/react/jsx-runtime.js', () => uiMocks.jsxRuntime);
vi.mock('react/jsx-dev-runtime', () => uiMocks.jsxRuntime);
vi.mock('../node_modules/react/jsx-dev-runtime', () => uiMocks.jsxRuntime);
vi.mock('../node_modules/react/jsx-dev-runtime.js', () => uiMocks.jsxRuntime);
vi.mock('expo-widgets', () => uiMocks.expoWidgets);
vi.mock('../node_modules/expo-widgets', () => uiMocks.expoWidgets);
vi.mock('@expo/ui/jetpack-compose', () => uiMocks.jetpackCompose);
vi.mock('@expo/ui/jetpack-compose/modifiers', () => uiMocks.modifiers);

import { ListProgressWidget } from '../mobile/src/widgets/ListProgressWidget';

const {
  ringArcPath,
  ringTrackPath,
  ringVectorXml,
  ringDrawableName,
  allRingDrawables,
  RING_RADIUS,
  RING_STROKE_WIDTH,
  RING_VIEWBOX,
  RING_THEMES,
} = ring;

function applyClick(
  snapshot: ProgressWidgetSnapshot,
  button: { props: Record<string, unknown> },
): ProgressWidgetSnapshot {
  const onClick = button.props.onClick;
  expect(typeof onClick).toBe('function');
  const result: unknown =
    typeof onClick === 'function' ? Reflect.apply(onClick, undefined, []) : undefined;
  return typeof result === 'object' && result !== null ? { ...snapshot, ...result } : snapshot;
}

const baseSnapshot: ProgressWidgetSnapshot = {
  listId: 'list-1',
  listTitle: 'Work',
  canEdit: true,
  doneCount: 13,
  totalCount: 20,
  progressPercent: 65,
  nextTaskText: 'Ship release',
  isLoggedIn: true,
  lastUpdated: 1_700_000_000_000,
};

describe('widget progress ring drawables', () => {
  it("uses the web ring's geometry and colors", () => {
    // Web ProgressRing: viewBox 44, r=18, strokeWidth 3, slate-800/80 track, indigo-500 arc.
    expect(RING_VIEWBOX).toBe(44);
    expect(RING_RADIUS).toBe(18);
    expect(RING_STROKE_WIDTH).toBe(3);
    expect(RING_THEMES.dark).toEqual({ track: '#CC1E293B', progress: '#FF6366F1' });
  });

  it('always draws the background track, even at 0%', () => {
    expect(ringArcPath(0)).toBe('');
    const xml = ringVectorXml('dark', 0);
    expect(xml).toContain(`android:pathData="${ringTrackPath()}"`);
    expect(xml).toContain('android:strokeColor="#CC1E293B"');
    expect(xml).not.toContain('#FF6366F1');
  });

  it("starts the arc at 12 o'clock and runs clockwise", () => {
    expect(ringArcPath(25)).toBe('M22,4 A18,18 0 0,1 40,22');
    expect(ringArcPath(50)).toBe('M22,4 A18,18 0 0,1 22,40');
    expect(ringArcPath(75)).toBe('M22,4 A18,18 0 1,1 4,22');
    expect(ringArcPath(100)).toBe('M22,4 A18,18 0 1,1 22,40 A18,18 0 1,1 22,4');
    expect(ringVectorXml('dark', 50)).toContain('android:strokeLineCap="round"');
  });

  it('names one drawable per theme and whole percent', () => {
    expect(ringDrawableName('dark', 49.6)).toBe('synx_widget_ring_dark_50');
    expect(ringDrawableName('light', -5)).toBe('synx_widget_ring_light_0');
    expect(ringDrawableName(undefined, 140)).toBe('synx_widget_ring_dark_100');
    const all = allRingDrawables();
    expect(all).toHaveLength(202);
    for (const { name } of all) expect(name).toMatch(/^[a-z0-9_]+$/);
  });

  it('registers the prebuild config plugin in app.json', () => {
    expect(appJson.expo.plugins).toContain('./plugins/withWidgetProgressRing');
  });
});

describe('ListProgressWidget rendered tree', () => {
  it('renders themed ring drawable Image and completion details in 2x2 layout', () => {
    const darkTree = ListProgressWidget(baseSnapshot, { colorScheme: 'dark', height: 180 });
    const darkImages = findAll(darkTree, (el) => el.type === 'Image');
    expect(darkImages).toHaveLength(1);
    expect(darkImages[0].props.source).toEqual({ uri: 'synx_widget_ring_dark_65' });
    expect(darkImages[0].props.contentDescription).toBe('65% complete');
    expect(findAll(darkTree, (el) => el.type === 'CircularProgressIndicator')).toHaveLength(0);

    const darkText = collectText(darkTree);
    expect(darkText).toContain('Work');
    expect(darkText).toContain('65%');
    expect(darkText).toContain('13 of 20 completed');
    expect(darkText).toContain('Next: Ship release');
    expect(darkText).toContain('+ New Task');

    const lightTree = ListProgressWidget(baseSnapshot, { colorScheme: 'light', height: 180 });
    const lightImages = findAll(lightTree, (el) => el.type === 'Image');
    expect(lightImages).toHaveLength(1);
    expect(lightImages[0].props.source).toEqual({ uri: 'synx_widget_ring_light_65' });
  });

  it('clamps out-of-range progress percentages and hides edit button when read-only', () => {
    const clampedTree = ListProgressWidget(
      { ...baseSnapshot, progressPercent: 140, canEdit: false, nextTaskText: undefined },
      { colorScheme: 'dark', height: 180 },
    );
    const images = findAll(clampedTree, (el) => el.type === 'Image');
    expect(images[0].props.source).toEqual({ uri: 'synx_widget_ring_dark_100' });
    const text = collectText(clampedTree);
    expect(text).toContain('100%');
    expect(text).not.toContain('+ New Task');
    expect(text).not.toContain('Next:');
  });

  it('renders LinearProgressIndicator in 2x1 compact strip layout', () => {
    const compactTree = ListProgressWidget(
      { ...baseSnapshot, progressPercent: 50, doneCount: 1, totalCount: 2 },
      { colorScheme: 'dark', height: 90 },
    );
    const indicators = findAll(compactTree, (el) => el.type === 'LinearProgressIndicator');
    expect(indicators).toHaveLength(1);
    expect(indicators[0].props.progress).toBe(0.5);
    expect(collectText(compactTree)).toContain('1/2');
    expect(collectText(compactTree)).toContain('+ Add');
  });

  it('renders Open sYnX prompt when logged out', () => {
    const loggedOutTree = ListProgressWidget(
      { ...baseSnapshot, isLoggedIn: false },
      { colorScheme: 'dark', height: 180 },
    );
    const buttons = findAll(loggedOutTree, (el) => el.type === 'Button');
    expect(buttons).toHaveLength(1);
    expect(buttons[0].props.target).toBeUndefined();
    expect(buttons[0].props.modifiers).toEqual(
      expect.arrayContaining([{ $type: 'openURL', url: 'synx://' }]),
    );
    expect(collectText(loggedOutTree)).toContain('Open sYnX');
  });

  it('wires inline picker toggle in 2x2 and cycle handler in 2x1 alongside native openURL modifiers', () => {
    const fullTree = ListProgressWidget(baseSnapshot, { colorScheme: 'dark', height: 180 });
    const fullButtons = findAll(fullTree, (el) => el.type === 'Button');
    expect(fullButtons[0].props.target).toBe('toggle-picker');
    const fullUrls = fullButtons.flatMap((b) =>
      Array.isArray(b.props.modifiers)
        ? b.props.modifiers
            .filter(
              (m): m is { $type: 'openURL'; url: string } =>
                typeof m === 'object' &&
                m !== null &&
                '$type' in m &&
                m.$type === 'openURL' &&
                'url' in m &&
                typeof m.url === 'string',
            )
            .map((m) => m.url)
        : [],
    );
    expect(fullUrls).toEqual(['synx://list/list-1', 'synx://list/list-1?action=newTask']);

    const compactTree = ListProgressWidget(baseSnapshot, { colorScheme: 'dark', height: 90 });
    const compactButtons = findAll(compactTree, (el) => el.type === 'Button');
    expect(compactButtons).toHaveLength(2);
    expect(compactButtons[0].props.target).toBe('cycle-list:auto');
    expect(compactButtons[1].props.target).toBeUndefined();
    expect(compactButtons[1].props.modifiers).toEqual(
      expect.arrayContaining([{ $type: 'openURL', url: 'synx://list/list-1?action=newTask' }]),
    );
  });

  it('toggles inline picker in 2x2 and cycles lists inline in 2x1', () => {
    const withLists: ProgressWidgetSnapshot = {
      ...baseSnapshot,
      selectedMode: 'auto',
      autoListId: 'list-1',
      availableLists: [
        {
          listId: 'list-1',
          listTitle: 'Work',
          categoryEmoji: '💼',
          canEdit: true,
          doneCount: 13,
          totalCount: 20,
          progressPercent: 65,
          nextTaskText: 'Ship release',
        },
        {
          listId: 'list-2',
          listTitle: 'Home',
          categoryEmoji: '🏠',
          canEdit: false,
          doneCount: 1,
          totalCount: 4,
          progressPercent: 25,
        },
      ],
    };

    const fullTree = ListProgressWidget(withLists, { colorScheme: 'dark', height: 180 });
    const toggleBtn = findAll(
      fullTree,
      (el) => el.type === 'Button' && el.props.target === 'toggle-picker',
    )[0];
    const opened = applyClick(withLists, toggleBtn);
    expect(opened.pickerOpen).toBe(true);

    const pickerTree = ListProgressWidget(opened, { colorScheme: 'dark', height: 180 });
    expect(collectText(pickerTree)).toContain('Auto');
    expect(collectText(pickerTree)).toContain('Home');
    expect(collectText(pickerTree)).toContain('More lists in sYnX...');

    const selectHomeBtn = findAll(
      pickerTree,
      (el) => el.type === 'Button' && el.props.target === 'select-list:list-2',
    )[0];
    const onHome = applyClick(opened, selectHomeBtn);
    expect(onHome.pickerOpen).toBe(false);
    expect(onHome.selectedMode).toBe('list');
    expect(onHome.selectedListId).toBe('list-2');
    expect(onHome.progressPercent).toBe(25);

    // 2x1 compact strip cycles Auto -> list-1 -> list-2 -> Auto
    const strip1 = ListProgressWidget(withLists, { colorScheme: 'dark', height: 90 });
    const cycle1 = findAll(
      strip1,
      (el) => el.type === 'Button' && el.props.target === 'cycle-list:list-1',
    )[0];
    const after1 = applyClick(withLists, cycle1);
    expect(after1.selectedMode).toBe('list');
    expect(after1.selectedListId).toBe('list-1');

    const strip2 = ListProgressWidget(after1, { colorScheme: 'dark', height: 90 });
    const cycle2 = findAll(
      strip2,
      (el) => el.type === 'Button' && el.props.target === 'cycle-list:list-2',
    )[0];
    const after2 = applyClick(after1, cycle2);
    expect(after2.selectedMode).toBe('list');
    expect(after2.selectedListId).toBe('list-2');

    const strip3 = ListProgressWidget(after2, { colorScheme: 'dark', height: 90 });
    const cycle3 = findAll(
      strip3,
      (el) => el.type === 'Button' && el.props.target === 'cycle-list:auto',
    )[0];
    const after3 = applyClick(after2, cycle3);
    expect(after3.selectedMode).toBe('auto');
    expect(after3.selectedListId).toBe('');
  });
});
