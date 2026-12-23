import * as Clipboard from "expo-clipboard";
import * as Device from "expo-device";
import { triggerErrorHaptic, triggerImpactHaptic } from "./feedback";

export interface CopyToClipboardOptions {
  label?: string;
  hapticsEnabled?: boolean;
  showSuccess?: (msg: string) => void;
  showError?: (msg: string) => void;
}

export async function copyToClipboard(
  text: string,
  options?: CopyToClipboardOptions
): Promise<boolean> {
  if (!text.trim()) {
    return false;
  }

  const hapticsEnabled = options?.hapticsEnabled ?? true;

  try {
    const copied = await Clipboard.setStringAsync(text);
    if (copied === false) {
      triggerErrorHaptic(hapticsEnabled);
      options?.showError?.("Couldn't copy to clipboard");
      return false;
    }
    triggerImpactHaptic(hapticsEnabled);
    options?.showSuccess?.(
      options.label ? `${options.label} copied` : "Copied to clipboard"
    );
    return true;
  } catch {
    triggerErrorHaptic(hapticsEnabled);
    options?.showError?.("Couldn't copy to clipboard");
    return false;
  }
}

export async function readFromClipboard(): Promise<string | null> {
  try {
    const text = await Clipboard.getStringAsync();
    return typeof text === "string" ? text : null;
  } catch {
    return null;
  }
}

export interface DeviceDiagnostics {
  manufacturer?: string | null;
  modelName?: string | null;
  osName?: string | null;
  osVersion?: string | null;
}

export interface AppDiagnosticsInput {
  appVersion: string;
  nativeAppVersion?: string | null;
  nativeBuildVersion?: string | null;
  channel?: string | null;
  runtimeVersion?: string | null;
  isEmbeddedLaunch: boolean;
  updateId?: string | null;
  isEmergencyLaunch?: boolean;
  device?: DeviceDiagnostics;
}

function cleanDiagPart(value?: string | null): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.toLowerCase() === "unknown") return null;
  return trimmed;
}

export function getDeviceDiagnostics(): DeviceDiagnostics {
  try {
    return {
      manufacturer: Device.manufacturer ?? null,
      modelName: Device.modelName ?? null,
      osName: Device.osName ?? null,
      osVersion: Device.osVersion ?? null,
    };
  } catch {
    return {};
  }
}

export function formatAppDiagnostics(input: AppDiagnosticsInput): string {
  const nativeVersion = cleanDiagPart(input.nativeAppVersion) ?? input.appVersion;
  const nativeBuild = cleanDiagPart(input.nativeBuildVersion);
  const nativeLine = nativeBuild ? `${nativeVersion} (${nativeBuild})` : nativeVersion;

  const channel = cleanDiagPart(input.channel) ?? "embedded";
  const runtime = cleanDiagPart(input.runtimeVersion) ?? "embedded";
  const activeUpdate = input.isEmbeddedLaunch
    ? "Embedded Bundle"
    : `OTA (${cleanDiagPart(input.updateId) ?? "Unknown"})`;

  const lines: string[] = [
    `App Version: ${input.appVersion}`,
    `Native Binary: ${nativeLine}`,
    `Release Channel: ${channel}`,
    `Runtime Version: ${runtime}`,
    `Active Update: ${activeUpdate}`,
  ];

  if (input.isEmergencyLaunch) {
    lines.push("Safe Mode: Embedded build loaded after launch crash");
  }

  const manufacturer = cleanDiagPart(input.device?.manufacturer);
  const modelName = cleanDiagPart(input.device?.modelName);
  const osName = cleanDiagPart(input.device?.osName);
  const osVersion = cleanDiagPart(input.device?.osVersion);

  let hardware = "";
  if (manufacturer && modelName) {
    hardware = modelName.toLowerCase().startsWith(manufacturer.toLowerCase())
      ? modelName
      : `${manufacturer} ${modelName}`;
  } else {
    hardware = manufacturer ?? modelName ?? "";
  }

  const os = [osName, osVersion].filter(Boolean).join(" ");

  if (hardware && os) {
    lines.push(`Device: ${hardware} (${os})`);
  } else if (hardware) {
    lines.push(`Device: ${hardware}`);
  } else if (os) {
    lines.push(`Device: ${os}`);
  }

  return lines.join("\n");
}
