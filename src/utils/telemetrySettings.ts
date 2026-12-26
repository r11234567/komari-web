export type TelemetryField = {
  key:
    | "metric_hot_window_minutes"
    | "metric_archive_retention_days"
    | "metric_archive_max_mib"
    | "metric_hot_budget_mib";
  label: string;
  fallback: number;
  min: number;
  max: number;
  allowZero?: boolean;
  unit: string;
};

export const telemetryFields: readonly TelemetryField[] = [
  { key: "metric_hot_window_minutes", label: "hot", fallback: 15, min: 1, max: 120, unit: "minutes" },
  { key: "metric_archive_retention_days", label: "archive", fallback: 30, min: 1, max: 3650, unit: "days" },
  { key: "metric_archive_max_mib", label: "archive_max_mib", fallback: 512, min: 64, max: 1048576, allowZero: true, unit: "mib" },
  { key: "metric_hot_budget_mib", label: "budget", fallback: 16, min: 4, max: 65536, unit: "mib" },
];

export function isValidTelemetryFieldValue(field: TelemetryField, value: number): boolean {
  if (!Number.isSafeInteger(value)) return false;
  if (field.allowZero && value === 0) return true;
  return value >= field.min && value <= field.max;
}
