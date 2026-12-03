import { describe, expect, it, vi } from "vitest";
import {
  createDragHandleResponderConfig,
  type DragHandleHandlers,
} from "../mobile/src/utils/dragHandleGesture";
import taskRowSource from "../mobile/src/components/TaskRow.tsx?raw";

function makeHandlers(): DragHandleHandlers {
  return { onStart: vi.fn(), onMove: vi.fn(), onEnd: vi.fn(), onCancel: vi.fn() };
}

// The gesture and event arguments are not used beyond `dy`, so minimal stand-ins are enough.
const event = {} as never;
const gesture = (dy: number) => ({ dy }) as never;

describe("task row drag handle gesture", () => {
  it("claims the touch as soon as the finger lands, so the list can't scroll away with it", () => {
    const config = createDragHandleResponderConfig(() => makeHandlers());
    expect(config.onStartShouldSetPanResponder?.(event, gesture(0))).toBe(true);
    expect(config.onMoveShouldSetPanResponder?.(event, gesture(2))).toBe(true);
    // Nothing (the scroll view or a parent row) may take the touch back mid-drag.
    expect(config.onPanResponderTerminationRequest?.(event, gesture(0))).toBe(false);
  });

  it("ignores touches while dragging is off for the row", () => {
    const config = createDragHandleResponderConfig(() => null);
    expect(config.onStartShouldSetPanResponder?.(event, gesture(0))).toBe(false);
    expect(config.onMoveShouldSetPanResponder?.(event, gesture(20))).toBe(false);
    expect(() => config.onPanResponderGrant?.(event, gesture(0))).not.toThrow();
    expect(() => config.onPanResponderMove?.(event, gesture(20))).not.toThrow();
    expect(() => config.onPanResponderRelease?.(event, gesture(20))).not.toThrow();
    expect(() => config.onPanResponderTerminate?.(event, gesture(20))).not.toThrow();
  });

  it("forwards start, move, end and cancel with the vertical travel", () => {
    const handlers = makeHandlers();
    const config = createDragHandleResponderConfig(() => handlers);
    config.onPanResponderGrant?.(event, gesture(0));
    config.onPanResponderMove?.(event, gesture(48));
    config.onPanResponderRelease?.(event, gesture(130));
    config.onPanResponderTerminate?.(event, gesture(0));
    expect(handlers.onStart).toHaveBeenCalledTimes(1);
    expect(handlers.onMove).toHaveBeenCalledWith(48);
    expect(handlers.onEnd).toHaveBeenCalledWith(130);
    expect(handlers.onCancel).toHaveBeenCalledTimes(1);
  });

  it("uses the newest handlers on every event, so a re-render mid-drag keeps the drag going", () => {
    let current = makeHandlers();
    const first = current;
    const config = createDragHandleResponderConfig(() => current);
    config.onPanResponderGrant?.(event, gesture(0));
    // The row re-renders as soon as the drag starts and hands over fresh handlers.
    current = makeHandlers();
    config.onPanResponderMove?.(event, gesture(64));
    config.onPanResponderRelease?.(event, gesture(64));
    expect(first.onMove).not.toHaveBeenCalled();
    expect(current.onMove).toHaveBeenCalledWith(64);
    expect(current.onEnd).toHaveBeenCalledWith(64);
  });

  it("wires TaskRow's handle through the shared config and creates the responder only once", () => {
    expect(taskRowSource).toContain("createDragHandleResponderConfig");
    expect(taskRowSource).toMatch(/useState\(\(\) =>\s*PanResponder\.create\(/);
    expect(taskRowSource).not.toContain("onMoveShouldSetPanResponderCapture");
  });
});
