import { describe, expect, it, vi } from "vitest";
import {
  createDragHandleGesture,
  DRAG_START_THRESHOLD_PX,
  type DragHandleHandlers,
} from "../mobile/src/utils/dragHandleGesture";
import taskRowSource from "../mobile/src/components/TaskRow.tsx?raw";
import breakdownModalSource from "../mobile/src/components/TaskBreakdownModal.tsx?raw";

function makeHandlers(): DragHandleHandlers {
  return { onStart: vi.fn(), onMove: vi.fn(), onEnd: vi.fn(), onCancel: vi.fn() };
}

// The gesture and event arguments are not used beyond `dy`, so minimal stand-ins are enough.
const event = {} as never;
const gesture = (dy: number) => ({ dy }) as never;

function setup(handlers: DragHandleHandlers | null = makeHandlers()) {
  const { config, setHandlers } = createDragHandleGesture();
  setHandlers(handlers);
  return { config, setHandlers };
}

describe("task row drag handle gesture", () => {
  it("claims the touch as soon as the finger lands, so the list can't scroll away with it", () => {
    const { config } = setup();
    expect(config.onStartShouldSetPanResponder?.(event, gesture(0))).toBe(true);
    expect(config.onMoveShouldSetPanResponder?.(event, gesture(2))).toBe(true);
    // Nothing (the scroll view or a parent row) may take the touch back mid-drag.
    expect(config.onPanResponderTerminationRequest?.(event, gesture(0))).toBe(false);
  });

  it("ignores touches while dragging is off for the row", () => {
    const { config } = setup(null);
    expect(config.onStartShouldSetPanResponder?.(event, gesture(0))).toBe(false);
    expect(config.onMoveShouldSetPanResponder?.(event, gesture(20))).toBe(false);
    expect(() => config.onPanResponderGrant?.(event, gesture(0))).not.toThrow();
    expect(() => config.onPanResponderMove?.(event, gesture(20))).not.toThrow();
    expect(() => config.onPanResponderRelease?.(event, gesture(20))).not.toThrow();
    expect(() => config.onPanResponderTerminate?.(event, gesture(20))).not.toThrow();
  });

  it("treats a plain tap as a tap: no drag starts and nothing is committed", () => {
    const handlers = makeHandlers();
    const { config } = setup(handlers);
    config.onPanResponderGrant?.(event, gesture(0));
    config.onPanResponderMove?.(event, gesture(DRAG_START_THRESHOLD_PX));
    config.onPanResponderRelease?.(event, gesture(DRAG_START_THRESHOLD_PX));
    config.onPanResponderGrant?.(event, gesture(0));
    config.onPanResponderTerminate?.(event, gesture(0));
    expect(handlers.onStart).not.toHaveBeenCalled();
    expect(handlers.onMove).not.toHaveBeenCalled();
    expect(handlers.onEnd).not.toHaveBeenCalled();
    expect(handlers.onCancel).not.toHaveBeenCalled();
  });

  it("starts the drag once the finger passes the threshold, then forwards move and end", () => {
    const handlers = makeHandlers();
    const { config } = setup(handlers);
    config.onPanResponderGrant?.(event, gesture(0));
    config.onPanResponderMove?.(event, gesture(DRAG_START_THRESHOLD_PX + 1));
    config.onPanResponderMove?.(event, gesture(48));
    config.onPanResponderRelease?.(event, gesture(130));
    expect(handlers.onStart).toHaveBeenCalledTimes(1);
    expect(handlers.onMove).toHaveBeenNthCalledWith(1, DRAG_START_THRESHOLD_PX + 1);
    expect(handlers.onMove).toHaveBeenNthCalledWith(2, 48);
    expect(handlers.onEnd).toHaveBeenCalledWith(130);
    expect(handlers.onCancel).not.toHaveBeenCalled();
  });

  it("cancels a drag that is terminated, and can start a fresh drag afterwards", () => {
    const handlers = makeHandlers();
    const { config } = setup(handlers);
    config.onPanResponderGrant?.(event, gesture(0));
    config.onPanResponderMove?.(event, gesture(-60));
    config.onPanResponderTerminate?.(event, gesture(-60));
    expect(handlers.onCancel).toHaveBeenCalledTimes(1);
    config.onPanResponderGrant?.(event, gesture(0));
    config.onPanResponderMove?.(event, gesture(30));
    expect(handlers.onStart).toHaveBeenCalledTimes(2);
  });

  it("uses the newest handlers on every event, so a re-render mid-drag keeps the drag going", () => {
    const first = makeHandlers();
    const { config, setHandlers } = setup(first);
    config.onPanResponderGrant?.(event, gesture(0));
    config.onPanResponderMove?.(event, gesture(20));
    // The row re-renders as soon as the drag starts and hands over fresh handlers.
    const next = makeHandlers();
    setHandlers(next);
    config.onPanResponderMove?.(event, gesture(64));
    config.onPanResponderRelease?.(event, gesture(64));
    expect(first.onStart).toHaveBeenCalledTimes(1);
    expect(first.onMove).toHaveBeenCalledTimes(1);
    expect(next.onStart).not.toHaveBeenCalled();
    expect(next.onMove).toHaveBeenCalledWith(64);
    expect(next.onEnd).toHaveBeenCalledWith(64);
  });

  it("wires TaskRow's handle through this gesture and creates the responder only once", () => {
    expect(taskRowSource).toContain("createDragHandleGesture");
    expect(taskRowSource).toMatch(/useState\(\(\) => PanResponder\.create\(dragGesture\.config\)\)/);
    expect(taskRowSource).not.toContain("onMoveShouldSetPanResponderCapture");
  });

  it("wires TaskBreakdownModal's subtask handle through this gesture and canDragTaskToReorder", () => {
    expect(breakdownModalSource).toContain("createDragHandleGesture");
    expect(breakdownModalSource).toContain("canDragTaskToReorder");
    expect(breakdownModalSource).toMatch(
      /useState\(\(\) => PanResponder\.create\(dragGesture\.config\)\)/
    );
    expect(breakdownModalSource).not.toContain("onStartShouldSetPanResponder: () => false");
  });
});
