import { useSettings } from "@/lib/api";
import { isValidTelemetryFieldValue, telemetryFields, type TelemetryField } from "@/utils/telemetrySettings";
import { Button, Flex, Text, TextField } from "@radix-ui/themes";
import { Save } from "lucide-react";
import React from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { SettingCard } from "./SettingCard";

export function DownsamplingCard() {
  const { t } = useTranslation();
  const { settings, loading, error, updateMultipleSettings } = useSettings();
  const [draft, setDraft] = React.useState<Record<string, number>>({});
  const [saving, setSaving] = React.useState(false);
  const value = (field: TelemetryField) => {
    if (draft[field.key] !== undefined) return draft[field.key];
    const raw = settings[field.key];
    if (raw === undefined || raw === null) return field.fallback;
    const saved = Number(raw);
    return field.key === "metric_hot_budget_mib" && (saved === 0 || saved === 1024) ? field.fallback : saved;
  };
  const save = async () => {
    const changes: Record<string, number> = {};
    for (const field of telemetryFields) {
      const next = value(field);
      if (!isValidTelemetryFieldValue(field, next)) {
        toast.error(t("settings.telemetry.invalid"));
        return;
      }
      changes[field.key] = next;
    }
    setSaving(true);
    try {
      await updateMultipleSettings(changes); setDraft({});
      toast.success(t("settings.settings_saved"));
    } catch (cause) {
      toast.error(cause instanceof Error ? cause.message : String(cause));
    } finally { setSaving(false); }
  };
  return (
    <SettingCard title={t("settings.telemetry.title")} description={t("settings.telemetry.description")} direction="column">
      <Flex direction="column" gap="3" className="w-full pt-3">
        {error && <Text color="red">{error}</Text>}
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-4">
          {telemetryFields.map((field) => (
            <Flex key={field.key} direction="column" gap="1">
              <Text as="label" htmlFor={field.key} size="2" weight="medium">{t(`settings.telemetry.${field.label}`)}</Text>
              <TextField.Root
                id={field.key}
                type="number"
                min={field.allowZero ? 0 : field.min}
                max={field.max}
                step="1"
                value={String(value(field))}
                disabled={loading || saving}
                onChange={(event) => setDraft((current) => ({ ...current, [field.key]: Number(event.target.value) }))}
              >
                <TextField.Slot side="right">{t(`settings.telemetry.${field.unit}`)}</TextField.Slot>
              </TextField.Root>
            </Flex>
          ))}
        </div>
        <Text size="1" color="gray">{t("settings.telemetry.archive_max_mib_hint")}</Text>
        <Text size="1" color="gray">{t("settings.telemetry.precision")}</Text>
        <Text size="1" color="gray">{t("settings.telemetry.retention_notice")}</Text>
        <Flex justify="end"><Button disabled={loading || saving} onClick={() => void save()}><Save size={16} />{t("common.save")}</Button></Flex>
      </Flex>
    </SettingCard>
  );
}
