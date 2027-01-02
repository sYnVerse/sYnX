import React, { useState, type ReactNode } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  Platform,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { BlurView } from 'expo-blur';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Haptics from 'expo-haptics';
import {
  CheckSquare,
  Calendar as CalendarIcon,
  FolderKanban,
  Settings as SettingsIcon,
  type LucideIcon,
} from 'lucide-react-native';
import { useTheme } from '../context/ThemeContext';
import { typography, MIN_TOUCH_TARGET, type ThemeColors } from '../theme/theme';
import {
  loadAndroidComposeModifiers,
  loadAndroidComposeUi,
  resolveFloatingTabBarBlurStrategy,
  resolveTabBarProgressiveSheenColors,
  type AndroidComposeModifiersBundle,
  type AndroidComposeUiBundle,
  type ProgressiveBlurStrategy,
} from '../utils/androidVisualPolish';
import {
  ChristmasFrostTrim,
  ChristmasSleighGlide,
  ChristmasSnowman,
} from './ChristmasNavDecorations';

export type TabType = 'tasks' | 'calendar' | 'lists' | 'settings';

interface FloatingTabBarProps {
  activeTab: TabType;
  onTabChange: (tab: TabType) => void;
  settingsBadge?: boolean;
  /** Optional dependency injection for unit tests. */
  composeUiOverride?: AndroidComposeUiBundle | null;
  /** Optional dependency injection for unit tests. */
  composeModifiersOverride?: AndroidComposeModifiersBundle | null;
}

const TAB_ITEMS: { id: TabType; label: string; Icon: LucideIcon }[] = [
  { id: 'tasks', label: 'Tasks', Icon: CheckSquare },
  { id: 'calendar', label: 'Calendar', Icon: CalendarIcon },
  { id: 'lists', label: 'Lists', Icon: FolderKanban },
  { id: 'settings', label: 'Settings', Icon: SettingsIcon },
];

function resolveFallbackIntensity(strategy: ProgressiveBlurStrategy, isChristmasTheme: boolean) {
  if (strategy.mode === 'blur-view') {
    return strategy.intensity;
  }
  const isIos = Platform.OS === 'ios';
  if (isChristmasTheme) {
    return isIos ? 80 : 95;
  }
  return isIos ? 75 : 90;
}

function resolveTabBarComposeDeps(
  strategy: ProgressiveBlurStrategy,
  composeUiOverride?: AndroidComposeUiBundle | null,
  composeModifiersOverride?: AndroidComposeModifiersBundle | null,
): { ui: AndroidComposeUiBundle | null; modifiers: AndroidComposeModifiersBundle | null } {
  if (strategy.mode !== 'progressive-gradient') {
    return { ui: null, modifiers: null };
  }
  const ui = composeUiOverride !== undefined ? composeUiOverride : loadAndroidComposeUi();
  if (!ui) {
    return { ui: null, modifiers: null };
  }
  const modifiers =
    composeModifiersOverride !== undefined
      ? composeModifiersOverride
      : loadAndroidComposeModifiers();
  return { ui, modifiers };
}

function pickProgressiveBlurDeps(
  strategy: ProgressiveBlurStrategy,
  ui: AndroidComposeUiBundle | null,
  modifiers: AndroidComposeModifiersBundle | null,
) {
  if (strategy.mode !== 'progressive-gradient') return null;
  if (!ui || !modifiers) return null;
  if (!ui.Host) return null;
  if (!ui.Box) return null;
  return { strategy, Host: ui.Host, Box: ui.Box, modifiers };
}

function resolveBarBackgroundColor(strategy: ProgressiveBlurStrategy, theme: ThemeColors): string {
  // Always keep a non-transparent fill on `styles.floatingBar` (`elevation: 8`) so Android never
  // renders a shadow artifact through a transparent View background.
  return strategy.mode === 'solid-fallback' ? theme.surface : theme.tabBarBg;
}

function renderProgressiveBlurOverlay(options: {
  strategy: Extract<ProgressiveBlurStrategy, { mode: 'progressive-gradient' }>;
  Host: NonNullable<AndroidComposeUiBundle['Host']>;
  Box: NonNullable<AndroidComposeUiBundle['Box']>;
  modifiers: AndroidComposeModifiersBundle;
  resolvedMode: 'dark' | 'light';
  isChristmasTheme: boolean;
  theme: ThemeColors;
}) {
  const { strategy, Host, Box, modifiers, resolvedMode, isChristmasTheme, theme } = options;
  const sheen = resolveTabBarProgressiveSheenColors(theme, resolvedMode, isChristmasTheme);
  // Outer-to-inner order: size -> clip -> blur, BEFORE child layers so Compose blurs the
  // non-uniform frosted highlight bands into a smooth progressive vertical gradient.
  const blurModifiers = [
    modifiers.fillMaxSize(),
    modifiers.clip(modifiers.roundedCorner(24)),
    modifiers.blur(modifiers.verticalGradient([...strategy.stops]), 'rectangle', strategy.alpha),
  ];
  const accentBandModifiers = [
    modifiers.fillMaxWidth(),
    modifiers.fillMaxHeight(0.55),
    modifiers.background(sheen.accentGlow),
  ];
  const topHighlightModifiers = [
    modifiers.fillMaxWidth(),
    modifiers.fillMaxHeight(0.28),
    modifiers.background(sheen.topHighlight),
  ];

  return (
    <View
      pointerEvents="none"
      testID="floating-tab-bar-progressive-blur"
      style={StyleSheet.absoluteFill}
    >
      <Host style={StyleSheet.absoluteFill} colorScheme={resolvedMode} pointerEvents="none">
        <Box modifiers={blurModifiers}>
          <Box modifiers={accentBandModifiers} />
          <Box modifiers={topHighlightModifiers} />
        </Box>
      </Host>
    </View>
  );
}

function renderTabBarSurface(options: {
  strategy: ProgressiveBlurStrategy;
  ui: AndroidComposeUiBundle | null;
  modifiers: AndroidComposeModifiersBundle | null;
  resolvedMode: 'dark' | 'light';
  isChristmasTheme: boolean;
  theme: ThemeColors;
  barStyle: StyleProp<ViewStyle>;
  children: ReactNode;
}) {
  const { strategy, ui, modifiers, resolvedMode, isChristmasTheme, theme, barStyle, children } =
    options;

  if (strategy.mode === 'solid-fallback') {
    return (
      <View testID="floating-tab-bar-solid-surface" style={barStyle} accessibilityRole="tablist">
        {children}
      </View>
    );
  }

  const progressiveDeps = pickProgressiveBlurDeps(strategy, ui, modifiers);
  const progressiveOverlay = progressiveDeps
    ? renderProgressiveBlurOverlay({
        ...progressiveDeps,
        resolvedMode,
        isChristmasTheme,
        theme,
      })
    : null;

  return (
    <BlurView
      testID={progressiveOverlay ? 'floating-tab-bar-progressive-surface' : undefined}
      intensity={resolveFallbackIntensity(strategy, isChristmasTheme)}
      tint={resolvedMode === 'light' ? 'light' : 'dark'}
      style={barStyle}
      accessibilityRole="tablist"
    >
      {progressiveOverlay}
      {children}
    </BlurView>
  );
}

function renderTabItemButton(options: {
  id: TabType;
  label: string;
  Icon: LucideIcon;
  isActive: boolean;
  showBadge: boolean;
  theme: ThemeColors;
  onPress: (tab: TabType) => void;
}) {
  const { id, label, Icon, isActive, showBadge, theme, onPress } = options;
  const tint = isActive ? theme.accent : theme.textMuted;
  return (
    <TouchableOpacity
      key={id}
      activeOpacity={0.7}
      accessibilityRole="tab"
      accessibilityLabel={showBadge ? `${label}, update available` : label}
      accessibilityState={{ selected: isActive }}
      style={[
        styles.tabItem,
        isActive && [styles.activeTabItem, { backgroundColor: theme.accentLight }],
      ]}
      onPress={() => onPress(id)}
    >
      <View style={styles.iconWrap}>
        <Icon size={20} color={tint} strokeWidth={isActive ? 2.5 : 1.8} />
        {showBadge ? (
          <View
            testID="settings-tab-update-badge"
            style={[styles.badgeDot, { backgroundColor: theme.accent, borderColor: theme.surface }]}
          />
        ) : null}
      </View>
      <Text
        style={[styles.tabLabel, { color: tint }, isActive && styles.activeTabLabel]}
        maxFontSizeMultiplier={1.2}
        allowFontScaling
      >
        {label}
      </Text>
    </TouchableOpacity>
  );
}

function renderTabItems(options: {
  activeTab: TabType;
  settingsBadge: boolean;
  isChristmasTheme: boolean;
  theme: ThemeColors;
  onPress: (tab: TabType) => void;
}) {
  const { activeTab, settingsBadge, isChristmasTheme, theme, onPress } = options;
  return (
    <>
      {isChristmasTheme ? <ChristmasFrostTrim /> : null}
      {TAB_ITEMS.map(({ id, label, Icon }) =>
        renderTabItemButton({
          id,
          label,
          Icon,
          isActive: activeTab === id,
          showBadge: id === 'settings' && settingsBadge,
          theme,
          onPress,
        }),
      )}
    </>
  );
}

export const FloatingTabBar: React.FC<FloatingTabBarProps> = ({
  activeTab,
  onTabChange,
  settingsBadge = false,
  composeUiOverride,
  composeModifiersOverride,
}) => {
  const insets = useSafeAreaInsets();
  const [barWidth, setBarWidth] = useState(380);
  const {
    theme,
    resolvedMode,
    hapticsEnabled,
    isChristmasTheme,
    festiveAnimationsActive,
    isAppActive,
    taskCompletedSeq,
    reduceMotionEnabled,
    reduceTransparencyEnabled,
  } = useTheme();

  const strategy = resolveFloatingTabBarBlurStrategy({
    platformOS: Platform.OS,
    platformVersion: Platform.Version,
    reduceMotionEnabled,
    lowTransparency: reduceTransparencyEnabled,
    isChristmasTheme,
  });
  const composeDeps = resolveTabBarComposeDeps(
    strategy,
    composeUiOverride,
    composeModifiersOverride,
  );

  const handlePress = (tab: TabType) => {
    if (hapticsEnabled && Platform.OS !== 'web') {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    }
    onTabChange(tab);
  };

  const barStyle = [
    styles.floatingBar,
    {
      backgroundColor: resolveBarBackgroundColor(strategy, theme),
      borderColor: theme.tabBarBorder,
      shadowColor: theme.shadowColor,
    },
    isChristmasTheme && styles.christmasFloatingBar,
  ];

  const surface = renderTabBarSurface({
    strategy,
    ui: composeDeps.ui,
    modifiers: composeDeps.modifiers,
    resolvedMode,
    isChristmasTheme,
    theme,
    barStyle,
    children: renderTabItems({
      activeTab,
      settingsBadge,
      isChristmasTheme,
      theme,
      onPress: handlePress,
    }),
  });

  return (
    <View
      style={[
        styles.outerContainer,
        {
          paddingBottom: Math.max(insets.bottom, 12),
          paddingLeft: Math.max(insets.left, 16),
          paddingRight: Math.max(insets.right, 16),
        },
      ]}
    >
      <View
        style={styles.barWrap}
        onLayout={(e) => {
          const width = Math.round(e.nativeEvent.layout.width);
          if (width > 0 && width !== barWidth) {
            setBarWidth(width);
          }
        }}
      >
        {isChristmasTheme ? (
          <>
            <ChristmasSleighGlide
              active={festiveAnimationsActive}
              paused={!isAppActive}
              trackWidth={barWidth}
            />
            <ChristmasSnowman bounceSeq={taskCompletedSeq ?? 0} animate={festiveAnimationsActive} />
          </>
        ) : null}
        {surface}
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  outerContainer: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    alignItems: 'center',
    zIndex: 100,
  },
  barWrap: {
    width: '100%',
    maxWidth: 440,
    position: 'relative',
  },
  floatingBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
    width: '100%',
    borderRadius: 24,
    borderWidth: 1,
    paddingVertical: 8,
    paddingHorizontal: 8,
    overflow: 'hidden',
    elevation: 8,
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.15,
    shadowRadius: 16,
  },
  christmasFloatingBar: {
    borderWidth: 1.25,
    shadowOpacity: 0.28,
  },
  tabItem: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 8,
    minHeight: MIN_TOUCH_TARGET,
    borderRadius: 16,
    gap: 4,
  },
  iconWrap: {
    position: 'relative',
  },
  badgeDot: {
    position: 'absolute',
    top: -2,
    right: -4,
    width: 9,
    height: 9,
    borderRadius: 4.5,
    borderWidth: 1.5,
  },
  activeTabItem: {
    borderRadius: 16,
  },
  tabLabel: {
    fontSize: typography.xs,
    fontWeight: '500',
  },
  activeTabLabel: {
    fontWeight: '700',
  },
});
