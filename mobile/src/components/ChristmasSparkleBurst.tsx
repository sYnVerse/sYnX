import React, { useEffect, useState } from 'react';
import { Animated, Easing, StyleSheet, View } from 'react-native';

interface SparkleParticleSpec {
  id: number;
  x: number;
  y: number;
  color: string;
  size: number;
}

const SPARKLES: readonly SparkleParticleSpec[] = [
  { id: 0, x: -14, y: -13, color: '#F59E0B', size: 8 },
  { id: 1, x: 15, y: -12, color: '#BAE6FD', size: 7 },
  { id: 2, x: -13, y: 14, color: '#E0F2FE', size: 7 },
  { id: 3, x: 14, y: 13, color: '#FBBF24', size: 8 },
];

export interface ChristmasSparkleBurstProps {
  triggerSeq: number;
  enabled: boolean;
}

export const ChristmasSparkleBurst: React.FC<ChristmasSparkleBurstProps> = ({
  triggerSeq,
  enabled,
}) => {
  const [progress] = useState(() => new Animated.Value(0));

  useEffect(() => {
    if (!enabled || triggerSeq <= 0) {
      progress.setValue(0);
      return undefined;
    }

    progress.setValue(0);
    const anim = Animated.timing(progress, {
      toValue: 1,
      duration: 520,
      easing: Easing.out((t) => Easing.quad(t)),
      useNativeDriver: true,
    });
    anim.start();

    return () => {
      anim.stop();
    };
  }, [triggerSeq, enabled, progress]);

  if (!enabled || triggerSeq <= 0) return null;

  const opacity = progress.interpolate({
    inputRange: [0, 0.25, 1],
    outputRange: [0, 1, 0],
  });

  const scale = progress.interpolate({
    inputRange: [0, 0.3, 1],
    outputRange: [0.3, 1.15, 0.2],
  });

  return (
    <View
      pointerEvents="none"
      testID="christmas-sparkle-burst"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={styles.container}
    >
      {SPARKLES.map((sparkle) => {
        const translateX = progress.interpolate({
          inputRange: [0, 1],
          outputRange: [0, sparkle.x],
        });
        const translateY = progress.interpolate({
          inputRange: [0, 1],
          outputRange: [0, sparkle.y],
        });
        return (
          <Animated.View
            key={sparkle.id}
            style={[
              styles.particle,
              {
                width: sparkle.size,
                height: sparkle.size,
                opacity,
                transform: [{ translateX }, { translateY }, { scale }, { rotate: '45deg' }],
              },
            ]}
          >
            <View
              style={[
                styles.starArm,
                {
                  backgroundColor: sparkle.color,
                  width: sparkle.size,
                  height: 2,
                },
              ]}
            />
            <View
              style={[
                styles.starArm,
                {
                  backgroundColor: sparkle.color,
                  width: 2,
                  height: sparkle.size,
                },
              ]}
            />
          </Animated.View>
        );
      })}
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'visible',
    zIndex: 20,
  },
  particle: {
    position: 'absolute',
    alignItems: 'center',
    justifyContent: 'center',
  },
  starArm: {
    position: 'absolute',
    borderRadius: 1,
  },
});
