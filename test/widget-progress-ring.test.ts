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

  it('wires native openURL modifiers for 2x2 and 2x1 deep links without legacy open: targets', () => {
    const fullTree = ListProgressWidget(baseSnapshot, { colorScheme: 'dark', height: 180 });
    const fullButtons = findAll(fullTree, (el) => el.type === 'Button');
    expect(fullButtons.every((b) => b.props.target === undefined)).toBe(true);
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
    expect(compactButtons).toHaveLength(1);
    expect(compactButtons[0].props.target).toBeUndefined();
    expect(compactButtons[0].props.modifiers).toEqual(
      expect.arrayContaining([{ $type: 'openURL', url: 'synx://list/list-1?action=newTask' }]),
    );
  });
});
