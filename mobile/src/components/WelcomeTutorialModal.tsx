import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  Modal,
  NativeScrollEvent,
  NativeSyntheticEvent,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  type ScrollViewInstance,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import {
  Archive,
  CheckSquare,
  GripVertical,
  Sparkles,
  Timer,
  Wand2,
} from "lucide-react-native";
import * as Haptics from "expo-haptics";
import { useTheme } from "../context/ThemeContext";
import { typography, spacing, MIN_TOUCH_TARGET } from "../theme/theme";

type SlideIcon = React.ComponentType<{ size?: number; color?: string }>;

interface WelcomeSlide {
  key: string;
  title: string;
  body: string;
  Icon: SlideIcon;
}

const SLIDES: WelcomeSlide[] = [
  {
    key: "welcome",
    title: "Welcome to sYnX",
    body: "Sync your tasks. Execute your day. Here is a quick look at what is new in this version.",
    Icon: Sparkles,
  },
  {
    key: "smart-add",
    title: "Smart Quick Add",
    body: "Type naturally — dates, times, repeats, priority, and duration are detected as you go, with chips to clear anything you do not want.",
    Icon: Wand2,
  },
  {
    key: "timers",
    title: "Time Tracking",
    body: "Start a timer from any task row, see actual or average completion times in details, and check running timers on home screen widgets.",
    Icon: Timer,
  },
  {
    key: "archive",
    title: "Archive Lists",
    body: "Hide finished lists from your active lists and widgets without deleting them. Add a new task later and the list unarchives automatically.",
    Icon: Archive,
  },
  {
    key: "sort",
    title: "Custom Sort",
    body: "Use Manual sort and drag handles to reorder active tasks and subtasks — including within or across Priority tiers — synced with web.",
    Icon: GripVertical,
  },
  {
    key: "ready",
    title: "You are all set",
    body: "Use Tasks, Calendar, Lists, and Settings from the tab bar. What's New has the full release notes whenever you want more detail.",
    Icon: CheckSquare,
  },
];

interface WelcomeTutorialModalProps {
  visible: boolean;
  onComplete: () => void;
}

export const WelcomeTutorialModal: React.FC<WelcomeTutorialModalProps> = ({
  visible,
  onComplete,
}) => {
  const { theme, hapticsEnabled } = useTheme();
  const scrollRef = useRef<ScrollViewInstance>(null);
  const [pageWidth, setPageWidth] = useState(0);
  const [index, setIndex] = useState(0);
  const [prevVisible, setPrevVisible] = useState(visible);
  if (visible !== prevVisible) {
    setPrevVisible(visible);
    if (visible) {
      setIndex(0);
    }
  }

  useEffect(() => {
    if (visible) {
      scrollRef.current?.scrollTo({ x: 0, animated: false });
    }
  }, [visible]);

  const tap = useCallback(() => {
    if (hapticsEnabled && Platform.OS !== "web") {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    }
  }, [hapticsEnabled]);

  const goTo = useCallback(
    (next: number) => {
      const clamped = Math.max(0, Math.min(SLIDES.length - 1, next));
      setIndex(clamped);
      scrollRef.current?.scrollTo({ x: clamped * pageWidth, animated: true });
    },
    [pageWidth],
  );

  const handleSkip = () => {
    tap();
    onComplete();
  };

  const handlePrimary = () => {
    tap();
    if (index >= SLIDES.length - 1) {
      onComplete();
      return;
    }
    goTo(index + 1);
  };

  const onMomentumScrollEnd = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const next = Math.round(event.nativeEvent.contentOffset.x / Math.max(pageWidth, 1));
    setIndex(Math.max(0, Math.min(SLIDES.length - 1, next)));
  };

  const isLast = index >= SLIDES.length - 1;

  return (
    <Modal
      visible={visible}
      animationType="fade"
      transparent
      onRequestClose={handleSkip}
    >
      <View style={styles.overlay} accessibilityViewIsModal>
        <SafeAreaView style={styles.safe} edges={["top", "bottom"]}>
          <View
            style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.cardBorder }]}
            onLayout={(e) => {
              const width = e.nativeEvent.layout.width;
              if (width > 0 && Math.abs(width - pageWidth) > 1) {
                setPageWidth(width);
              }
            }}
            accessibilityRole="summary"
            accessibilityLabel="Welcome tutorial"
          >
            <View style={styles.topBar}>
              <Text style={[styles.brand, { color: theme.accent }]} maxFontSizeMultiplier={1.3}>
                sYnX
              </Text>
              <TouchableOpacity
                onPress={handleSkip}
                hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                style={styles.skipBtn}
                accessibilityRole="button"
                accessibilityLabel="Skip welcome tutorial"
              >
                <Text style={[styles.skipText, { color: theme.textMuted }]}>Skip</Text>
              </TouchableOpacity>
            </View>

            {pageWidth > 0 ? (
              <ScrollView
                ref={scrollRef}
                horizontal
                pagingEnabled
                showsHorizontalScrollIndicator={false}
                onMomentumScrollEnd={onMomentumScrollEnd}
                keyboardShouldPersistTaps="handled"
                accessibilityLabel={`Welcome slide ${index + 1} of ${SLIDES.length}`}
              >
                {SLIDES.map((slide) => {
                  const Icon = slide.Icon;
                  return (
                    <View key={slide.key} style={[styles.slide, { width: pageWidth }]}>
                      <View style={[styles.iconWrap, { backgroundColor: theme.accentLight }]}>
                        <Icon size={32} color={theme.accent} />
                      </View>
                      <Text
                        style={[styles.title, { color: theme.textPrimary }]}
                        maxFontSizeMultiplier={1.35}
                      >
                        {slide.title}
                      </Text>
                      <Text
                        style={[styles.body, { color: theme.textMuted }]}
                        maxFontSizeMultiplier={1.4}
                      >
                        {slide.body}
                      </Text>
                    </View>
                  );
                })}
              </ScrollView>
            ) : (
              <View style={styles.slidePlaceholder} />
            )}

            <View style={styles.dots} accessibilityRole="adjustable" accessibilityLabel="Slide progress">
              {SLIDES.map((slide, i) => (
                <View
                  key={slide.key}
                  style={[
                    styles.dot,
                    {
                      backgroundColor: i === index ? theme.accent : theme.cardBorder,
                      width: i === index ? 18 : 8,
                    },
                  ]}
                  accessibilityElementsHidden
                  importantForAccessibility="no"
                />
              ))}
            </View>

            <TouchableOpacity
              style={[styles.primaryBtn, { backgroundColor: theme.accent }]}
              onPress={handlePrimary}
              accessibilityRole="button"
              accessibilityLabel={isLast ? "Get started" : "Next slide"}
            >
              <Text style={[styles.primaryText, { color: theme.onAccent }]}>{isLast ? "Get started" : "Next"}</Text>
            </TouchableOpacity>
          </View>
        </SafeAreaView>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: "rgba(15, 23, 42, 0.72)",
    justifyContent: "center",
    padding: spacing.md,
  },
  safe: {
    flex: 1,
    justifyContent: "center",
  },
  card: {
    width: "100%",
    maxWidth: 440,
    alignSelf: "center",
    borderRadius: 24,
    borderWidth: 1,
    paddingTop: spacing.md,
    paddingBottom: spacing.lg,
    overflow: "hidden",
  },
  topBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: spacing.lg,
    marginBottom: spacing.sm,
    minHeight: MIN_TOUCH_TARGET,
  },
  brand: {
    fontSize: typography.lg,
    fontWeight: "800",
    letterSpacing: 0.3,
  },
  skipBtn: {
    minHeight: MIN_TOUCH_TARGET,
    minWidth: MIN_TOUCH_TARGET,
    alignItems: "flex-end",
    justifyContent: "center",
  },
  skipText: {
    fontSize: typography.sm,
    fontWeight: "600",
  },
  slide: {
    paddingHorizontal: spacing.lg,
    alignItems: "center",
    paddingBottom: spacing.sm,
  },
  slidePlaceholder: {
    minHeight: 220,
  },
  iconWrap: {
    width: 64,
    height: 64,
    borderRadius: 20,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: spacing.md,
  },
  title: {
    fontSize: typography.xxl,
    fontWeight: "800",
    textAlign: "center",
    marginBottom: spacing.sm,
  },
  body: {
    fontSize: typography.md,
    lineHeight: 22,
    textAlign: "center",
    minHeight: 88,
  },
  dots: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    marginVertical: spacing.md,
    minHeight: 12,
  },
  dot: {
    height: 8,
    borderRadius: 4,
  },
  primaryBtn: {
    marginHorizontal: spacing.lg,
    minHeight: MIN_TOUCH_TARGET,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 14,
  },
  primaryText: {
    fontWeight: "700",
    fontSize: typography.md,
  },
});
