import React, { useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, Platform } from 'react-native';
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
import { typography, MIN_TOUCH_TARGET } from '../theme/theme';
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
}

export const FloatingTabBar: React.FC<FloatingTabBarProps> = ({
  activeTab,
  onTabChange,
  settingsBadge = false,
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
  } = useTheme();

  const handlePress = (tab: TabType) => {
    if (tab !== activeTab) {
      if (hapticsEnabled && Platform.OS !== 'web') {
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
      }
      onTabChange(tab);
    }
  };

  const tabs: { id: TabType; label: string; Icon: LucideIcon }[] = [
    { id: 'tasks', label: 'Tasks', Icon: CheckSquare },
    { id: 'calendar', label: 'Calendar', Icon: CalendarIcon },
    { id: 'lists', label: 'Lists', Icon: FolderKanban },
    { id: 'settings', label: 'Settings', Icon: SettingsIcon },
  ];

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
              active={Boolean(festiveAnimationsActive)}
              paused={!isAppActive}
              trackWidth={barWidth}
            />
            <ChristmasSnowman
              bounceSeq={taskCompletedSeq ?? 0}
              animate={Boolean(festiveAnimationsActive)}
            />
          </>
        ) : null}
        <BlurView
          intensity={
            isChristmasTheme ? (Platform.OS === 'ios' ? 80 : 95) : Platform.OS === 'ios' ? 75 : 90
          }
          tint={resolvedMode === 'light' ? 'light' : 'dark'}
          style={[
            styles.floatingBar,
            {
              backgroundColor: theme.tabBarBg,
              borderColor: theme.tabBarBorder,
              shadowColor: theme.shadowColor,
            },
            isChristmasTheme && styles.christmasFloatingBar,
          ]}
          accessibilityRole="tablist"
        >
          {isChristmasTheme ? <ChristmasFrostTrim /> : null}
          {tabs.map(({ id, label, Icon }) => {
            const isActive = activeTab === id;
            const showBadge = id === 'settings' && settingsBadge;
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
                onPress={() => handlePress(id)}
              >
                <View style={styles.iconWrap}>
                  <Icon
                    size={20}
                    color={isActive ? theme.accent : theme.textMuted}
                    strokeWidth={isActive ? 2.5 : 1.8}
                  />
                  {showBadge ? (
                    <View
                      testID="settings-tab-update-badge"
                      style={[
                        styles.badgeDot,
                        {
                          backgroundColor: theme.accent,
                          borderColor: theme.surface,
                        },
                      ]}
                    />
                  ) : null}
                </View>
                <Text
                  style={[
                    styles.tabLabel,
                    { color: isActive ? theme.accent : theme.textMuted },
                    isActive && styles.activeTabLabel,
                  ]}
                  maxFontSizeMultiplier={1.2}
                  allowFontScaling
                >
                  {label}
                </Text>
              </TouchableOpacity>
            );
          })}
        </BlurView>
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
