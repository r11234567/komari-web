import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { SensitiveAction } from "@/components/SensitiveActionDialog";
import { type SettingsResponse, updateSettingsWithToast } from "@/lib/api";

export function useSensitiveSetting() {
  const { t } = useTranslation();
  const [request, setRequest] = useState<SensitiveAction | null>(null);
  const save = (
    key: keyof SettingsResponse & string,
    value: string | boolean,
    title: string,
    onSuccess?: () => void,
  ) => {
    const type = typeof value === "boolean" ? "bool" : "string";
    setRequest({
      action: "settings:edit",
      targets: [key, `${type}:${value}`],
      title,
      execute: async (token, signal) => {
        await updateSettingsWithToast({ [key]: value }, t, { token, signal });
        if (!signal.aborted) {
          onSuccess?.();
        }
      },
    });
  };
  return { request, save, close: () => setRequest(null) };
}
