import { GB_BYTES, GIB_BYTES, type CountingType, type TrafficUnit } from "./trafficQuota.ts";

// Provider billing uses the node's configured base unit (decimal GB or binary
// GiB). Keep input as decimal text until exact integer-byte conversion; never
// parseFloat/round a provider value silently.
export { GB_BYTES };
export type TrafficUsage = { up: number; down: number };
export const countingTypeLabels: Record<CountingType, string> = { sum: "上传 + 下载", max: "上下行较大值", min: "上下行较小值", up: "仅上传", down: "仅下载" };
export type TrafficPolicy = {
  traffic_reset_day: number | null;
  traffic_reset_time: string;
  traffic_reset_timezone: string;
  next_reset: string;
  versioned_policy?: boolean;
  pending?: { day: number; time: string; timezone: string; effective_at: string };
  accounted_through?: string;
  received_through?: string;
  gaps?: Array<{ start: string; end: string; kind: string; up_bytes: number; down_bytes: number }>;
};
export type CalibrationSnapshot = {
  cycle: string;
  cycle_start: string;
  cycle_end: string;
  raw: TrafficUsage;
  adjustment: TrafficUsage;
  effective: TrafficUsage;
  history_complete?: boolean;
  calibration_warning?: string;
  history?: Array<{
    calibration_id: string;
    mode?: string;
    billable_offset?: number;
    target_total?: number;
    target: TrafficUsage;
    adjustment: TrafficUsage;
    operator?: string;
    created_at: string;
    cutoff?: string;
    note?: string;
  }> | null;
};

export function defaultCalibrationEntryMode(snapshot: CalibrationSnapshot | undefined, hasRule: boolean): "total" | "directions" {
  const history = snapshot?.history ?? [];
  return hasRule && (history[0]?.mode?.startsWith("total:") || history.length === 0) ? "total" : "directions";
}

export function isAllocatedTotalCalibration(snapshot: CalibrationSnapshot | undefined): boolean {
  return Boolean(snapshot?.history?.[0]?.mode?.startsWith("total:") && !snapshot.calibration_warning);
}
export type CalibrationResponse = {
  available: boolean;
  cutoff_enabled?: boolean;
  counting_type?: CountingType | "";
  reason?: string;
  snapshot?: CalibrationSnapshot;
};

export function localMinute(date: Date) {
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 16);
}

export function trafficCutoff(value: string) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime()) || localMinute(date) !== value) {
    throw new Error("请输入有效的校准时间");
  }
  return date.toISOString();
}

export function trafficUnitToBytes(input: string, unit: TrafficUnit = "GB"): number {
  const value = input.trim();
  if (!/^\d+(?:\.\d{1,2})?$/.test(value)) {
    throw new Error(`请输入非负 ${unit} 数值，最多两位小数`);
  }
  if (unit === "GiB") {
    const bytes = Math.round(Number(value) * GIB_BYTES);
    if (!Number.isSafeInteger(bytes) || bytes < 0) throw new Error("流量数值超出支持范围");
    return bytes;
  }
  const [whole, fraction = ""] = value.split(".");
  const bytes = BigInt(whole) * 1_000_000_000n + BigInt(fraction.padEnd(2, "0")) * 10_000_000n;
  if (bytes > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error("流量数值超出支持范围");
  return Number(bytes);
}

export function bytesToTrafficUnit(bytes: number, unit: TrafficUnit = "GB"): string {
  if (!Number.isSafeInteger(bytes)) throw new Error("流量超出精确显示范围");
  const divisor = unit === "GiB" ? GIB_BYTES : GB_BYTES;
  return (bytes / divisor).toFixed(2);
}

export function gbToBytes(input: string): number {
  return trafficUnitToBytes(input, "GB");
}

export function bytesToGB(bytes: number): string {
  return bytesToTrafficUnit(bytes, "GB");
}

export function calibrationTargets(snapshot: CalibrationSnapshot, up: string, down: string, unit: TrafficUnit = "GB") {
  // Unedited rounded fields must preserve every byte of the original value.
  return {
    target_up: up.trim() === bytesToTrafficUnit(snapshot.effective.up, unit) ? snapshot.effective.up : trafficUnitToBytes(up, unit),
    target_down: down.trim() === bytesToTrafficUnit(snapshot.effective.down, unit) ? snapshot.effective.down : trafficUnitToBytes(down, unit),
  };
}

export function billableUsage(value: TrafficUsage, kind: CountingType): number {
  let result: number;
  switch (kind) {
    case "sum": result = value.up + value.down; break;
    case "up": result = value.up; break;
    case "down": result = value.down; break;
    case "min": result = Math.min(value.up, value.down); break;
    case "max": result = Math.max(value.up, value.down); break;
  }
  if (!Number.isSafeInteger(result) || result < 0) throw new Error("流量超出精确计费范围");
  return result;
}

export function calibrationTotalTarget(snapshot: CalibrationSnapshot, kind: CountingType, total: string, unit: TrafficUnit = "GB") {
  const current = billableUsage(snapshot.effective, kind);
  return { target_total: total.trim() === bytesToTrafficUnit(current, unit) ? current : trafficUnitToBytes(total, unit), counting_type: kind };
}

export function trafficResetPayload(day: string, clock: string, timezone: string) {
  if (!/^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(clock)) throw new Error("重置时间必须为有效时分");
  if (day !== "follow" && (!/^\d{1,2}$/.test(day) || Number(day) > 31)) throw new Error("重置日必须为 0–31");
  if (!timezone.trim()) throw new Error("请选择 UTC 偏移或时区");
  return {
    traffic_reset_day: day === "follow" ? null : Number(day),
    traffic_reset_time: clock.length === 5 ? `${clock}:00` : clock,
    traffic_reset_timezone: timezone.trim(),
  };
}

export async function trafficRequest<T>(url: string, signal: AbortSignal, body?: unknown): Promise<T> {
  const response = await fetch(url, {
    signal,
    ...(body === undefined ? {} : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
  });
  const payload = await response.json().catch(() => null);
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new Error(`请求失败 (${response.status})`);
  }
  const envelope = payload as { status?: unknown; message?: unknown; data?: unknown };
  if (!response.ok || envelope.status !== "success") {
    const message = typeof envelope.message === "string" && envelope.message ? envelope.message : `请求失败 (${response.status})`;
    throw new Error(message);
  }
  return envelope.data as T;
}
