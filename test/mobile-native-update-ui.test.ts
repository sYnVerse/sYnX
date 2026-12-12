import { describe, it, expect } from "vitest";
import aboutSettingsSectionSource from "../mobile/src/components/settings/AboutSettingsSection.tsx?raw";
import bottomTabNavSource from "../mobile/src/navigation/BottomTabNavigator.tsx?raw";
import bannerSource from "../mobile/src/components/NativeUpdateBanner.tsx?raw";
import gateSource from "../mobile/src/components/NativeUpdateGate.tsx?raw";
import appSource from "../mobile/App.tsx?raw";

describe("native update prompt UI integration (Issue #256)", () => {
  describe("full-screen NativeUpdateGate", () => {
    it("is mounted from App before the main shell", () => {
      expect(appSource).toContain('import { NativeUpdateGate } from "./src/components/NativeUpdateGate"');
      expect(appSource).toContain("<NativeUpdateGate />");
      expect(appSource).toContain("<BottomTabNavigator />");
      expect(appSource.indexOf("<NativeUpdateGate />")).toBeLessThan(
        appSource.indexOf("<BottomTabNavigator />")
      );
    });

    it("renders a non-dismissable full-screen gate with install action only", () => {
      expect(gateSource).toContain("presentationStyle=\"fullScreen\"");
      expect(gateSource).toContain('accessibilityLabel="Native update required"');
      expect(gateSource).toContain("Install update");
      expect(gateSource).toContain("native.isBlocking");
      expect(gateSource).not.toContain("Linking.canOpenURL");
      expect(gateSource).not.toContain("dismissNativeUpdatePrompt");
      expect(gateSource).not.toContain("handleDismiss");
      expect(gateSource).not.toContain("Later");
    });
  });

  describe("BottomTabNavigator optional banner placement", () => {
    it("imports and mounts NativeUpdateBanner at the top of the shell", () => {
      expect(bottomTabNavSource).toContain('import { NativeUpdateBanner } from "../components/NativeUpdateBanner"');
      expect(bottomTabNavSource).toContain("<NativeUpdateBanner />");
    });
  });

  describe("NativeUpdateBanner optional dismissible contract", () => {
    it("renders alert role with title, message, Update and Dismiss buttons", () => {
      expect(bannerSource).toContain('accessibilityRole="alert"');
      expect(bannerSource).toContain("Update Available");
      expect(bannerSource).toContain("Linking.openURL");
      expect(bannerSource).not.toContain("Linking.canOpenURL");
      expect(bannerSource).toContain("Alert.alert");
      expect(bannerSource).toContain("dismissNativeUpdatePrompt");
      expect(bannerSource).toContain("handleDismiss");
      expect(bannerSource).toContain("handleOpenDownload");
      expect(bannerSource).toContain('testID="native-update-banner-dismiss"');
    });

    it("only shows for non-blocking optional updates", () => {
      expect(bannerSource).toContain("native.isBlocking");
      expect(bannerSource).toContain("!native.isUpdateRequired || native.isBlocking");
      expect(bannerSource).not.toContain("styles.blockingContainer");
      expect(bannerSource).not.toContain("Install Native Update");
    });
  });

  describe("SettingsScreen update section contract", () => {
    it("warns about native update required instead of saying 'sYnX is up to date'", () => {
      expect(aboutSettingsSectionSource).toContain("result.isNativeUpdateRequired");
      expect(aboutSettingsSectionSource).toContain("result.nativeUpdateMessage");
      expect(aboutSettingsSectionSource).toContain("Native app update required");
    });

    it("renders warning banner when updateState.nativeUpdate.isUpdateRequired is true", () => {
      expect(aboutSettingsSectionSource).toContain("updateState.nativeUpdate.isUpdateRequired &&");
      expect(aboutSettingsSectionSource).toContain("Over-The-Air updates are no longer supported on this build");
    });

    it("renders an 'Install Native Update' action button pointing to downloadUrl", () => {
      expect(aboutSettingsSectionSource).toContain("Install Native Update");
      expect(aboutSettingsSectionSource).toContain("updateState.nativeUpdate.downloadUrl");
    });

    it("displays (Outdated) and (OTA unsupported) diagnostics for obsolete native binaries", () => {
      expect(aboutSettingsSectionSource).toContain("(Outdated)");
      expect(aboutSettingsSectionSource).toContain("(OTA unsupported)");
      expect(aboutSettingsSectionSource).toContain("Install Native Update");
    });
  });
});
