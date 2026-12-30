import { describe, it, expect, vi } from 'vitest';
import { findAll, collectText } from './helpers/jsxTree';

const mocks = vi.hoisted(() => {
  const jsx = (type: unknown, props: Record<string, unknown> | null, key?: unknown) => ({
    type,
    props: props ?? {},
    key: key ?? null,
  });
  const jsxRuntime = { jsx, jsxs: jsx, jsxDEV: jsx, Fragment: Symbol.for('react.fragment') };
  const isInitializer = <T>(value: T | (() => T)): value is () => T => typeof value === 'function';
  const react: Record<string, unknown> = {
    ...jsxRuntime,
    useState: <T>(initial: T | (() => T)) => [
      isInitializer(initial) ? initial() : initial,
      () => {},
    ],
    useMemo: <T>(factory: () => T) => factory(),
    useCallback: <T extends (...args: never[]) => unknown>(fn: T) => fn,
  };
  react.default = react;
  return { react, jsxRuntime };
});

vi.mock('react', () => mocks.react);
vi.mock('../node_modules/react', () => mocks.react);
vi.mock('../node_modules/react/index.js', () => mocks.react);
vi.mock('react/jsx-runtime', () => mocks.jsxRuntime);
vi.mock('../node_modules/react/jsx-runtime', () => mocks.jsxRuntime);
vi.mock('../node_modules/react/jsx-runtime.js', () => mocks.jsxRuntime);
vi.mock('react/jsx-dev-runtime', () => mocks.jsxRuntime);
vi.mock('../node_modules/react/jsx-dev-runtime', () => mocks.jsxRuntime);
vi.mock('../node_modules/react/jsx-dev-runtime.js', () => mocks.jsxRuntime);

// useVisibleTodos has no React state or effects, so it runs as a plain
// function here; the alias keeps the hooks lint rule from treating it as one.
import { useVisibleTodos as computeVisibleTodos } from '~/features/list/hooks/useVisibleTodos';
import { ProgressRing } from '~/features/list/components/ui-bits';
import type { Todo } from '../backend/services/to-do-manager';

function todo(id: string, completed: boolean, parentId?: string): Todo {
  return { id, listId: 'list-1', text: id, completed, createdAt: 1000, priority: 'none', parentId };
}

const visible = (todos: Todo[]) =>
  computeVisibleTodos({ todos, filter: 'all', searchQuery: '', sortBy: 'created' });

describe('web header progress ring', () => {
  it("counts subtasks in the ring but keeps the header's task counts top-level", () => {
    const result = visible([
      todo('a', false),
      todo('b', true),
      todo('b1', true, 'b'),
      todo('b2', true, 'b'),
    ]);
    expect(result.progress).toEqual({ done: 3, total: 4, percent: 75 });
    expect(result.totalCount).toBe(2);
    expect(result.completedCount).toBe(1);
    expect(result.activeCount).toBe(1);
  });

  it('moves the ring when only a subtask is checked off', () => {
    expect(visible([todo('a', false), todo('a1', false, 'a')]).progress.percent).toBe(0);
    expect(visible([todo('a', false), todo('a1', true, 'a')]).progress.percent).toBe(50);
  });

  it('shows 0% for an empty list', () => {
    expect(visible([]).progress).toEqual({ done: 0, total: 0, percent: 0 });
  });

  it('renders ProgressRing SVG geometry and percentage text across 0%, 50%, and 100%', () => {
    const circumference = 2 * Math.PI * 18;

    for (const [input, expectedPct] of [
      [0, 0],
      [50, 50],
      [100, 100],
      [-10, 0],
      [140, 100],
    ] as const) {
      const tree = ProgressRing({ percent: input });
      const circles = findAll(tree, (el) => el.type === 'circle');
      expect(circles).toHaveLength(2);

      const progressCircle = circles[1];
      expect(progressCircle.props.r).toBe('18');
      expect(progressCircle.props.strokeDasharray).toBeCloseTo(circumference, 6);
      expect(progressCircle.props.strokeDashoffset).toBeCloseTo(
        circumference - (expectedPct / 100) * circumference,
        6,
      );
      expect(collectText(tree).replace(/\s+/g, '')).toBe(`${expectedPct}%`);
    }
  });
});
