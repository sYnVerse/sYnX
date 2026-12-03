import type { PanResponderCallbacks } from "react-native";

/** What a task row's drag handle does at each stage of a vertical drag. */
export interface DragHandleHandlers {
  onStart: () => void;
  /** `dy` is the finger's vertical travel in px since the touch began. */
  onMove: (dy: number) => void;
  onEnd: (dy: number) => void;
  onCancel: () => void;
}

/** Vertical travel (px) before a touch on the handle counts as a drag rather than a tap. */
export const DRAG_START_THRESHOLD_PX = 4;

/**
 * The gesture behind a task row's drag handle: PanResponder callbacks plus a way to hand
 * them the row's latest handlers.
 *
 * The handle must claim the touch the moment the finger lands (`onStartShouldSetPanResponder`).
 * When it only claimed the touch after the finger had already moved, the list's native
 * scroll view took the gesture first and cancelled the drag, so dragging the handle
 * scrolled the list (or did nothing) instead of reordering. Claiming at touch start also
 * makes React Native block the scroll view for the length of the drag, and it stops the row
 * underneath from opening its edit sheet when the handle is tapped.
 *
 * The drag itself (`onStart`) begins only once the finger has moved past the threshold, so a
 * plain tap on the handle never flashes the drag overlay or changes anything.
 *
 * Handlers are read on every event, so a re-render in the middle of a drag (which happens as
 * soon as the drag starts) never swaps out the responder. Pass `null` to turn dragging off.
 */
export function createDragHandleGesture(): {
  config: PanResponderCallbacks;
  setHandlers: (handlers: DragHandleHandlers | null) => void;
} {
  let handlers: DragHandleHandlers | null = null;
  let dragging = false;

  const config: PanResponderCallbacks = {
    onStartShouldSetPanResponder: () => handlers !== null,
    onMoveShouldSetPanResponder: () => handlers !== null,
    // Once the handle holds the touch, nothing (the scroll view or a parent row) may take it away.
    onPanResponderTerminationRequest: () => false,
    onPanResponderGrant: () => {
      dragging = false;
    },
    onPanResponderMove: (_event, gesture) => {
      if (!handlers) return;
      if (!dragging) {
        if (Math.abs(gesture.dy) <= DRAG_START_THRESHOLD_PX) return;
        dragging = true;
        handlers.onStart();
      }
      handlers.onMove(gesture.dy);
    },
    onPanResponderRelease: (_event, gesture) => {
      if (dragging) handlers?.onEnd(gesture.dy);
      dragging = false;
    },
    onPanResponderTerminate: () => {
      if (dragging) handlers?.onCancel();
      dragging = false;
    },
  };

  return {
    config,
    setHandlers: (next) => {
      handlers = next;
    },
  };
}
