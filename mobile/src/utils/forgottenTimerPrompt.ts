import type { QueryClient } from "@tanstack/react-query";

export interface ForgottenTimerPromptInput {
  completionId: string;
  todoId: string;
  taskText: string;
  elapsedSeconds: number;
  estimatedMinutes?: number | null;
  queryClient: QueryClient;
}

type Listener = (prompt: ForgottenTimerPromptInput | null) => void;

let currentPrompt: ForgottenTimerPromptInput | null = null;
const listeners = new Set<Listener>();

function notify(): void {
  for (const listener of listeners) {
    listener(currentPrompt);
  }
}

export function getForgottenTimerPrompt(): ForgottenTimerPromptInput | null {
  return currentPrompt;
}

export function subscribeForgottenTimerPrompt(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function closeForgottenTimerPrompt(): void {
  if (currentPrompt === null) return;
  currentPrompt = null;
  notify();
}

/**
 * Opens the ForgottenTimerModal so users on both iOS and Android see all
 * duration adjustment options without Android's 3-button Alert.alert truncation.
 */
export function promptForgottenTimerAdjustment(
  input: ForgottenTimerPromptInput
): void {
  currentPrompt = input;
  notify();
}
