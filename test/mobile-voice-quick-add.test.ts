import { describe, expect, it, vi, beforeEach } from "vitest";

type EventListener = (event: any) => void;

const mocks = vi.hoisted(() => {
  const listeners = new Map<string, EventListener>();
  const states: any[] = [];
  const refs: Array<{ current: any }> = [];
  const effects: Array<() => void | (() => void)> = [];
  let cleanups: Array<() => void> = [];
  let hookIdx = 0;

  const reactMock = {
    useState: (initial: any) => {
      const idx = hookIdx++;
      if (!(idx in states)) {
        states[idx] = typeof initial === "function" ? initial() : initial;
      }
      const setState = (next: any) => {
        states[idx] = typeof next === "function" ? next(states[idx]) : next;
      };
      return [states[idx], setState] as const;
    },
    useRef: (initial: any) => {
      const idx = hookIdx++;
      if (!refs[idx]) {
        refs[idx] = { current: initial };
      }
      return refs[idx];
    },
    useCallback: (fn: any) => fn,
    useEffect: (fn: () => void | (() => void)) => {
      effects.push(fn);
    },
  };

  const speechModule = {
    isRecognitionAvailable: vi.fn(() => true),
    requestPermissionsAsync: vi.fn(async () => ({ granted: true })),
    start: vi.fn(),
    stop: vi.fn(),
    abort: vi.fn(),
  };

  const reset = () => {
    listeners.clear();
    states.length = 0;
    refs.length = 0;
    effects.length = 0;
    cleanups = [];
    hookIdx = 0;
    speechModule.isRecognitionAvailable.mockReset().mockReturnValue(true);
    speechModule.requestPermissionsAsync.mockReset().mockResolvedValue({ granted: true });
    speechModule.start.mockReset();
    speechModule.stop.mockReset();
    speechModule.abort.mockReset();
  };

  const render = <T,>(hookFn: () => T): T => {
    hookIdx = 0;
    effects.length = 0;
    const result = hookFn();
    for (const eff of effects) {
      const cleanup = eff();
      if (typeof cleanup === "function") cleanups.push(cleanup);
    }
    return result;
  };

  const unmount = () => {
    for (const cleanup of cleanups) cleanup();
    cleanups = [];
  };

  const emit = (event: string, payload?: any) => {
    listeners.get(event)?.(payload);
  };

  return { listeners, reactMock, speechModule, reset, render, unmount, emit };
});

vi.mock("react", () => mocks.reactMock);
vi.mock("react-native", () => ({
  Platform: { OS: "android" },
}));
vi.mock("expo-speech-recognition", () => ({
  ExpoSpeechRecognitionModule: mocks.speechModule,
  useSpeechRecognitionEvent: (eventName: string, listener: EventListener) => {
    mocks.listeners.set(eventName, listener);
  },
}));

import { useVoiceQuickAdd } from "../mobile/src/hooks/useVoiceQuickAdd";

describe("useVoiceQuickAdd (#516)", () => {
  beforeEach(() => {
    mocks.reset();
  });

  it("reports unavailable recognizer gracefully without requesting permissions", async () => {
    mocks.speechModule.isRecognitionAvailable.mockReturnValue(false);
    const onTranscript = vi.fn();

    let hook = mocks.render(() => useVoiceQuickAdd({ onTranscript, enabled: true }));
    await hook.toggleListening();
    hook = mocks.render(() => useVoiceQuickAdd({ onTranscript, enabled: true }));

    expect(mocks.speechModule.requestPermissionsAsync).not.toHaveBeenCalled();
    expect(mocks.speechModule.start).not.toHaveBeenCalled();
    expect(hook.isListening).toBe(false);
    expect(hook.errorMessage).toBe("Speech recognition is not available on this device.");
  });

  it("reports denied microphone permission gracefully", async () => {
    mocks.speechModule.requestPermissionsAsync.mockResolvedValue({ granted: false });
    const onTranscript = vi.fn();

    let hook = mocks.render(() => useVoiceQuickAdd({ onTranscript, enabled: true }));
    await hook.toggleListening();
    hook = mocks.render(() => useVoiceQuickAdd({ onTranscript, enabled: true }));

    expect(mocks.speechModule.requestPermissionsAsync).toHaveBeenCalledTimes(1);
    expect(mocks.speechModule.start).not.toHaveBeenCalled();
    expect(hook.isListening).toBe(false);
    expect(hook.errorMessage).toBe("Microphone permission is required for voice input.");
  });

  it("handles start, result, end events and stops when toggled while listening", async () => {
    const onTranscript = vi.fn();

    let hook = mocks.render(() => useVoiceQuickAdd({ onTranscript, enabled: true }));
    await hook.toggleListening();
    expect(mocks.speechModule.start).toHaveBeenCalledWith({
      lang: "en-US",
      interimResults: true,
      continuous: false,
    });

    mocks.emit("start", null);
    hook = mocks.render(() => useVoiceQuickAdd({ onTranscript, enabled: true }));
    expect(hook.isListening).toBe(true);
    expect(hook.errorMessage).toBeNull();

    mocks.emit("result", {
      isFinal: true,
      results: [{ transcript: "Pay bill every 15th #finance", confidence: 0.9, segments: [] }],
    });
    expect(onTranscript).toHaveBeenCalledWith("Pay bill every 15th #finance", true);

    await hook.toggleListening();
    expect(mocks.speechModule.stop).toHaveBeenCalledTimes(1);

    mocks.emit("end", null);
    hook = mocks.render(() => useVoiceQuickAdd({ onTranscript, enabled: true }));
    expect(hook.isListening).toBe(false);
  });

  it("surfaces error events and ignores aborted errors", () => {
    const onTranscript = vi.fn();

    mocks.render(() => useVoiceQuickAdd({ onTranscript, enabled: true }));
    mocks.emit("start", null);
    mocks.emit("error", { error: "aborted", message: "aborted" });
    let hook = mocks.render(() => useVoiceQuickAdd({ onTranscript, enabled: true }));
    expect(hook.isListening).toBe(false);
    expect(hook.errorMessage).toBeNull();

    mocks.emit("start", null);
    mocks.emit("error", { error: "no-speech", message: "none" });
    hook = mocks.render(() => useVoiceQuickAdd({ onTranscript, enabled: true }));
    expect(hook.isListening).toBe(false);
    expect(hook.errorMessage).toBe("No speech detected. Tap the mic to try again.");
  });

  it("aborts active recognition on unmount", () => {
    const onTranscript = vi.fn();

    mocks.render(() => useVoiceQuickAdd({ onTranscript, enabled: true }));
    mocks.emit("start", null);
    mocks.unmount();

    expect(mocks.speechModule.abort).toHaveBeenCalledTimes(1);
  });
});
