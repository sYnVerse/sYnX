import { useEffect, useState } from 'react';
import * as ReactNative from 'react-native';
import { Animated } from 'react-native';
import {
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
  /** Optional platform override for unit tests. */
  platformOS?: string;
}

export interface SubtaskLayoutTransitionStyle {
  opacity?: Animated.AnimatedInterpolation<number>;
  marginTop?: Animated.AnimatedInterpolation<number>;
  paddingTop?: Animated.AnimatedInterpolation<number>;
  paddingBottom?: Animated.AnimatedInterpolation<number>;
}

const cubicOut = (t: number): number => 1 - (1 - t) ** 3;

function readRuntimePlatformOS(): string {
  if (!('Platform' in ReactNative)) return 'unknown';
  const maybePlatform: unknown = Reflect.get(ReactNative, 'Platform');
  if (!maybePlatform || typeof maybePlatform !== 'object') return 'unknown';
  if (!('OS' in maybePlatform)) return 'unknown';
  const os: unknown = Reflect.get(maybePlatform, 'OS');
  return typeof os === 'string' ? os : 'unknown';
}

function buildTransitionStyle(
  progress: Animated.Value,
  isSubtask: boolean,
  config: SubtaskAnimationConfig,
): SubtaskLayoutTransitionStyle | null {
  if (!config.shouldAnimate) return null;
  if (typeof progress.interpolate !== 'function') return null;

  if (isSubtask) {
    const opacity = progress.interpolate({ inputRange: [0, 1], outputRange: [0, 1] });
    if (!config.animateLayoutProps) {
      return { opacity };
    }
    return {
      opacity,
      marginTop: progress.interpolate({ inputRange: [0, 1], outputRange: [-8, 0] }),
      paddingTop: progress.interpolate({ inputRange: [0, 1], outputRange: [0, 1] }),
      paddingBottom: progress.interpolate({ inputRange: [0, 1], outputRange: [0, 1] }),
    };
  }

  if (!config.animateLayoutProps) return null;
  return {
    paddingBottom: progress.interpolate({ inputRange: [0, 1], outputRange: [0, 4] }),
  };
}

function startSubtaskAnimation(
  progress: Animated.Value,
  config: SubtaskAnimationConfig,
): (() => void) | undefined {
  if (!config.shouldAnimate || typeof Animated.timing !== 'function') {
    progress.stopAnimation?.();
    progress.setValue(config.targetProgress);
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

/**
 * Drives smooth subtask expand/collapse transitions using React Native 0.89's
 * shared animation backend (`Animated` with `useNativeDriver: true` on layout
 * props such as `marginTop`, `paddingTop`, and `paddingBottom` on Android).
 * Skips animation immediately when `reduceMotionEnabled` is true.
 */
export function useSubtaskLayoutTransition({
  isSubtask,
  subtasksExpanded,
  hasSubtasks,
  reduceMotionEnabled,
  platformOS,
}: UseSubtaskLayoutTransitionOptions): SubtaskLayoutTransitionStyle | null {
  const effectivePlatform = platformOS ?? readRuntimePlatformOS();
  const shouldTrack = isSubtask || hasSubtasks;
  const targetExpanded = isSubtask ? true : subtasksExpanded;

  const [progress] = useState(() => {
    const startExpanded = isSubtask ? reduceMotionEnabled : targetExpanded;
    return new Animated.Value(startExpanded ? 1 : 0);
  });

  useEffect(() => {
    if (!shouldTrack) return undefined;
    const config = resolveSubtaskAnimationConfig({
      platformOS: effectivePlatform,
      reduceMotionEnabled,
      expanded: targetExpanded,
    });
    return startSubtaskAnimation(progress, config);
  }, [effectivePlatform, progress, reduceMotionEnabled, shouldTrack, targetExpanded]);

  if (!shouldTrack) return null;
  const config = resolveSubtaskAnimationConfig({
    platformOS: effectivePlatform,
    reduceMotionEnabled,
    expanded: targetExpanded,
  });
  return buildTransitionStyle(progress, isSubtask, config);
}
