import type { GestureResponderEvent, PanResponderCallbacks, PanResponderGestureState } from "react-native";

/** What a task row's drag handle does at each stage of a vertical drag. */
export interface DragHandleHandlers {
  onStart: () => void;
  /** `dy` is the finger's vertical travel in px since the touch began. */
  onMove: (dy: number) => void;
  onEnd: (dy: number) => void;
  onCancel: () => void;
}

/**
 * Builds the PanResponder callbacks for a task row's drag handle.
 *
 * The handle must claim the touch the moment the finger lands (`onStartShouldSetPanResponder`).
 * When it only claimed the touch after the finger had already moved, the list's native
 * scroll view took the gesture first and cancelled the drag, so dragging the handle
 * scrolled the list (or did nothing) instead of reordering. Claiming at touch start also
 * makes React Native block the scroll view for the length of the drag, and it stops the
 * row underneath from opening its edit sheet when the handle is tapped.
 *
 * Handlers are read through `getHandlers()` on every event, so a re-render in the middle
 * of a drag (which happens as soon as the drag starts) never swaps out the responder.
 * `getHandlers()` returns `null` while dragging is turned off for the row.
 */
export function createDragHandleResponderConfig(
  getHandlers: () => DragHandleHandlers | null
): PanResponderCallbacks {
  return {
    onStartShouldSetPanResponder: () => getHandlers() !== null,
    onMoveShouldSetPanResponder: () => getHandlers() !== null,
    // Once the handle holds the touch, nothing (scroll view, parent row) may take it away.
    onPanResponderTerminationRequest: () => false,
    onPanResponderGrant: () => {
      getHandlers()?.onStart();
    },
    onPanResponderMove: (_event: GestureResponderEvent, gesture: PanResponderGestureState) => {
      getHandlers()?.onMove(gesture.dy);
    },
    onPanResponderRelease: (_event: GestureResponderEvent, gesture: PanResponderGestureState) => {
      getHandlers()?.onEnd(gesture.dy);
    },
    onPanResponderTerminate: () => {
      getHandlers()?.onCancel();
    },
  };
}
