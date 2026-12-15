import { Alert } from "react-native";
import type { QueryClient } from "@tanstack/react-query";
import { apiClient } from "../api/client";
import { formatCompletionDurationLabel } from "../shared";

export interface ForgottenTimerPromptInput {
  completionId: string;
  todoId: string;
  taskText: string;
  elapsedSeconds: number;
  estimatedMinutes?: number | null;
  queryClient: QueryClient;
}

/**
 * Prompts the user to adjust or clear an unusually long running timer completion
 * via PATCH /api/v1/completions/:id/duration so accidental overnight timers don't skew stats.
 */
export function promptForgottenTimerAdjustment({
  completionId,
  todoId,
  taskText,
  elapsedSeconds,
  estimatedMinutes,
  queryClient,
}: ForgottenTimerPromptInput): void {
  const applyDuration = async (durationMinutes: number | null) => {
    try {
      await apiClient.patch(`/api/v1/completions/${completionId}/duration`, {
        durationMinutes,
      });
      void queryClient.invalidateQueries({ queryKey: ["time-stats"] });
      void queryClient.invalidateQueries({ queryKey: ["todo-completions", todoId] });
    } catch {
      // Best-effort; keep completion intact if adjustment fails.
    }
  };

  const buttons: {
    text: string;
    style?: "default" | "cancel" | "destructive";
    onPress?: () => void;
  }[] = [
    {
      text: `Keep actual (${formatCompletionDurationLabel(elapsedSeconds)})`,
      style: "cancel",
    },
  ];

  if (estimatedMinutes != null && estimatedMinutes > 0) {
    buttons.push({
      text: `Use estimate (${estimatedMinutes}m)`,
      onPress: () => {
        void applyDuration(estimatedMinutes);
      },
    });
  }

  buttons.push(
    {
      text: "15m",
      onPress: () => {
        void applyDuration(15);
      },
    },
    {
      text: "30m",
      onPress: () => {
        void applyDuration(30);
      },
    },
    {
      text: "1h",
      onPress: () => {
        void applyDuration(60);
      },
    },
    {
      text: "Clear duration",
      style: "destructive",
      onPress: () => {
        void applyDuration(null);
      },
    }
  );

  Alert.alert(
    `Timer ran for ${formatCompletionDurationLabel(elapsedSeconds)}`,
    `Adjust logged time for "${taskText}" if the timer was left running?`,
    buttons
  );
}
