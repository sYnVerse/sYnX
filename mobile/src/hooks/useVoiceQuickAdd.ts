import { useCallback, useEffect, useRef, useState } from "react";
import { Platform } from "react-native";
import {
  ExpoSpeechRecognitionModule,
  useSpeechRecognitionEvent,
} from "expo-speech-recognition";

export interface UseVoiceQuickAddOptions {
  /** Called as partial or final speech transcripts arrive. */
  onTranscript: (transcript: string, isFinal: boolean) => void;
  /** Whether voice input is active/allowed (e.g. only on Android quick-add). */
  enabled?: boolean;
}

export interface UseVoiceQuickAddState {
  isListening: boolean;
  errorMessage: string | null;
  clearError: () => void;
  toggleListening: () => Promise<void>;
  stopListening: () => void;
}

function mapSpeechErrorMessage(error: string): string {
  switch (error) {
    case "not-allowed":
      return "Microphone permission is required for voice input.";
    case "service-not-allowed":
    case "language-not-supported":
      return "Speech recognition is not available on this device.";
    case "no-speech":
    case "speech-timeout":
      return "No speech detected. Tap the mic to try again.";
    case "network":
      return "Network error during voice recognition. Please try again.";
    case "busy":
    case "too-many-requests":
      return "Speech recognizer is busy. Please try again in a moment.";
    default:
      return "Voice input could not start. Please try again.";
  }
}

/**
 * 1-tap voice capture hook for Android quick-add backed by `expo-speech-recognition`.
 * Handles missing permission, unavailable recognizer services, and runtime errors
 * gracefully with a non-blocking status message.
 */
export function useVoiceQuickAdd({
  onTranscript,
  enabled = Platform.OS === "android",
}: UseVoiceQuickAddOptions): UseVoiceQuickAddState {
  const [isListening, setIsListening] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const onTranscriptRef = useRef(onTranscript);
  const isListeningRef = useRef(false);

  useEffect(() => {
    onTranscriptRef.current = onTranscript;
  }, [onTranscript]);

  useSpeechRecognitionEvent("start", () => {
    isListeningRef.current = true;
    setIsListening(true);
    setErrorMessage(null);
  });

  useSpeechRecognitionEvent("end", () => {
    isListeningRef.current = false;
    setIsListening(false);
  });

  useSpeechRecognitionEvent("result", (event) => {
    const first = event.results?.[0];
    const transcript = first?.transcript?.trim();
    if (!transcript) return;
    onTranscriptRef.current(transcript, Boolean(event.isFinal));
  });

  useSpeechRecognitionEvent("error", (event) => {
    isListeningRef.current = false;
    setIsListening(false);
    if (event.error === "aborted") return;
    setErrorMessage(mapSpeechErrorMessage(event.error));
  });

  const stopListening = useCallback(() => {
    if (!isListeningRef.current) return;
    try {
      ExpoSpeechRecognitionModule.stop();
    } catch {
      // Ignore if native module is unavailable or already stopped.
    }
    isListeningRef.current = false;
    setIsListening(false);
  }, []);

  const clearError = useCallback(() => {
    setErrorMessage(null);
  }, []);

  const toggleListening = useCallback(async () => {
    if (!enabled) {
      setErrorMessage("Voice input is only available on Android.");
      return;
    }

    if (isListeningRef.current) {
      stopListening();
      return;
    }

    setErrorMessage(null);

    let available = false;
    try {
      available = ExpoSpeechRecognitionModule.isRecognitionAvailable();
    } catch {
      setErrorMessage("Speech recognition is not available on this device.");
      return;
    }

    if (!available) {
      setErrorMessage("Speech recognition is not available on this device.");
      return;
    }

    try {
      const permission = await ExpoSpeechRecognitionModule.requestPermissionsAsync();
      if (!permission.granted) {
        setErrorMessage("Microphone permission is required for voice input.");
        return;
      }

      ExpoSpeechRecognitionModule.start({
        lang: "en-US",
        interimResults: true,
        continuous: false,
      });
    } catch {
      isListeningRef.current = false;
      setIsListening(false);
      setErrorMessage("Speech recognition is not available on this device.");
    }
  }, [enabled, stopListening]);

  useEffect(() => {
    return () => {
      if (isListeningRef.current) {
        try {
          ExpoSpeechRecognitionModule.abort();
        } catch {
          // Ignore cleanup errors when native module is unavailable.
        }
        isListeningRef.current = false;
      }
    };
  }, []);

  return {
    isListening,
    errorMessage,
    clearError,
    toggleListening,
    stopListening,
  };
}
