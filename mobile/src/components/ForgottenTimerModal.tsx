import React, { useEffect, useState } from "react";
import { StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { callMobileApi } from "../api/callMobileApi";
import { useTheme } from "../context/ThemeContext";
import { useToast } from "../context/ToastContext";
import {
  API_ENDPOINTS,
  formatCompletionDurationLabel,
  QUICK_PICK_DURATION_MINUTES,
} from "../shared";
import {
  closeForgottenTimerPrompt,
  getForgottenTimerPrompt,
  subscribeForgottenTimerPrompt,
  type ForgottenTimerPromptInput,
} from "../utils/forgottenTimerPrompt";
import { spacing, typography } from "../theme/theme";
import { MobileModal } from "./MobileModal";

export const ForgottenTimerModal: React.FC = () => {
  const { theme } = useTheme();
  const { showError } = useToast();
  const [prompt, setPrompt] = useState<ForgottenTimerPromptInput | null>(() =>
    getForgottenTimerPrompt()
  );
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    return subscribeForgottenTimerPrompt((next) => {
      setPrompt(next);
      setSaving(false);
    });
  }, []);

  const applyDuration = async (durationMinutes: number | null) => {
    if (!prompt || saving) return;
    setSaving(true);
    try {
      await callMobileApi(
        API_ENDPOINTS.completions.updateDuration(prompt.completionId),
        { durationMinutes }
      );
      void prompt.queryClient.invalidateQueries({ queryKey: ["time-stats"] });
      void prompt.queryClient.invalidateQueries({
        queryKey: ["todo-completions", prompt.todoId],
      });
      setSaving(false);
      closeForgottenTimerPrompt();
    } catch {
      showError("Couldn't update logged duration");
      setSaving(false);
    }
  };

  return (
    <MobileModal
      visible={Boolean(prompt)}
      presentation="center"
      dismissible={!saving}
      onRequestClose={closeForgottenTimerPrompt}
    >
      {prompt ? (
        <View
          style={[
            styles.card,
            { backgroundColor: theme.cardBg, borderColor: theme.cardBorder },
          ]}
          testID="forgotten-timer-modal"
        >
          <Text style={[styles.title, { color: theme.textPrimary }]}>
            Timer ran for {formatCompletionDurationLabel(prompt.elapsedSeconds)}
          </Text>
          <Text style={[styles.body, { color: theme.textSecondary }]}>
            Adjust logged time for &ldquo;{prompt.taskText}&rdquo; if the timer was left running.
          </Text>

          <View style={styles.optionsWrap}>
            <TouchableOpacity
              disabled={saving}
              onPress={closeForgottenTimerPrompt}
              style={[
                styles.optionBtn,
                { backgroundColor: theme.inputBg, borderColor: theme.inputBorder },
              ]}
              accessibilityRole="button"
              testID="forgotten-timer-keep-actual"
            >
              <Text style={[styles.optionText, { color: theme.textPrimary }]}>
                Keep actual ({formatCompletionDurationLabel(prompt.elapsedSeconds)})
              </Text>
            </TouchableOpacity>

            {prompt.estimatedMinutes != null && prompt.estimatedMinutes > 0 ? (
              <TouchableOpacity
                disabled={saving}
                onPress={() => void applyDuration(prompt.estimatedMinutes ?? null)}
                style={[
                  styles.optionBtn,
                  {
                    backgroundColor: `${theme.accent}22`,
                    borderColor: `${theme.accent}55`,
                  },
                ]}
                accessibilityRole="button"
                testID="forgotten-timer-use-estimate"
              >
                <Text style={[styles.optionText, { color: theme.accent }]}>
                  Use estimate ({prompt.estimatedMinutes}m)
                </Text>
              </TouchableOpacity>
            ) : null}

            <View style={styles.quickPickRow}>
              {QUICK_PICK_DURATION_MINUTES.map((mins) => (
                <TouchableOpacity
                  key={mins}
                  disabled={saving}
                  onPress={() => void applyDuration(mins)}
                  style={[
                    styles.quickPickBtn,
                    { backgroundColor: theme.inputBg, borderColor: theme.inputBorder },
                  ]}
                  accessibilityRole="button"
                  testID={`forgotten-timer-pick-${mins}`}
                >
                  <Text style={[styles.optionText, { color: theme.textPrimary }]}>
                    {mins === 60 ? "1h" : `${mins}m`}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>

            <TouchableOpacity
              disabled={saving}
              onPress={() => void applyDuration(null)}
              style={[
                styles.optionBtn,
                {
                  backgroundColor: `${theme.danger}1A`,
                  borderColor: `${theme.danger}44`,
                },
              ]}
              accessibilityRole="button"
              testID="forgotten-timer-clear"
            >
              <Text style={[styles.optionText, { color: theme.danger }]}>
                Clear duration
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      ) : null}
    </MobileModal>
  );
};

const styles = StyleSheet.create({
  card: {
    borderRadius: 18,
    borderWidth: 1,
    padding: spacing.lg,
    gap: spacing.sm,
    width: "100%",
    maxWidth: 400,
  },
  title: {
    fontSize: typography.lg,
    fontWeight: "700",
  },
  body: {
    fontSize: typography.sm,
    lineHeight: 20,
  },
  optionsWrap: {
    marginTop: spacing.xs,
    gap: spacing.xs,
  },
  optionBtn: {
    borderRadius: 12,
    borderWidth: 1,
    paddingVertical: 10,
    paddingHorizontal: 14,
    alignItems: "center",
  },
  quickPickRow: {
    flexDirection: "row",
    gap: spacing.xs,
  },
  quickPickBtn: {
    flex: 1,
    borderRadius: 12,
    borderWidth: 1,
    paddingVertical: 10,
    alignItems: "center",
  },
  optionText: {
    fontSize: typography.sm,
    fontWeight: "700",
  },
});
