import { afterEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import appJson from "../mobile/app.json";
import MobileCallback, {
  buildAndroidCallbackIntentUrl,
  loader,
  meta,
} from "../web/app/routes/mobile.callback";

describe("/mobile/callback route and Android Intent fallback (#457)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("constructs the Android intent fallback URL targeting mobile/app.json package and App Link path", () => {
    const viewFilter = appJson.expo.android.intentFilters.find((f) => f.action === "VIEW");
    const callbackRule = viewFilter?.data.find((d) => d.pathPrefix === "/mobile/callback");
    expect(appJson.expo.android.package).toBe("io.christran.synx");
    expect(callbackRule?.scheme).toBe("https");
    expect(callbackRule?.host).toBe("synx.christran.io");

    expect(buildAndroidCallbackIntentUrl("?code=auth-code-123&state=csrf-state-456")).toBe(
      "intent://synx.christran.io/mobile/callback?code=auth-code-123&state=csrf-state-456#Intent;scheme=https;package=io.christran.synx;end"
    );
    expect(buildAndroidCallbackIntentUrl("code=auth-code-123&state=csrf-state-456")).toBe(
      "intent://synx.christran.io/mobile/callback?code=auth-code-123&state=csrf-state-456#Intent;scheme=https;package=io.christran.synx;end"
    );
    expect(buildAndroidCallbackIntentUrl("")).toBe(
      "intent://synx.christran.io/mobile/callback#Intent;scheme=https;package=io.christran.synx;end"
    );
    expect(buildAndroidCallbackIntentUrl("?")).toBe(
      "intent://synx.christran.io/mobile/callback#Intent;scheme=https;package=io.christran.synx;end"
    );
  });

  it("returns no-store and no-referrer headers from loader without leaking code or state", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    const secretCode = "secret-oauth-code-999";
    const secretState = "secret-oauth-state-888";
    const request = new Request(
      `https://synx.christran.io/mobile/callback?code=${secretCode}&state=${secretState}`
    );

    const response = await loader({
      request,
      params: {},
      context: {} as never,
      url: new URL(request.url),
      pattern: "/mobile/callback",
    });

    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(response.headers.get("Referrer-Policy")).toBe("no-referrer");

    const bodyText = await response.text();
    expect(JSON.parse(bodyText)).toEqual({ ok: true });
    expect(bodyText).not.toContain(secretCode);
    expect(bodyText).not.toContain(secretState);

    const logged = logSpy.mock.calls.flat().join(" ");
    expect(logged).toContain("code present: true");
    expect(logged).not.toContain(secretCode);
    expect(logged).not.toContain(secretState);
  });

  it("sets no-referrer meta and never serializes intent URL or auth code into SSR HTML", () => {
    expect(meta({} as never)).toEqual([{ name: "referrer", content: "no-referrer" }]);

    const html = renderToStaticMarkup(createElement(MobileCallback));
    expect(html).toContain("Sign-in handoff complete.");
    expect(html).not.toContain("intent://");
    expect(html).not.toContain("Open sYnX");
  });
});
