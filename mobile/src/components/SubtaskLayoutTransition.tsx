import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as ReactNative from 'react-native';
import { Animated } from 'react-native';
import {
  SUBTASK_TRANSITION_DURATION_MS,
  resolveSubtaskAnimationConfig,
  type SubtaskAnimationConfig,
} from '../utils/androidVisualPolish';

export interface UseSubtaskLayoutTransitionOptions {
  /** Whether this row is an indented subtask mounting beneath an expanded parent. */
  isSubtask: boolean;
  /** Whether the parent row's subtasks section is currently expanded. */
  subtasksExpanded: boolean;
  /** Whether the parent row has at least one subtask. */
  hasSubtasks: boolean;
  /** System / user reduced-motion preference from `ThemeContext`. */
  reduceMotionEnabled: boolean;
  /**
   * Whether a mounting subtask should play its entry transition. Set `false` for
   * virtualized `FlatList` remounts during scrolling so already-expanded subtasks
   * do not repeatedly fade/slide in.
   * @default true
   */
  animateEntry?: boolean;
  /** Optional platform override for unit tests. */
  platformOS?: string;
}

export interface SubtaskLayoutTransitionStyle {
  opacity?: Animated.AnimatedInterpolation<number>;
  marginTop?: Animated.AnimatedInterpolation<number>;
  paddingTop?: Animated.AnimatedInterpolation<number> | number;
  paddingBottom?: Animated.AnimatedInterpolation<number> | number;
}

interface AnimatedStyleBuildInput {
  progress: Animated.Value;
  isSubtask: boolean;
  animateLayoutProps: boolean;
}

interface RestingStyleInput {
  isSubtask: boolean;
  subtasksExpanded: boolean;
  platformOS: string;
}

interface InitialProgressInput {
  isSubtask: boolean;
  targetExpanded: boolean;
  reduceMotionEnabled: boolean;
  animateEntry: boolean;
}

interface AnimationEligibilityInput {
  shouldTrack: boolean;
  isSubtask: boolean;
  config: SubtaskAnimationConfig;
}

interface SetMutationInput {
  prev: ReadonlySet<string>;
  id: string;
}

const cubicOut = (t: number): number => 1 - (1 - t) ** 3;
const DEFAULT_ENTRY_WINDOW_MS = SUBTASK_TRANSITION_DURATION_MS + 150;

function readRuntimePlatformOS(): string {
  if (!('Platform' in ReactNative)) return 'unknown';
  const maybePlatform: unknown = Reflect.get(ReactNative, 'Platform');
  if (!maybePlatform || typeof maybePlatform !== 'object') return 'unknown';
  if (!('OS' in maybePlatform)) return 'unknown';
  const os: unknown = Reflect.get(maybePlatform, 'OS');
  return typeof os === 'string' ? os : 'unknown';
}

function buildSubtaskAnimatedStyle(input: AnimatedStyleBuildInput): SubtaskLayoutTransitionStyle {
  const { progress, animateLayoutProps } = input;
  const opacity = progress.interpolate({ inputRange: [0, 1], outputRange: [0, 1] });
  if (!animateLayoutProps) {
    return { opacity };
  }
  return {
    opacity,
    marginTop: progress.interpolate({ inputRange: [0, 1], outputRange: [-8, 0] }),
    paddingTop: progress.interpolate({ inputRange: [0, 1], outputRange: [0, 1] }),
    paddingBottom: progress.interpolate({ inputRange: [0, 1], outputRange: [0, 1] }),
  };
}

function buildParentAnimatedStyle(
  input: AnimatedStyleBuildInput,
): SubtaskLayoutTransitionStyle | null {
  if (!input.animateLayoutProps) return null;
  return {
    paddingBottom: input.progress.interpolate({ inputRange: [0, 1], outputRange: [0, 4] }),
  };
}

function buildAnimatedTransitionStyle(
  input: AnimatedStyleBuildInput,
): SubtaskLayoutTransitionStyle | null {
  if (typeof input.progress.interpolate !== 'function') return null;
  return input.isSubtask ? buildSubtaskAnimatedStyle(input) : buildParentAnimatedStyle(input);
}

function buildReducedMotionRestingStyle(
  input: RestingStyleInput,
): SubtaskLayoutTransitionStyle | null {
  if (input.platformOS !== 'android') return null;
  if (input.isSubtask) {
    return { paddingTop: 1, paddingBottom: 1 };
  }
  return { paddingBottom: input.subtasksExpanded ? 4 : 0 };
}

function hasAnimatedTransitionStyle(input: AnimationEligibilityInput): boolean {
  if (!input.shouldTrack || !input.config.shouldAnimate) return false;
  return input.isSubtask || input.config.animateLayoutProps;
}

function snapProgress(progress: Animated.Value, config: SubtaskAnimationConfig): void {
  progress.stopAnimation?.();
  progress.setValue(config.targetProgress);
}

function startSubtaskAnimation(
  progress: Animated.Value,
  config: SubtaskAnimationConfig,
): (() => void) | undefined {
  if (!config.shouldAnimate || typeof Animated.timing !== 'function') {
    snapProgress(progress, config);
    return undefined;
  }
  const animation = Animated.timing(progress, {
    toValue: config.targetProgress,
    duration: config.duration,
    easing: cubicOut,
    useNativeDriver: config.useNativeDriver,
  });
  animation.start();
  return () => {
    animation.stop?.();
  };
}

function resolveInitialProgress(input: InitialProgressInput): 0 | 1 {
  if (input.isSubtask) {
    return input.reduceMotionEnabled || !input.animateEntry ? 1 : 0;
  }
  return input.targetExpanded ? 1 : 0;
}

function syncTransitionProgress(options: {
  progress: Animated.Value;
  prevTargetRef: { current: 0 | 1 };
  config: SubtaskAnimationConfig;
  canAnimate: boolean;
  reduceMotionEnabled: boolean;
}): (() => void) | undefined {
  const { progress, prevTargetRef, config, canAnimate, reduceMotionEnabled } = options;
  if (!canAnimate) {
    if (prevTargetRef.current !== config.targetProgress || reduceMotionEnabled) {
      snapProgress(progress, config);
      prevTargetRef.current = config.targetProgress;
    }
    return undefined;
  }
  if (prevTargetRef.current === config.targetProgress) {
    return undefined;
  }
  prevTargetRef.current = config.targetProgress;
  return startSubtaskAnimation(progress, config);
}

function addSetMember(input: SetMutationInput): ReadonlySet<string> {
  if (input.prev.has(input.id)) return input.prev;
  const next = new Set(input.prev);
  next.add(input.id);
  return next;
}

function removeSetMember(input: SetMutationInput): ReadonlySet<string> {
  if (!input.prev.has(input.id)) return input.prev;
  const next = new Set(input.prev);
  next.delete(input.id);
  return next;
}

function clearAllTimers(timers: Map<string, ReturnType<typeof setTimeout>>): void {
  for (const timer of timers.values()) {
    clearTimeout(timer);
  }
  timers.clear();
}

/**
 * Drives smooth subtask expand/collapse transitions using React Native 0.89's
 * shared animation backend (`Animated` with `useNativeDriver: true` on layout
 * props such as `marginTop`, `paddingTop`, and `paddingBottom` on Android).
 * - Memoizes `AnimatedInterpolation` nodes so frequent `TaskRow` re-renders do not
 *   recreate native animated graph nodes.
 * - Skips no-op mount animations on parent rows, unattached parent animations on iOS,
 *   and `FlatList` scroll remounts when `animateEntry` is `false`.
 * - Preserves identical resting spacing without animating when `reduceMotionEnabled` is true.
 */
export function useSubtaskLayoutTransition({
  isSubtask,
  subtasksExpanded,
  hasSubtasks,
  reduceMotionEnabled,
  animateEntry = true,
  platformOS,
}: UseSubtaskLayoutTransitionOptions): SubtaskLayoutTransitionStyle | null {
  const effectivePlatform = platformOS ?? readRuntimePlatformOS();
  const shouldTrack = isSubtask || hasSubtasks;
  const targetExpanded = isSubtask ? true : subtasksExpanded;

  const initialProgress = resolveInitialProgress({
    isSubtask,
    targetExpanded,
    reduceMotionEnabled,
    animateEntry,
  });
  const [progress] = useState(() => new Animated.Value(initialProgress));
  const prevTargetRef = useRef<0 | 1>(initialProgress);

  const config = useMemo(
    () =>
      resolveSubtaskAnimationConfig({
        platformOS: effectivePlatform,
        reduceMotionEnabled,
        expanded: targetExpanded,
      }),
    [effectivePlatform, reduceMotionEnabled, targetExpanded],
  );
  const canAnimate = hasAnimatedTransitionStyle({ shouldTrack, isSubtask, config });

  useEffect(() => {
    if (!shouldTrack) return undefined;
    return syncTransitionProgress({
      progress,
      prevTargetRef,
      config,
      canAnimate,
      reduceMotionEnabled,
    });
  }, [canAnimate, config, progress, reduceMotionEnabled, shouldTrack]);

  const animatedStyle = useMemo(
    () =>
      canAnimate
        ? buildAnimatedTransitionStyle({
            progress,
            isSubtask,
            animateLayoutProps: config.animateLayoutProps,
          })
        : null,
    [canAnimate, config.animateLayoutProps, isSubtask, progress],
  );

  if (!shouldTrack) return null;
  if (!config.shouldAnimate) {
    return buildReducedMotionRestingStyle({
      isSubtask,
      subtasksExpanded,
      platformOS: effectivePlatform,
    });
  }
  return animatedStyle;
}

/**
 * Tracks recently expanded parent task IDs for a brief window so newly expanded
 * subtask rows animate in, while subtasks remounted later by `FlatList` scrolling
 * skip the entry transition.
 */
export function useRecentSubtaskExpandTracker(windowMs = DEFAULT_ENTRY_WINDOW_MS): {
  animatingParentIds: ReadonlySet<string>;
  markExpanded: (parentId: string) => void;
} {
  const [animatingParentIds, setAnimatingParentIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const timersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      clearAllTimers(timers);
    };
  }, []);

  const markExpanded = useCallback(
    (parentId: string) => {
      const existing = timersRef.current.get(parentId);
      if (existing) clearTimeout(existing);
      setAnimatingParentIds((prev) => addSetMember({ prev, id: parentId }));
      const timer = setTimeout(() => {
        timersRef.current.delete(parentId);
        setAnimatingParentIds((prev) => removeSetMember({ prev, id: parentId }));
      }, windowMs);
      timersRef.current.set(parentId, timer);
    },
    [windowMs],
  );

  return { animatingParentIds, markExpanded };
}
