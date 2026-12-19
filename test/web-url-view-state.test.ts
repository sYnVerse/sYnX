import { describe, expect, it } from "vitest";
import {
  buildUrlWithView,
  parseUrlView,
} from "../web/app/features/list/url-view-state";

describe("parseUrlView", () => {
  it("parses all valid Smart View values", () => {
    for (const kind of ["today", "upcoming", "overdue", "unscheduled"] as const) {
      expect(parseUrlView(`?view=${kind}`)).toEqual({
        activeSmartView: kind,
        activeTimeInsights: false,
      });
    }
  });

  it("parses insights view", () => {
    expect(parseUrlView("?view=insights")).toEqual({
      activeSmartView: null,
      activeTimeInsights: true,
    });
  });

  it("returns default list state when view is missing or invalid", () => {
    expect(parseUrlView("")).toEqual({
      activeSmartView: null,
      activeTimeInsights: false,
    });
    expect(parseUrlView("?task=123")).toEqual({
      activeSmartView: null,
      activeTimeInsights: false,
    });
    expect(parseUrlView("?view=unknown")).toEqual({
      activeSmartView: null,
      activeTimeInsights: false,
    });
    expect(parseUrlView("?view=")).toEqual({
      activeSmartView: null,
      activeTimeInsights: false,
    });
  });

  it("reads view alongside unrelated query params", () => {
    expect(parseUrlView("?task=abc&view=today&foo=bar")).toEqual({
      activeSmartView: "today",
      activeTimeInsights: false,
    });
    expect(parseUrlView("?task=abc&view=insights")).toEqual({
      activeSmartView: null,
      activeTimeInsights: true,
    });
  });
});

describe("buildUrlWithView", () => {
  it("sets view when none is present", () => {
    expect(buildUrlWithView("/list-1", "", "today")).toBe("/list-1?view=today");
    expect(buildUrlWithView("/list-1", "", "insights")).toBe(
      "/list-1?view=insights"
    );
  });

  it("switches an existing view value", () => {
    expect(buildUrlWithView("/list-1", "?view=today", "overdue")).toBe(
      "/list-1?view=overdue"
    );
    expect(buildUrlWithView("/list-1", "?view=overdue", "insights")).toBe(
      "/list-1?view=insights"
    );
  });

  it("clears view when nextView is null", () => {
    expect(buildUrlWithView("/list-1", "?view=today", null)).toBe("/list-1");
  });

  it("preserves unrelated query params like task", () => {
    expect(buildUrlWithView("/list-1", "?task=123", "unscheduled")).toBe(
      "/list-1?task=123&view=unscheduled"
    );
    expect(buildUrlWithView("/list-1", "?task=123&view=today", "insights")).toBe(
      "/list-1?task=123&view=insights"
    );
    expect(buildUrlWithView("/list-1", "?task=123&view=today", null)).toBe(
      "/list-1?task=123"
    );
  });
});
