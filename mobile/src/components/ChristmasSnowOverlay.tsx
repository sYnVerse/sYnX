import React, { useEffect, useMemo, useState } from 'react';
import { Animated, Easing, StyleSheet, View, useWindowDimensions } from 'react-native';

export interface MobileSnowflakeSpec {
  id: number;
  leftRatio: number;
  size: number;
  opacity: number;
  durationMs: number;
  phase: number;
  swayPx: number;
}

export const MOBILE_SNOWFLAKES: readonly MobileSnowflakeSpec[] = Array.from(
  { length: 24 },
  (_, i) => ({
    id: i,
    leftRatio: Number((((i * 37 + 9) % 94) / 100 + 0.03).toFixed(3)),
    size: 3.5 + (i % 4) * 1.25,
    opacity: Number((0.3 + (i % 5) * 0.11).toFixed(2)),
    durationMs: 7200 + (i % 6) * 1400,
    phase: Number(((i * 0.17) % 1).toFixed(2)),
    swayPx: (i % 2 === 0 ? 1 : -1) * (8 + (i % 4) * 4),
  }),
);

interface SnowflakeDotProps {
  flake: MobileSnowflakeSpec;
  screenWidth: number;
  screenHeight: number;
  paused: boolean;
}

const SnowflakeDot: React.FC<SnowflakeDotProps> = ({
  flake,
  screenWidth,
  screenHeight,
  paused,
}) => {
  const [progress] = useState(() => new Animated.Value(flake.phase));

  useEffect(() => {
    if (paused) {
      progress.stopAnimation();
      return undefined;
    }

    let cancelled = false;
    let activeLoop: Animated.CompositeAnimation | null = null;

    const remainingDuration = Math.max(800, Math.round((1 - flake.phase) * flake.durationMs));
    progress.setValue(flake.phase);

    const initialPass = Animated.timing(progress, {
      toValue: 1,
      duration: remainingDuration,
      easing: (t) => Easing.linear(t),
      useNativeDriver: true,
    });

    initialPass.start(({ finished }) => {
      if (!finished || cancelled) return;
      progress.setValue(0);
      activeLoop = Animated.loop(
        Animated.timing(progress, {
          toValue: 1,
          duration: flake.durationMs,
          easing: (t) => Easing.linear(t),
          useNativeDriver: true,
        }),
      );
      activeLoop.start();
    });

    return () => {
      cancelled = true;
      initialPass.stop();
      activeLoop?.stop();
    };
  }, [paused, progress, flake.durationMs, flake.phase]);

  const translateY = useMemo(
    () =>
      progress.interpolate({
        inputRange: [0, 1],
        outputRange: [-18, screenHeight + 24],
      }),
    [progress, screenHeight],
  );

  const translateX = useMemo(
    () =>
      progress.interpolate({
        inputRange: [0, 0.5, 1],
        outputRange: [0, flake.swayPx, 0],
      }),
    [progress, flake.swayPx],
  );

  return (
    <Animated.View
      style={[
        styles.flake,
        {
          left: Math.round(flake.leftRatio * screenWidth),
          width: flake.size,
          height: flake.size,
          borderRadius: flake.size / 2,
          opacity: flake.opacity,
          transform: [{ translateY }, { translateX }],
        },
      ]}
    />
  );
};

export interface ChristmasSnowOverlayProps {
  active: boolean;
  paused?: boolean;
}

export const ChristmasSnowOverlay: React.FC<ChristmasSnowOverlayProps> = ({
  active,
  paused = false,
}) => {
  const { width, height } = useWindowDimensions();

  if (!active) return null;

  return (
    <View
      pointerEvents="none"
      testID="christmas-snow-overlay"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={styles.overlay}
    >
      {MOBILE_SNOWFLAKES.map((flake) => (
        <SnowflakeDot
          key={flake.id}
          flake={flake}
          screenWidth={width}
          screenHeight={height}
          paused={paused}
        />
      ))}
    </View>
  );
};

const styles = StyleSheet.create({
  overlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 90,
    overflow: 'hidden',
  },
  flake: {
    position: 'absolute',
    top: 0,
    backgroundColor: '#E0F2FE',
  },
});
