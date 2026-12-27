import React from "react";
import { toast } from "sonner";
import { credentialHeader } from "@/utils/credentialHeader";
import { shouldSuppressSudoFallbackToast } from "@/utils/sudoState";

/**
 * API utility functions for settings management
 */

export interface DashboardIsolationSettings {
  panel_listen: string;
  panel_origin: string;
  public_origin: string;
}

export interface SettingsResponse {
  sitename: string;
  description: string;
  cors_origin_check_enabled: boolean;
  rate_limit_enabled?: boolean;
  ssrf_protection_enabled?: boolean;
  geo_ip_enabled: boolean;
  geo_ip_provider: string;
  o_auth_provider: string;
  o_auth_enabled: boolean;
  custom_head: string;
  metric_hot_window_minutes?: number;
  metric_archive_retention_days?: number;
  metric_archive_max_mib?: number;
  metric_hot_budget_mib?: number;
  metric_rollup_minute_retention_minutes?: number;
  metric_rollup_five_minute_retention_minutes?: number;
  metric_rollup_hour_retention_hours?: number;
  panel_isolation_mode?: "split" | "single_origin" | string;
  panel_listen_enabled?: boolean;
  dashboard_isolation?: DashboardIsolationSettings;
  dashboard_isolation_locked?: boolean;
  dashboard_panel_origin_locked?: boolean;
  dashboard_public_origin_locked?: boolean;
  dashboard_panel_listen?: string;
  dashboard_public_listen?: string;
  shared_origin_themes_enabled?: boolean;
  public_origin?: string;
  panel_origin?: string;
  agent_cloudflare_proxy?: boolean;
  agent_legacy_transport?: boolean;
  agent_legacy_count?: number;
  agent_https_origin?: string;
  agent_https_origin_locked?: boolean;
  passkey_https_origin?: string;
  passkey_https_origin_locked?: boolean;
  untrusted_https_proxy?: string;
  trusted_proxy_peers?: string;
  trusted_proxy_locked?: boolean;
  trusted_proxy_restart_required?: boolean;
  passkey_allow_synced?: boolean;
  passkey_native_available?: boolean;
  trusted_proxy_addresses?: string[];
  legacy_remote_compat?: boolean;
  CreatedAt: string;
  UpdatedAt: string;
  [key: string]: any;
}

/**
 * Fetch settings from the API
 * @returns Promise containing the settings data
 */
export async function getSettings(): Promise<SettingsResponse> {
  try {
    const response = await fetch("/api/admin/settings");

    if (!response.ok) {
      throw new Error(`HTTP error! status: ${response.status}`);
    }

    const data = await response.json();
    const settingsPayload = data["data"];

    if (
      typeof settingsPayload !== "object" ||
      settingsPayload === null ||
      Array.isArray(settingsPayload)
    ) {
      throw new Error("Invalid settings response payload");
    }

    // Remove database metadata fields that are not needed for UI
    const settings = Object.fromEntries(
      Object.entries(settingsPayload).filter(
        ([key]) => !["CreatedAt", "UpdatedAt", "id"].includes(key),
      ),
    );

    return settings as SettingsResponse;
  } catch (error) {
    console.error("Failed to fetch settings:", error);
    throw error;
  }
}

/**
 * Update settings via the API
 * @param settings - The settings object to update
 * @returns Promise containing the response
 */
export async function updateSettings(
  settings: Partial<SettingsResponse>,
  proof?: { token: string; signal: AbortSignal } | { passkeySetupPassword: string; signal?: AbortSignal },
): Promise<void> {
  const response = await fetch("/api/admin/settings", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(proof && "token" in proof && proof.token && { [credentialHeader]: proof.token }),
    },
    signal: proof?.signal,
    body: JSON.stringify(proof && "passkeySetupPassword" in proof
      ? { ...settings, passkey_setup_password: proof.passkeySetupPassword }
      : settings),
  });

  if (!response.ok) {
    let message = `HTTP error! status: ${response.status}`;

    try {
      const errorData = await response.json();
      if (errorData?.message) {
        message = String(errorData.message);
      }
    } catch {
      // Keep the fallback HTTP status message.
    }

    console.error("Failed to update settings:", message);
    throw new Error(message);
  }

  cachedSettings = { ...cachedSettings, ...settings };
  notifySettingsListeners();
}
export async function updateSettingsWithToast(
  settings: Partial<SettingsResponse>,
  t: (key: string) => string,
  proof?: Parameters<typeof updateSettings>[1],
): Promise<void> {
  try {
    await updateSettings(settings, proof);
    toast.success(t("settings.settings_saved"));
  } catch (error) {
    const isTokenFlow = Boolean(proof && "token" in proof);
    const hasToken = Boolean(proof && "token" in proof && proof.token);
    if (shouldSuppressSudoFallbackToast(hasToken, isTokenFlow, error)) {
      throw error;
    }
    toast.error(t("settings.settings_save_failed") + ": " + error);
    throw error;
  }
}

/**
 * Update a single setting field
 * @param key - The setting key to update
 * @param value - The new value for the setting
 * @param currentSettings - The current settings object (to merge with)
 * @returns Promise containing the response
 */
export async function updateSingleSetting<K extends keyof SettingsResponse>(
  key: K,
  value: SettingsResponse[K]
): Promise<void> {
  return updateSettings({ [key]: value });
}

const defaultSettings: SettingsResponse = {
  sitename: "",
  description: "",
  cors_origin_check_enabled: true,
  geo_ip_enabled: false,
  geo_ip_provider: "",
  o_auth_provider: "",
  o_auth_enabled: false,
  custom_head: "",
  CreatedAt: "",
  UpdatedAt: "",
};

let cachedSettings: SettingsResponse = { ...defaultSettings };
let isSettingsLoading = true;
let settingsError: string | null = null;
let settingsPromise: Promise<SettingsResponse> | null = null;
let settingsRequestId = 0;
const settingsListeners = new Set<() => void>();

function notifySettingsListeners() {
  for (const listener of settingsListeners) {
    listener();
  }
}

export async function reloadGlobalSettings(force = false): Promise<SettingsResponse> {
  if (settingsPromise && !force) {
    return settingsPromise;
  }
  const requestId = ++settingsRequestId;
  isSettingsLoading = true;
  settingsError = null;
  notifySettingsListeners();

  const currentPromise = getSettings()
    .then((data) => {
      if (requestId === settingsRequestId) {
        cachedSettings = data;
        isSettingsLoading = false;
        settingsError = null;
        notifySettingsListeners();
      }
      return data;
    })
    .catch((err) => {
      if (requestId === settingsRequestId) {
        settingsError = err instanceof Error ? err.message : "Failed to fetch settings";
        isSettingsLoading = false;
        notifySettingsListeners();
      }
      throw err;
    })
    .finally(() => {
      if (requestId === settingsRequestId) {
        settingsPromise = null;
      }
    });

  settingsPromise = currentPromise;
  return currentPromise;
}

/**
 * Hook for managing settings state and API calls with singleton shared state
 */
export function useSettings() {
  const [, setTick] = React.useState(0);

  React.useEffect(() => {
    const listener = () => setTick((t) => t + 1);
    settingsListeners.add(listener);

    if ((isSettingsLoading || settingsError !== null) && !settingsPromise) {
      void reloadGlobalSettings().catch(() => {});
    }

    return () => {
      settingsListeners.delete(listener);
    };
  }, []);

  const updateSetting = async <K extends keyof SettingsResponse>(
    key: K,
    value: SettingsResponse[K]
  ) => {
    try {
      await updateSingleSetting(key, value);
    } catch (err) {
      settingsError =
        err instanceof Error ? err.message : `Failed to update ${String(key)}`;
      notifySettingsListeners();
      throw err;
    }
  };

  const updateMultipleSettings = async (
    newSettings: Partial<SettingsResponse>
  ) => {
    try {
      await updateSettings(newSettings);
    } catch (err) {
      settingsError =
        err instanceof Error ? err.message : "Failed to update settings";
      notifySettingsListeners();
      throw err;
    }
  };

  return {
    settings: cachedSettings,
    loading: isSettingsLoading,
    error: settingsError,
    updateSetting,
    updateMultipleSettings,
    refetch: () => reloadGlobalSettings(true),
  };
}
