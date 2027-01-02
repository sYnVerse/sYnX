import React, { useState } from 'react';
import { View, Text, TouchableOpacity, ActivityIndicator, Linking, Platform } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  Copy,
  ExternalLink,
  RefreshCw,
  RotateCcw,
  Sparkles,
} from 'lucide-react-native';
import { useTheme } from '../../context/ThemeContext';
import { useToast } from '../../context/ToastContext';
import {
  checkForUpdate,
  formatShortId,
  readUpdateLogDiagnostics,
  type UpdateState,
} from '../../services/updates';
import {
  refreshWidgetsWithDiagnostics,
  type WidgetDiagnosticsReport,
} from '../../services/widgetSync';
import { MOBILE_APP_VERSION, MOBILE_VERSION } from '../../constants/changelog';
import { ChangelogModal } from '../ChangelogModal';
import { WelcomeTutorialModal } from '../WelcomeTutorialModal';
import { typography, spacing, MIN_TOUCH_TARGET } from '../../theme/theme';
import { getErrorMessage } from '../../utils/feedback';
import { copyToClipboard, formatAppDiagnostics, getDeviceDiagnostics } from '../../utils/clipboard';
import { settingsStyles as styles } from './settingsStyles';

export interface AboutSettingsSectionProps {
  updateState: UpdateState;
  reloadingUpdate: boolean;
  onApplyUpdate: () => void;
  triggerImpact: () => void;
}

export const AboutSettingsSection: React.FC<AboutSettingsSectionProps> = ({
  updateState,
  reloadingUpdate,
  onApplyUpdate,
  triggerImpact,
}) => {
  const queryClient = useQueryClient();
  const { theme, hapticsEnabled } = useTheme();
  const { showError, showSuccess } = useToast();
  const [showChangelog, setShowChangelog] = useState(false);
  /** Reopens the welcome tour on demand; does not touch What's New or soft-ask state. */
  const [showWelcomeTour, setShowWelcomeTour] = useState(false);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [refreshingWidgets, setRefreshingWidgets] = useState(false);
  const [widgetDiagnostics, setWidgetDiagnostics] = useState<WidgetDiagnosticsReport | null>(null);

  const handleRefreshWidgets = async () => {
    if (refreshingWidgets) return;
    triggerImpact();
    setRefreshingWidgets(true);
    try {
      const report = await refreshWidgetsWithDiagnostics(queryClient, {
        device: getDeviceDiagnostics(),
      });
      setWidgetDiagnostics(report);
      const hasErrors = Boolean(
        report.drainError ||
        report.syncError ||
        Object.values(report.widgets).some((w) => w.error || !w.snapshotReadable),
      );
      if (hasErrors) {
        showError('Widgets refreshed with warnings. Review diagnostics below.');
      } else {
        showSuccess('Home screen widgets refreshed.');
      }
    } catch (e: unknown) {
      showError(getErrorMessage(e, 'Failed to refresh widgets'));
    } finally {
      setRefreshingWidgets(false);
    }
  };

  const handleCheckForUpdates = async () => {
    if (checkingUpdate || updateState.isChecking || updateState.isDownloading) return;
    triggerImpact();
    setCheckingUpdate(true);
    try {
      const result = await checkForUpdate({ manual: true });
      if (result.hasUpdate) {
        showSuccess(
          result.isRollBack
            ? 'Rollback downloaded! Restart to apply.'
            : 'Update downloaded! Restart to apply.',
        );
      } else if (result.isNativeUpdateRequired) {
        if (result.isNativeUpdateBlocking === false) {
          const versionLabel = result.nativeLatestVersion
            ? `v${result.nativeLatestVersion.replace(/^v/i, '')}`
            : null;
          showSuccess(
            versionLabel
              ? `sYnX ${versionLabel} is available — tap Install Native Update.`
              : 'A newer native build of sYnX is available — tap Install Native Update.',
          );
        } else {
          showError(
            result.nativeUpdateMessage ||
              'Native app update required: Over-The-Air updates are no longer supported on this build.',
          );
        }
      } else if (result.error) {
        showError(result.error);
      } else {
        showSuccess('sYnX is up to date.');
      }
    } catch (e: unknown) {
      showError(getErrorMessage(e, 'Check failed'));
    } finally {
      setCheckingUpdate(false);
    }
  };

  return (
    <>
      <View style={styles.sectionHeader}>
        <Sparkles size={16} color={theme.accent} />
        <Text style={[styles.sectionTitle, { color: theme.textPrimary }]}>
          About & Release Notes
        </Text>
      </View>

      <View style={[styles.card, { backgroundColor: theme.cardBg, borderColor: theme.cardBorder }]}>
        <TouchableOpacity
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            paddingVertical: 4,
            minHeight: MIN_TOUCH_TARGET,
          }}
          onPress={() => {
            triggerImpact();
            setShowChangelog(true);
          }}
          accessibilityRole="button"
          accessibilityLabel="View what's new"
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <View
              style={{
                backgroundColor: theme.badgeSuccessBg,
                borderWidth: 1,
                borderColor: theme.badgeSuccessBorder,
                paddingHorizontal: 8,
                paddingVertical: 3,
                borderRadius: 6,
              }}
            >
              <Text
                style={{ color: theme.badgeSuccessFg, fontSize: typography.xs, fontWeight: '800' }}
              >
                {MOBILE_VERSION}
              </Text>
            </View>
            <Text style={[styles.label, { color: theme.textPrimary, fontWeight: '700' }]}>
              What&apos;s new? / Version Log
            </Text>
          </View>
          <Text style={{ color: theme.accent, fontSize: typography.sm, fontWeight: '700' }}>
            View
          </Text>
        </TouchableOpacity>

        <View style={[styles.aboutDivider, { backgroundColor: theme.cardBorder }]} />

        <TouchableOpacity
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            paddingVertical: 4,
            minHeight: MIN_TOUCH_TARGET,
          }}
          onPress={() => {
            triggerImpact();
            setShowWelcomeTour(true);
          }}
          accessibilityRole="button"
          accessibilityLabel="Open welcome tour"
        >
          <Text style={[styles.label, { color: theme.textPrimary, fontWeight: '700' }]}>
            Welcome tour
          </Text>
          <Text style={{ color: theme.accent, fontSize: typography.sm, fontWeight: '700' }}>
            View
          </Text>
        </TouchableOpacity>

        <View style={[styles.aboutDivider, { backgroundColor: theme.cardBorder }]} />

        {updateState.isEmergencyLaunch && (
          <View
            style={[
              styles.emergencyBanner,
              {
                backgroundColor: 'rgba(239, 68, 68, 0.12)',
                borderColor: 'rgba(239, 68, 68, 0.35)',
              },
            ]}
          >
            <AlertTriangle size={16} color={theme.danger} />
            <Text style={[styles.emergencyBannerText, { color: theme.danger }]}>
              Safe Mode: Embedded build loaded after launch crash
            </Text>
          </View>
        )}

        {updateState.nativeUpdate.isUpdateRequired && (
          <View
            style={[
              styles.emergencyBanner,
              {
                backgroundColor: 'rgba(217, 119, 6, 0.12)',
                borderColor: 'rgba(217, 119, 6, 0.35)',
              },
            ]}
          >
            <AlertTriangle size={16} color="#d97706" />
            <Text style={[styles.emergencyBannerText, { color: '#d97706' }]}>
              {updateState.nativeUpdate.message ||
                'Native update required: Over-The-Air updates are no longer supported on this build.'}
            </Text>
          </View>
        )}

        <View
          style={[
            styles.diagContainer,
            { backgroundColor: theme.inputBg, borderColor: theme.inputBorder },
          ]}
        >
          <View style={styles.diagRow}>
            <Text style={[styles.diagLabel, { color: theme.textMuted }]}>Native Binary</Text>
            <Text
              style={[
                styles.diagValue,
                {
                  color: updateState.nativeUpdate.isUpdateRequired ? '#d97706' : theme.textPrimary,
                },
              ]}
            >
              {updateState.nativeAppVersion || MOBILE_APP_VERSION}
              {updateState.nativeBuildVersion ? ` (${updateState.nativeBuildVersion})` : ''}
              {updateState.nativeUpdate.isUpdateRequired ? ' (Outdated)' : ''}
            </Text>
          </View>
          <View style={styles.diagRow}>
            <Text style={[styles.diagLabel, { color: theme.textMuted }]}>Release Channel</Text>
            <Text style={[styles.diagValue, { color: theme.textPrimary }]}>
              {updateState.channel ?? 'embedded'}
            </Text>
          </View>
          <View style={styles.diagRow}>
            <Text style={[styles.diagLabel, { color: theme.textMuted }]}>Runtime Fingerprint</Text>
            <Text
              style={[
                styles.diagValue,
                {
                  color:
                    updateState.nativeUpdate.reason === 'runtime_mismatch'
                      ? '#d97706'
                      : theme.textPrimary,
                },
              ]}
            >
              {formatShortId(updateState.runtimeVersion, 'embedded')}
              {updateState.nativeUpdate.reason === 'runtime_mismatch' ? ' (OTA unsupported)' : ''}
            </Text>
          </View>
          <View style={styles.diagRow}>
            <Text style={[styles.diagLabel, { color: theme.textMuted }]}>Active Update</Text>
            <Text style={[styles.diagValue, { color: theme.textPrimary }]}>
              {updateState.isEmbeddedLaunch
                ? 'Embedded Bundle'
                : `OTA: ${formatShortId(updateState.updateId, 'Unknown')}`}
            </Text>
          </View>
        </View>

        <TouchableOpacity
          style={[
            styles.updateActionBtn,
            {
              backgroundColor: theme.inputBg,
              borderColor: theme.inputBorder,
              borderWidth: 1,
              marginBottom: spacing.sm,
            },
          ]}
          onPress={() => {
            void (async () => {
              const updateLogs = await readUpdateLogDiagnostics();
              const diagText = formatAppDiagnostics({
                appVersion: MOBILE_APP_VERSION,
                nativeAppVersion: updateState.nativeAppVersion,
                nativeBuildVersion: updateState.nativeBuildVersion,
                channel: updateState.channel,
                runtimeVersion: updateState.runtimeVersion,
                isEmbeddedLaunch: updateState.isEmbeddedLaunch,
                updateId: updateState.updateId,
                isEmergencyLaunch: updateState.isEmergencyLaunch,
                device: getDeviceDiagnostics(),
                updateLogs,
              });
              await copyToClipboard(diagText, {
                label: 'Diagnostics',
                hapticsEnabled,
                showSuccess,
                showError,
              });
            })();
          }}
          accessibilityRole="button"
          accessibilityLabel="Copy diagnostics"
        >
          <Copy size={15} color={theme.textSecondary} />
          <Text style={[styles.updateActionBtnText, { color: theme.textPrimary }]}>
            Copy Diagnostics
          </Text>
        </TouchableOpacity>

        {updateState.nativeUpdate.isUpdateRequired && (
          <TouchableOpacity
            style={[
              styles.updateActionBtn,
              {
                backgroundColor: '#d97706',
                marginBottom: spacing.sm,
              },
            ]}
            onPress={() => {
              triggerImpact();
              const url =
                updateState.nativeUpdate.downloadUrl ||
                'https://synx.christran.io/download/android';
              Linking.openURL(url).catch((err) => {
                console.warn('[updates] Could not open download URL:', err);
              });
            }}
            accessibilityRole="button"
            accessibilityLabel="Install native update"
          >
            <ExternalLink size={16} color="#FFFFFF" />
            <Text style={[styles.updateActionBtnText, { color: '#FFFFFF' }]}>
              Install Native Update
            </Text>
          </TouchableOpacity>
        )}

        {updateState.isUpdatePending ? (
          <TouchableOpacity
            style={[
              styles.updateActionBtn,
              {
                backgroundColor: updateState.isRollBackToEmbedded ? '#d97706' : theme.accent,
              },
            ]}
            onPress={onApplyUpdate}
            disabled={reloadingUpdate}
            accessibilityRole="button"
            accessibilityLabel={
              updateState.isRollBackToEmbedded
                ? 'Rollback ready. Restart sYnX to apply.'
                : 'Update ready. Restart sYnX to apply.'
            }
          >
            {reloadingUpdate ? (
              <ActivityIndicator size="small" color="#FFFFFF" />
            ) : (
              <RotateCcw size={16} color="#FFFFFF" />
            )}
            <Text style={[styles.updateActionBtnText, { color: '#FFFFFF' }]}>
              {updateState.isRollBackToEmbedded
                ? 'Restart to Apply Rollback'
                : 'Restart to Apply Update'}
            </Text>
          </TouchableOpacity>
        ) : (
          <TouchableOpacity
            style={[
              styles.updateActionBtn,
              {
                backgroundColor: theme.inputBg,
                borderColor: theme.inputBorder,
                borderWidth: 1,
              },
            ]}
            onPress={handleCheckForUpdates}
            disabled={checkingUpdate || updateState.isChecking || updateState.isDownloading}
            accessibilityRole="button"
            accessibilityLabel="Check for updates"
          >
            {checkingUpdate || updateState.isChecking || updateState.isDownloading ? (
              <ActivityIndicator size="small" color={theme.accent} />
            ) : (
              <RefreshCw size={15} color={theme.accent} />
            )}
            <Text style={[styles.updateActionBtnText, { color: theme.accent }]}>
              {updateState.isDownloading
                ? 'Downloading update...'
                : checkingUpdate || updateState.isChecking
                  ? 'Checking for updates...'
                  : 'Check for Updates'}
            </Text>
          </TouchableOpacity>
        )}

        {Platform.OS === 'android' && (
          <>
            <View style={[styles.aboutDivider, { backgroundColor: theme.cardBorder }]} />

            <TouchableOpacity
              style={[
                styles.updateActionBtn,
                {
                  backgroundColor: theme.inputBg,
                  borderColor: theme.inputBorder,
                  borderWidth: 1,
                },
              ]}
              onPress={() => {
                void handleRefreshWidgets();
              }}
              disabled={refreshingWidgets}
              accessibilityRole="button"
              accessibilityLabel="Refresh Home Screen Widgets"
            >
              {refreshingWidgets ? (
                <ActivityIndicator size="small" color={theme.accent} />
              ) : (
                <RefreshCw size={15} color={theme.accent} />
              )}
              <Text style={[styles.updateActionBtnText, { color: theme.accent }]}>
                {refreshingWidgets ? 'Refreshing widgets...' : 'Refresh Home Screen Widgets'}
              </Text>
            </TouchableOpacity>

            {widgetDiagnostics && (
              <View
                style={[
                  styles.diagContainer,
                  {
                    backgroundColor: theme.inputBg,
                    borderColor: theme.inputBorder,
                    marginTop: spacing.sm,
                    marginBottom: 0,
                  },
                ]}
              >
                <Text
                  selectable
                  style={[styles.diagLabel, { color: theme.textSecondary, lineHeight: 17 }]}
                >
                  {widgetDiagnostics.summary}
                </Text>
                <TouchableOpacity
                  style={[
                    styles.updateActionBtn,
                    {
                      backgroundColor: theme.cardBg,
                      borderColor: theme.inputBorder,
                      borderWidth: 1,
                      marginTop: spacing.xs,
                    },
                  ]}
                  onPress={() => {
                    void copyToClipboard(widgetDiagnostics.summary, {
                      label: 'Widget diagnostics',
                      hapticsEnabled,
                      showSuccess,
                      showError,
                    });
                  }}
                  accessibilityRole="button"
                  accessibilityLabel="Copy widget diagnostics"
                >
                  <Copy size={15} color={theme.textSecondary} />
                  <Text style={[styles.updateActionBtnText, { color: theme.textPrimary }]}>
                    Copy Diagnostics
                  </Text>
                </TouchableOpacity>
              </View>
            )}
          </>
        )}
      </View>

      <ChangelogModal visible={showChangelog} onClose={() => setShowChangelog(false)} />
      <WelcomeTutorialModal
        visible={showWelcomeTour}
        onComplete={() => setShowWelcomeTour(false)}
      />
    </>
  );
};
