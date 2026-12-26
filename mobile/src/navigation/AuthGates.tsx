import React, { useState } from "react";
import {
  ActivityIndicator,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { WelcomeTutorialModal } from "../components/WelcomeTutorialModal";
import { DEV_TEST_AUTH_ENABLED } from "../api/devTestAuth";
import { useTheme } from "../context/ThemeContext";
import { confirmSignOutWithDraftWarning } from "../services/signOutConfirmation";
import { MAX_MOBILE_ACCOUNTS } from "../shared/mobile-session";
import { typography } from "../theme/theme";

export interface AccountSummary {
  userId: string;
  email: string;
  displayName?: string | null;
}

export const LoadingGate: React.FC<{ label?: string }> = ({
  label = "Loading sYnX...",
}) => {
  const { theme } = useTheme();
  return (
    <View style={[styles.centered, { backgroundColor: theme.bg }]}>
      <ActivityIndicator color={theme.accent} size="large" />
      <Text style={[styles.loadingText, { color: theme.textMuted, marginTop: 12 }]}>
        {label}
      </Text>
    </View>
  );
};

export interface ListErrorGateProps {
  message: string;
  onRetry: () => void;
}

export const ListErrorGate: React.FC<ListErrorGateProps> = ({
  message,
  onRetry,
}) => {
  const { theme } = useTheme();
  return (
    <View style={[styles.centered, { backgroundColor: theme.bg }]}>
      <Text style={[styles.subtitle, { color: theme.textMuted }]}>{message}</Text>
      <TouchableOpacity
        style={[styles.loginBtn, { backgroundColor: theme.accent }]}
        onPress={onRetry}
      >
        <Text style={styles.loginBtnText}>Retry</Text>
      </TouchableOpacity>
    </View>
  );
};

export interface AccountSelectionGateProps {
  accounts: readonly AccountSummary[];
  onSwitchAccount: (userId: string) => Promise<{ ok: true } | { ok: false; message: string }>;
  onAddAccount: () => void;
  onAddTestAccount: () => Promise<void>;
  onLogoutAll: () => void;
  onError: (message: string) => void;
}

interface AccountCardProps {
  account: AccountSummary;
  isSwitching: boolean;
  disabled: boolean;
  onPress: () => void;
}

const AccountCard: React.FC<AccountCardProps> = ({
  account,
  isSwitching,
  disabled,
  onPress,
}) => {
  const { theme } = useTheme();
  return (
    <TouchableOpacity
      testID={`select-account-btn-${account.userId}`}
      disabled={disabled}
      style={[
        styles.accountSelectCard,
        { backgroundColor: theme.cardBg, borderColor: theme.cardBorder },
      ]}
      onPress={onPress}
      accessibilityRole="button"
    >
      <View style={styles.accountSelectInfo}>
        <Text
          style={[styles.accountSelectName, { color: theme.textPrimary }]}
          numberOfLines={1}
        >
          {account.displayName?.trim() || account.email}
        </Text>
        <Text
          style={[styles.accountSelectEmail, { color: theme.textMuted }]}
          numberOfLines={1}
        >
          {account.email}
        </Text>
      </View>
      {isSwitching ? (
        <ActivityIndicator size="small" color={theme.accent} />
      ) : (
        <Text style={[styles.accountSelectAction, { color: theme.accent }]}>
          Continue
        </Text>
      )}
    </TouchableOpacity>
  );
};

interface AddAccountActionsProps {
  canAddMore: boolean;
  onAddAccount: () => void;
  onAddTestAccount: () => Promise<void>;
}

const AddAccountActions: React.FC<AddAccountActionsProps> = ({
  canAddMore,
  onAddAccount,
  onAddTestAccount,
}) => {
  const { theme } = useTheme();
  if (!canAddMore) return null;

  return (
    <>
      <TouchableOpacity
        testID="select-add-account-btn"
        style={[
          styles.testLoginBtn,
          styles.fullWidthBtn,
          { borderColor: theme.cardBorder, backgroundColor: theme.surface },
        ]}
        onPress={onAddAccount}
        accessibilityRole="button"
      >
        <Text style={[styles.testLoginBtnText, { color: theme.textPrimary }]}>
          Add Another Account
        </Text>
      </TouchableOpacity>
      {DEV_TEST_AUTH_ENABLED ? (
        <TouchableOpacity
          testID="select-add-test-account-btn"
          style={[
            styles.testLoginBtn,
            styles.fullWidthBtn,
            { borderColor: theme.cardBorder, backgroundColor: theme.surface },
          ]}
          onPress={() => void onAddTestAccount()}
          accessibilityRole="button"
        >
          <Text style={[styles.testLoginBtnText, { color: theme.textPrimary }]}>
            Add Test Account
          </Text>
        </TouchableOpacity>
      ) : null}
    </>
  );
};

const SignOutAllButton: React.FC<{ onLogoutAll: () => void }> = ({ onLogoutAll }) => {
  const { theme } = useTheme();
  const handlePress = () => {
    void confirmSignOutWithDraftWarning({
      all: true,
      onConfirm: onLogoutAll,
      onNoDrafts: onLogoutAll,
    });
  };
  return (
    <TouchableOpacity
      testID="select-sign-out-all-btn"
      style={[
        styles.testLoginBtn,
        styles.fullWidthBtn,
        { borderColor: theme.danger, backgroundColor: "transparent", marginTop: 16 },
      ]}
      onPress={handlePress}
      accessibilityRole="button"
    >
      <Text style={[styles.testLoginBtnText, { color: theme.danger }]}>
        Sign Out of All Accounts
      </Text>
    </TouchableOpacity>
  );
};

function formatAccountSwitchError(err: unknown): string {
  return err instanceof Error && err.message ? err.message : "Failed to switch accounts.";
}

export const AccountSelectionGate: React.FC<AccountSelectionGateProps> = ({
  accounts,
  onSwitchAccount,
  onAddAccount,
  onAddTestAccount,
  onLogoutAll,
  onError,
}) => {
  const { theme } = useTheme();
  const [switchingAccountId, setSwitchingAccountId] = useState<string | null>(null);

  const handleSelect = async (userId: string) => {
    if (switchingAccountId !== null) return;
    setSwitchingAccountId(userId);
    try {
      const result = await onSwitchAccount(userId);
      if (!result.ok) onError(result.message);
    } catch (e: unknown) {
      onError(formatAccountSwitchError(e));
    } finally {
      setSwitchingAccountId(null);
    }
  };

  return (
    <SafeAreaView
      testID="mobile-account-select-screen"
      style={[styles.centered, { backgroundColor: theme.bg }]}
    >
      <Text style={[styles.title, { color: theme.textPrimary }]}>Choose an account</Text>
      <Text style={[styles.subtitle, { color: theme.textMuted }]} maxFontSizeMultiplier={1.4}>
        Select which signed-in account to continue with.
      </Text>
      <View style={styles.accountSelectList}>
        {accounts.map((acc) => (
          <AccountCard
            key={acc.userId}
            account={acc}
            isSwitching={switchingAccountId === acc.userId}
            disabled={switchingAccountId !== null}
            onPress={() => void handleSelect(acc.userId)}
          />
        ))}
      </View>
      <AddAccountActions
        canAddMore={accounts.length < MAX_MOBILE_ACCOUNTS}
        onAddAccount={onAddAccount}
        onAddTestAccount={onAddTestAccount}
      />
      <SignOutAllButton onLogoutAll={onLogoutAll} />
    </SafeAreaView>
  );
};

export interface SignedOutGateProps {
  hasPendingSharedLink: boolean;
  onLogin: () => void;
  onTestLogin: () => Promise<void>;
  testLoginError: string | null;
  showWelcome: boolean;
  onCompleteWelcome: () => Promise<void>;
}

const DevTestLoginSection: React.FC<{
  onTestLogin: () => Promise<void>;
  testLoginError: string | null;
}> = ({ onTestLogin, testLoginError }) => {
  const { theme } = useTheme();
  if (!DEV_TEST_AUTH_ENABLED) return null;

  return (
    <>
      <TouchableOpacity
        testID="dev-test-login-button"
        style={[
          styles.testLoginBtn,
          { borderColor: theme.cardBorder, backgroundColor: theme.surface },
        ]}
        onPress={() => void onTestLogin()}
        accessibilityRole="button"
        accessibilityLabel="Test Sign In"
      >
        <Text style={[styles.testLoginBtnText, { color: theme.textPrimary }]}>
          Test Sign In
        </Text>
      </TouchableOpacity>
      {testLoginError ? (
        <Text style={[styles.testLoginError, { color: theme.danger }]}>
          {testLoginError}
        </Text>
      ) : null}
    </>
  );
};

export const SignedOutGate: React.FC<SignedOutGateProps> = ({
  hasPendingSharedLink,
  onLogin,
  onTestLogin,
  testLoginError,
  showWelcome,
  onCompleteWelcome,
}) => {
  const { theme } = useTheme();
  return (
    <SafeAreaView style={[styles.centered, { backgroundColor: theme.bg }]}>
      <Text style={[styles.title, { color: theme.textPrimary }]}>sYnX</Text>
      <Text style={[styles.subtitle, { color: theme.textMuted }]} maxFontSizeMultiplier={1.4}>
        {hasPendingSharedLink
          ? "Sign in to open this shared list."
          : "Sync your tasks. Execute your day."}
      </Text>
      <TouchableOpacity
        style={[styles.loginBtn, { backgroundColor: theme.accent }]}
        onPress={onLogin}
      >
        <Text style={styles.loginBtnText}>Sign In with sYnID</Text>
      </TouchableOpacity>
      <DevTestLoginSection onTestLogin={onTestLogin} testLoginError={testLoginError} />
      <WelcomeTutorialModal visible={showWelcome} onComplete={onCompleteWelcome} />
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  centered: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: 24,
  },
  title: {
    fontSize: typography.display,
    fontWeight: "800",
    marginBottom: 8,
    letterSpacing: -0.5,
  },
  subtitle: {
    fontSize: typography.md,
    textAlign: "center",
    marginBottom: 24,
  },
  loginBtn: {
    paddingVertical: 14,
    paddingHorizontal: 28,
    borderRadius: 16,
    elevation: 4,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.15,
    shadowRadius: 8,
  },
  loginBtnText: {
    color: "#ffffff",
    fontSize: 16,
    fontWeight: "700",
  },
  testLoginBtn: {
    marginTop: 12,
    paddingVertical: 12,
    paddingHorizontal: 24,
    borderRadius: 14,
    borderWidth: 1,
    minHeight: 44,
    justifyContent: "center",
    alignItems: "center",
  },
  fullWidthBtn: {
    width: "100%",
    maxWidth: 360,
  },
  testLoginBtnText: {
    fontSize: 15,
    fontWeight: "600",
  },
  testLoginError: {
    marginTop: 10,
    fontSize: 13,
    textAlign: "center",
  },
  loadingText: {
    fontSize: 15,
    fontWeight: "500",
  },
  accountSelectList: {
    width: "100%",
    maxWidth: 360,
    gap: 10,
    marginBottom: 8,
  },
  accountSelectCard: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingVertical: 14,
    paddingHorizontal: 16,
    borderRadius: 16,
    borderWidth: 1,
    gap: 12,
  },
  accountSelectInfo: {
    flex: 1,
  },
  accountSelectName: {
    fontSize: 15,
    fontWeight: "700",
  },
  accountSelectEmail: {
    fontSize: 12,
    marginTop: 2,
  },
  accountSelectAction: {
    fontSize: 13,
    fontWeight: "700",
  },
});
