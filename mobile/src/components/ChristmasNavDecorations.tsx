import React, { useEffect, useState } from "react";
import { Animated, Easing, StyleSheet, View } from "react-native";
import Svg, { Circle, Ellipse, Path, Rect } from "react-native-svg";

export const ChristmasFrostTrim: React.FC = () => {
  return (
    <View
      pointerEvents="none"
      testID="christmas-nav-frost-trim"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={styles.frostTrimWrap}
    >
      <Svg
        width="100%"
        height={16}
        viewBox="0 0 360 16"
        preserveAspectRatio="none"
      >
        <Path
          d="M0 0 H360 V5 C325 9 294 3 262 6 C230 9 200 3 168 6 C135 9 102 3 68 6 C38 9 18 4 0 5 Z"
          fill="rgba(224, 242, 254, 0.25)"
        />
        <Path
          d="M0 0 H360 V3 C325 6 290 2 256 4 C222 6 190 2 156 4 C122 6 88 2 54 4 C26 6 10 3 0 4 Z"
          fill="rgba(240, 249, 255, 0.48)"
        />
        <Path
          d="M28 5 L31 14 L34 5 Z M96 5 L98.5 12 L101 5 Z M172 5 L175 15 L178 5 Z M254 5 L256.5 12 L259 5 Z M322 5 L325 14 L328 5 Z"
          fill="rgba(186, 230, 253, 0.52)"
        />
      </Svg>
    </View>
  );
};

export interface ChristmasSleighGlideProps {
  active: boolean;
  paused?: boolean;
  trackWidth?: number;
}

export const ChristmasSleighGlide: React.FC<ChristmasSleighGlideProps> = ({
  active,
  paused = false,
  trackWidth = 380,
}) => {
  const [translateX] = useState(() => new Animated.Value(-80));
  const [opacity] = useState(() => new Animated.Value(0));

  useEffect(() => {
    if (!active || paused) {
      translateX.stopAnimation();
      opacity.stopAnimation();
      opacity.setValue(0);
      return;
    }

    let cancelled = false;
    let timerId: ReturnType<typeof setTimeout> | null = null;
    let activeAnim: Animated.CompositeAnimation | null = null;

    const runGlide = () => {
      if (cancelled) return;
      translateX.setValue(-76);
      opacity.setValue(0);

      activeAnim = Animated.parallel([
        Animated.timing(translateX, {
          toValue: trackWidth + 24,
          duration: 6200,
          easing: (t) => Easing.linear(t),
          useNativeDriver: true,
        }),
        Animated.sequence([
          Animated.timing(opacity, {
            toValue: 0.95,
            duration: 500,
            useNativeDriver: true,
          }),
          Animated.delay(5100),
          Animated.timing(opacity, {
            toValue: 0,
            duration: 600,
            useNativeDriver: true,
          }),
        ]),
      ]);

      activeAnim.start(({ finished }) => {
        if (!finished || cancelled) return;
        timerId = setTimeout(runGlide, 32000);
      });
    };

    // Initial subtle glide shortly after enabling, then every ~38s
    timerId = setTimeout(runGlide, 2500);

    return () => {
      cancelled = true;
      if (timerId) clearTimeout(timerId);
      activeAnim?.stop();
    };
  }, [active, paused, trackWidth, translateX, opacity]);

  if (!active) return null;

  return (
    <View
      pointerEvents="none"
      testID="christmas-nav-sleigh"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={styles.sleighTrack}
    >
      <Animated.View
        style={[
          styles.sleighActor,
          {
            opacity,
            transform: [{ translateX }],
          },
        ]}
      >
        <Svg width={66} height={18} viewBox="0 0 66 18" fill="none">
          <Path
            d="M25 11 C31 11.5 36 10.5 42 9"
            stroke="#FBBF24"
            strokeOpacity={0.7}
            strokeWidth={0.9}
          />
          <Path
            d="M3 15.5 H22 C24.5 15.5 26 14 26 12.2"
            stroke="#F59E0B"
            strokeWidth={1.4}
            strokeLinecap="round"
          />
          <Path
            d="M5 13.5 L8 8 H16 L18 11 H23 C24.2 11 25 11.8 25 12.8 L22.5 13.5 H5 Z"
            fill="#E11D48"
          />
          <Circle cx={13.5} cy={6.2} r={2} fill="#FDE68A" />
          <Path d="M11.6 5.5 L13.8 2.3 L15.7 5.5 Z" fill="#DC2626" />
          <Circle cx={14} cy={2.1} r={0.8} fill="#F8FAFC" />
          <Ellipse cx={47} cy={10.5} rx={5.5} ry={2.7} fill="#D97706" />
          <Path
            d="M43 12.8 L42 16.2 M46 12.8 L46 16.2 M49.5 12.8 L49 16.2 M51.5 12.8 L53 16"
            stroke="#B45309"
            strokeWidth={1.2}
            strokeLinecap="round"
          />
          <Path
            d="M51 9.5 L54.5 6.2 L57.5 6.8"
            stroke="#D97706"
            strokeWidth={2.2}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <Path
            d="M54.2 6 L53 3 M54.2 4.6 L55.6 3.5 M55.4 6.2 L56.8 3.2"
            stroke="#FDE68A"
            strokeWidth={0.9}
            strokeLinecap="round"
          />
          <Circle cx={58.2} cy={6.8} r={1.1} fill="#F43F5E" />
        </Svg>
      </Animated.View>
    </View>
  );
};

export interface ChristmasSnowmanProps {
  bounceSeq: number;
  animate: boolean;
}

export const ChristmasSnowman: React.FC<ChristmasSnowmanProps> = ({
  bounceSeq,
  animate,
}) => {
  const [translateY] = useState(() => new Animated.Value(0));
  const [scale] = useState(() => new Animated.Value(1));

  useEffect(() => {
    if (!animate) {
      translateY.stopAnimation();
      scale.stopAnimation();
      translateY.setValue(0);
      scale.setValue(1);
      return;
    }
    if (bounceSeq <= 0) return;

    translateY.setValue(0);
    scale.setValue(1);

    const anim = Animated.sequence([
      Animated.parallel([
        Animated.timing(translateY, {
          toValue: -9,
          duration: 140,
          easing: Easing.out((t) => Easing.quad(t)),
          useNativeDriver: true,
        }),
        Animated.timing(scale, {
          toValue: 1.12,
          duration: 140,
          useNativeDriver: true,
        }),
      ]),
      Animated.parallel([
        Animated.spring(translateY, {
          toValue: 0,
          friction: 4,
          tension: 140,
          useNativeDriver: true,
        }),
        Animated.spring(scale, {
          toValue: 1,
          friction: 4,
          tension: 140,
          useNativeDriver: true,
        }),
      ]),
    ]);
    anim.start();

    return () => {
      anim.stop();
    };
  }, [bounceSeq, animate, translateY, scale]);

  return (
    <Animated.View
      pointerEvents="none"
      testID="christmas-nav-snowman"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[
        styles.snowmanCorner,
        {
          transform: [{ translateY }, { scale }],
        },
      ]}
    >
      <Svg width={24} height={28} viewBox="0 0 22 26" fill="none">
        <Rect x={6} y={4.2} width={10} height={1.5} rx={0.75} fill="#1E293B" />
        <Rect x={7.5} y={1} width={7} height={3.5} rx={0.8} fill="#0F172A" />
        <Rect x={7.5} y={3.3} width={7} height={1} fill="#E11D48" />
        <Circle cx={11} cy={9.2} r={4} fill="#F8FAFC" />
        <Circle cx={9.6} cy={8.5} r={0.65} fill="#0F172A" />
        <Circle cx={12.4} cy={8.5} r={0.65} fill="#0F172A" />
        <Path d="M11 9.4 L14 10 L11 10.6 Z" fill="#F59E0B" />
        <Rect x={7.4} y={12.4} width={7.2} height={2} rx={1} fill="#E11D48" />
        <Path
          d="M12.5 14 L14 17.2"
          stroke="#DC2626"
          strokeWidth={1.6}
          strokeLinecap="round"
        />
        <Circle cx={11} cy={18.8} r={5.5} fill="#F1F5F9" />
        <Circle cx={11} cy={17.2} r={0.7} fill="#16A34A" />
        <Circle cx={11} cy={19.8} r={0.7} fill="#16A34A" />
      </Svg>
    </Animated.View>
  );
};

const styles = StyleSheet.create({
  frostTrimWrap: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    height: 16,
    zIndex: 5,
  },
  sleighTrack: {
    position: "absolute",
    top: -17,
    left: 0,
    right: 0,
    height: 18,
    overflow: "hidden",
    zIndex: 10,
  },
  sleighActor: {
    position: "absolute",
    top: 0,
    left: 0,
  },
  snowmanCorner: {
    position: "absolute",
    top: -22,
    right: 14,
    zIndex: 12,
  },
});
