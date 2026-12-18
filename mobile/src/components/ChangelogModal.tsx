import React from "react";
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ScrollView,
  useWindowDimensions,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { X, Sparkles, Snowflake } from "lucide-react-native";
import { useTheme } from "../context/ThemeContext";
import { MOBILE_VERSION, MOBILE_CHANGELOG } from "../constants/changelog";
import { sortChangelogItems, type ReleaseNote } from "../shared/changelog";
import { typography, spacing, MIN_TOUCH_TARGET } from "../theme/theme";
import { MobileModal } from "./MobileModal";
import {
  getCenteredModalLayout,
  type CenteredModalLayout,
  type CenteredModalLayoutInput,
} from "../utils/centeredModalLayout";

export type ChangelogModalLayoutInput = CenteredModalLayoutInput;
export type ChangelogModalLayout = CenteredModalLayout;

/**
 * Computes symmetric vertical sizing for the centered What's New modal within the
 * safe-area viewport (respecting status bar and Android gesture / 3-button nav bar).
 */
export const getChangelogModalLayout = getCenteredModalLayout;

interface ChangelogModalProps {
  visible: boolean;
  onClose: () => void;
  onDismiss?: () => void;
  releases?: readonly ReleaseNote[];
}

export const ChangelogModal: React.FC<ChangelogModalProps> = ({
  visible,
  onClose,
  onDismiss,
  releases = MOBILE_CHANGELOG,
}) => {
  const { theme, isChristmasTheme, setThemeMode } = useTheme();
  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();
  const layout = getChangelogModalLayout({
    windowHeight,
    insetTop: insets.top,
    insetBottom: insets.bottom,
  });

  return (
    <MobileModal
      visible={visible}
      onRequestClose={onClose}
      onDismiss={onDismiss}
      presentation="center"
      overlayColor="rgba(15, 23, 42, 0.75)"
      statusBarTranslucent
      contentStyle={[
        styles.centerContent,
        {
          maxHeight: layout.maxHeight,
          marginTop: layout.marginTop,
          marginBottom: layout.marginBottom,
        },
      ]}
    >
      <View
        style={[
          styles.modalCard,
          {
            backgroundColor: theme.cardBg,
            borderColor: theme.cardBorder,
            maxHeight: layout.maxHeight,
          },
        ]}
      >
        <View style={[styles.header, { borderBottomColor: theme.cardBorder }]}>
          <View style={styles.headerLeft}>
            <View
              style={[
                styles.iconCircle,
                {
                  backgroundColor: theme.badgeSuccessBg,
                  borderColor: theme.badgeSuccessBorder,
                },
              ]}
            >
              <Sparkles size={18} color={theme.badgeSuccessFg} />
            </View>
            <View>
              <View style={styles.titleRow}>
                <Text style={[styles.title, { color: theme.textPrimary }]}>What&apos;s new?</Text>
                <View
                  style={[
                    styles.versionBadge,
                    {
                      backgroundColor: theme.badgeSuccessBg,
                      borderColor: theme.badgeSuccessBorder,
                    },
                  ]}
                >
                  <Text style={[styles.versionBadgeText, { color: theme.badgeSuccessFg }]}>
                    {MOBILE_VERSION}
                  </Text>
                </View>
              </View>
              <Text style={[styles.subtitle, { color: theme.textMuted }]}>
                Latest features, fixes & improvements
              </Text>
            </View>
          </View>

          <TouchableOpacity
            style={styles.closeBtn}
            onPress={onClose}
            hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
            accessibilityRole="button"
            accessibilityLabel="Close"
          >
            <X size={20} color={theme.textMuted} />
          </TouchableOpacity>
        </View>

        <ScrollView
          style={styles.scrollList}
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator
        >
          {releases.map((release) => {
            const isChristmasRelease = release.version === "v5.5.0";
            return (
              <View key={release.version} style={styles.releaseSection}>
                <View style={[styles.releaseHeader, { borderBottomColor: theme.inputBorder }]}>
                  {isChristmasRelease ? (
                    <Snowflake size={14} color="#7DD3FC" />
                  ) : null}
                  <Text style={[styles.releaseVersion, { color: theme.badgeSuccessFg }]}>
                    {release.version}
                  </Text>
                  {release.date && (
                    <Text style={[styles.releaseDate, { color: theme.textMuted }]}>{release.date}</Text>
                  )}
                </View>
                {isChristmasRelease ? (
                  <View
                    style={[
                      styles.christmasCtaCard,
                      {
                        backgroundColor: "rgba(18, 37, 51, 0.88)",
                        borderColor: "rgba(186, 230, 253, 0.25)",
                      },
                    ]}
                  >
                    <View style={styles.christmasCtaTextWrap}>
                      <View style={styles.christmasCtaTitleRow}>
                        <Snowflake size={15} color="#BAE6FD" />
                        <Text style={styles.christmasCtaTitle}>Winter Night Theme</Text>
                      </View>
                      <Text style={styles.christmasCtaSubtitle}>
                        Falling snow, frosted ice nav bar &amp; festive animations
                      </Text>
                    </View>
                    {isChristmasTheme ? (
                      <View
                        testID="changelog-christmas-active"
                        style={styles.christmasActiveBadge}
                      >
                        <Text style={styles.christmasActiveBadgeText}>
                          Christmas Theme Active
                        </Text>
                      </View>
                    ) : (
                      <TouchableOpacity
                        testID="changelog-enable-christmas"
                        style={styles.christmasEnableBtn}
                        onPress={() => setThemeMode?.("christmas")}
                        accessibilityRole="button"
                        accessibilityLabel="Enable Christmas Theme"
                      >
                        <Text style={styles.christmasEnableBtnText}>
                          Enable Christmas Theme
                        </Text>
                      </TouchableOpacity>
                    )}
                  </View>
                ) : null}
                <View style={styles.itemsList}>
                  {sortChangelogItems(release.changes).map((item, index) => {
                    const isNew = item.type === "NEW";
                    const isImpr = item.type === "IMPR";

                    const badgeBg = isNew
                      ? theme.badgeSuccessBg
                      : isImpr
                      ? theme.accentLight
                      : "rgba(217, 119, 6, 0.15)";

                    const badgeText = isNew
                      ? theme.badgeSuccessFg
                      : isImpr
                      ? theme.accent
                      : "#B45309";

                    const badgeBorder = isNew
                      ? theme.badgeSuccessBorder
                      : isImpr
                      ? theme.accent + "55"
                      : "rgba(180, 83, 9, 0.35)";

                    return (
                      <View key={index} style={styles.changeItemRow}>
                        <View
                          style={[styles.tagBadge, { backgroundColor: badgeBg, borderColor: badgeBorder }]}
                        >
                          <Text style={[styles.tagText, { color: badgeText }]}>{item.type}</Text>
                        </View>
                        <Text style={[styles.changeText, { color: theme.textPrimary }]}>{item.text}</Text>
                      </View>
                    );
                  })}
                </View>
              </View>
            );
          })}
        </ScrollView>

        <TouchableOpacity
          style={[styles.dismissBtn, { backgroundColor: theme.accent }]}
          onPress={onClose}
          accessibilityRole="button"
          accessibilityLabel="Got it"
        >
          <Text style={styles.dismissBtnText}>Got it!</Text>
        </TouchableOpacity>
      </View>
    </MobileModal>
  );
};

const styles = StyleSheet.create({
  centerContent: {
    maxWidth: 440,
  },
  modalCard: {
    width: "100%",
    flexShrink: 1,
    borderRadius: 24,
    borderWidth: 1,
    padding: spacing.lg,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.25,
    shadowRadius: 20,
    elevation: 8,
  },
  header: {
    flexShrink: 0,
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingBottom: 14,
    borderBottomWidth: 1,
  },
  headerLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    flex: 1,
  },
  iconCircle: {
    width: 36,
    height: 36,
    borderRadius: 12,
    borderWidth: 1,
    justifyContent: "center",
    alignItems: "center",
  },
  titleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    flexWrap: "wrap",
  },
  title: {
    fontSize: typography.lg,
    fontWeight: "800",
  },
  versionBadge: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 6,
    borderWidth: 1,
  },
  versionBadgeText: {
    fontSize: typography.xs,
    fontWeight: "800",
  },
  subtitle: {
    fontSize: typography.xs,
    marginTop: 2,
  },
  closeBtn: {
    width: MIN_TOUCH_TARGET,
    height: MIN_TOUCH_TARGET,
    alignItems: "center",
    justifyContent: "center",
  },
  scrollList: {
    flexShrink: 1,
    flexGrow: 0,
    marginVertical: 4,
  },
  scrollContent: {
    paddingVertical: 12,
  },
  releaseSection: {
    marginBottom: 16,
  },
  releaseHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    borderBottomWidth: 1,
    paddingBottom: 4,
    marginBottom: 10,
  },
  releaseVersion: {
    fontSize: typography.sm,
    fontWeight: "800",
  },
  releaseDate: {
    fontSize: typography.xs,
  },
  itemsList: {
    gap: 10,
  },
  changeItemRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 10,
  },
  tagBadge: {
    width: 48,
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 3,
    borderRadius: 6,
    borderWidth: 1,
    marginTop: 1,
  },
  tagText: {
    fontSize: typography.xs,
    fontWeight: "800",
    letterSpacing: 0.5,
    textAlign: "center",
  },
  changeText: {
    flex: 1,
    fontSize: typography.sm,
    lineHeight: 18,
  },
  dismissBtn: {
    flexShrink: 0,
    borderRadius: 14,
    paddingVertical: 14,
    alignItems: "center",
    marginTop: 12,
    minHeight: MIN_TOUCH_TARGET,
    justifyContent: "center",
  },
  dismissBtnText: {
    color: "#FFFFFF",
    fontSize: typography.sm,
    fontWeight: "800",
  },
  christmasCtaCard: {
    borderRadius: 14,
    borderWidth: 1,
    padding: 12,
    marginBottom: 12,
    gap: 10,
  },
  christmasCtaTextWrap: {
    gap: 2,
  },
  christmasCtaTitleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  christmasCtaTitle: {
    color: "#F8FAFC",
    fontSize: typography.sm,
    fontWeight: "800",
  },
  christmasCtaSubtitle: {
    color: "#CBD5E1",
    fontSize: typography.xs,
  },
  christmasEnableBtn: {
    backgroundColor: "#E11D48",
    borderRadius: 10,
    paddingVertical: 10,
    paddingHorizontal: 14,
    alignItems: "center",
    justifyContent: "center",
    minHeight: MIN_TOUCH_TARGET,
  },
  christmasEnableBtnText: {
    color: "#FFFFFF",
    fontSize: typography.xs,
    fontWeight: "800",
  },
  christmasActiveBadge: {
    backgroundColor: "rgba(22, 163, 74, 0.2)",
    borderColor: "rgba(22, 163, 74, 0.45)",
    borderWidth: 1,
    borderRadius: 10,
    paddingVertical: 8,
    paddingHorizontal: 12,
    alignItems: "center",
    justifyContent: "center",
  },
  christmasActiveBadgeText: {
    color: "#4ADE80",
    fontSize: typography.xs,
    fontWeight: "800",
  },
});
