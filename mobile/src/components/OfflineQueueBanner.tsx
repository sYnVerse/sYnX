import React from "react";
import {
  ActivityIndicator,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import { AlertCircle, CloudOff, RefreshCw } from "lucide-react-native";
import { useTheme } from "../context/ThemeContext";
import { useOfflineQueueStatus } from "../hooks/useOfflineQueueStatus";
import { spacing, typography } from "../theme/theme";
import { triggerImpactHaptic } from "../utils/feedback";

export interface OfflineQueueBannerProps {
  style?: StyleProp<ViewStyle>;
}

export const OfflineQueueBanner: React.FC<OfflineQueueBannerProps> = ({ style }) => {
  const { theme, hapticsEnabled } = useTheme();
  const { isOnline, pendingCount, hasReplayError, isDraining, bannerText, retrySync } =
    useOfflineQueueStatus();

  if (!bannerText) {
    return null;
  }

  const canRetry = isOnline && !isDraining && pendingCount > 0;
  const borderColor = hasReplayError ? theme.danger : theme.cardBorder;
  const textColor = hasReplayError ? theme.danger : theme.textSecondary;

  const content = (
    <View style={styles.row}>
      {isDraining ? (
        <ActivityIndicator size="small" color={theme.accent} />
      ) : hasReplayError ? (
        <AlertCircle size={15} color={theme.danger} />
      ) : !isOnline ? (
        <CloudOff size={15} color={theme.textSecondary} />
      ) : (
        <RefreshCw size={15} color={theme.accent} />
      )}
      <Text
        style={[styles.text, { color: textColor }]}
        numberOfLines={1}
        maxFontSizeMultiplier={1.25}
      >
        {bannerText}
      </Text>
      {canRetry ? (
        <View style={[styles.retryPill, { borderColor }]}>
          <Text style={[styles.retryText, { color: hasReplayError ? theme.danger : theme.accent }]}>
            Retry
          </Text>
        </View>
      ) : null}
    </View>
  );

  if (canRetry) {
    return (
      <TouchableOpacity
        style={[
          styles.banner,
          { backgroundColor: theme.cardBg, borderColor },
          style,
        ]}
        onPress={() => {
          triggerImpactHaptic(hapticsEnabled);
          void retrySync();
        }}
        accessibilityRole="button"
        accessibilityLabel={bannerText}
        accessibilityLiveRegion="polite"
        testID="offline-queue-banner"
      >
        {content}
      </TouchableOpacity>
    );
  }

  return (
    <View
      style={[
        styles.banner,
        { backgroundColor: theme.cardBg, borderColor },
        style,
      ]}
      accessibilityRole="summary"
      accessibilityLiveRegion="polite"
      testID="offline-queue-banner"
    >
      {content}
    </View>
  );
};

const styles = StyleSheet.create({
  banner: {
    marginHorizontal: spacing.md,
    marginBottom: spacing.xs,
    paddingHorizontal: spacing.sm,
    paddingVertical: 8,
    borderRadius: 12,
    borderWidth: 1,
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  text: {
    flex: 1,
    fontSize: typography.xs,
    fontWeight: "600",
  },
  retryPill: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
    borderWidth: 1,
  },
  retryText: {
    fontSize: typography.xs,
    fontWeight: "700",
  },
});
