export type CountingType = "sum" | "max" | "min" | "up" | "down";
export type TrafficUnit = "GB" | "GiB";

export const GB_BYTES = 1_000_000_000;
export const GIB_BYTES = 1_073_741_824;
const MIB_BYTES = 1_048_576;
const DECIMAL_STEP_BYTES = 10_000_000; // 0.01 GB

export function isTrafficCountingType(value: unknown): value is CountingType {
  return value === "sum" || value === "max" || value === "min" || value === "up" || value === "down";
}

export function trafficUnitFromLimitBytes(bytes?: number | null): TrafficUnit {
  if (bytes == null || !Number.isSafeInteger(bytes) || bytes <= 0) return "GB";
  if (bytes % GIB_BYTES === 0) return "GiB";
  if (bytes % GB_BYTES === 0) return "GB";
  if (bytes % MIB_BYTES === 0 && bytes % DECIMAL_STEP_BYTES !== 0) return "GiB";
  if (
    bytes % DECIMAL_STEP_BYTES !== 0 &&
    Math.round(Number((bytes / GIB_BYTES).toFixed(2)) * GIB_BYTES) === bytes
  ) {
    return "GiB";
  }
  return "GB";
}

// Billing GB is decimal, matching provider calibration. Explicit GiB remains
// available for providers that really bill in binary units. Other resource
// parsers (RAM, disks, transfer rates) are intentionally independent.
export function parseTrafficQuota(input: string): number | null {
  const match = /^([0-9]+(?:\.[0-9]+)?(?:e[+-]?[0-9]+)?(?:\s*\*\s*[0-9]+(?:\.[0-9]+)?(?:e[+-]?[0-9]+)?)*)\s*(B|[KMGTPE]i?B|[KMGTPE])?$/i.exec(input.trim());
  if (!match) return null;
  const unit = (match[2] ?? "B").toUpperCase();
  const power = "BKMGTPE".indexOf(unit[0]);
  const multiplier = (unit.includes("I") ? 1024 : 1000) ** power;
  const bytes = Math.round(match[1].split("*").reduce((value, part) => value * Number(part.trim()), 1) * multiplier);
  return Number.isSafeInteger(bytes) && bytes >= 0 ? bytes : null;
}

// Editing and saving an unrelated field must never round an existing quota.
export function trafficQuotaInput(bytes: number, unit?: TrafficUnit): string {
  if (!Number.isSafeInteger(bytes) || bytes < 0) return "0 GB";
  const resolvedUnit = unit ?? trafficUnitFromLimitBytes(bytes);
  if (resolvedUnit === "GiB" && bytes > 0) {
    const value = BigInt(bytes);
    if (bytes % MIB_BYTES === 0) {
      const whole = value / BigInt(GIB_BYTES);
      const remMiB = (value % BigInt(GIB_BYTES)) / BigInt(MIB_BYTES);
      const fraction = String(remMiB * 9_765_625n).padStart(10, "0").replace(/0+$/, "");
      return `${whole}${fraction ? "." + fraction : ""} GiB`;
    }
    const rounded = Number((bytes / GIB_BYTES).toFixed(2));
    if (Math.round(rounded * GIB_BYTES) === bytes) {
      return `${String(rounded)} GiB`;
    }
  }
  const value = BigInt(bytes);
  const whole = value / 1_000_000_000n;
  const fraction = String(value % 1_000_000_000n).padStart(9, "0").replace(/0+$/, "");
  return `${whole}${fraction ? "." + fraction : ""} GB`;
}
