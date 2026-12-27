export type BillingCurrency = "CNY" | "USD";
export type BillingNativeCurrency = "CNY" | "USD" | "EUR" | "GBP" | "CAD" | "HKD";

export type AmountBreakdown = {
  base: string;
  extra: string;
  other?: string;
  one_time?: string;
  total: string;
};

export type BillingFXState = {
  status: "latest" | "cached" | "expired" | "unavailable";
  provider?: string;
  fetched_at?: string;
};

export type BillingPeriod = {
  period: string;
  base: string;
  extra: string;
  other: string;
  one_time?: string;
  total: string;
  status?: "in_progress" | "settled" | "no_record" | "projected";
  server_count?: number;
  year_over_year?: string | null;
};

export type BillingOverview = {
  currency: BillingCurrency;
  timezone: string;
  coverage_start?: string | null;
  fx: BillingFXState;
  summary: {
    today: AmountBreakdown;
    month: AmountBreakdown;
    year: AmountBreakdown;
    remaining_value: string;
    expiring_within_30_days: number;
  };
  monthly_trend: BillingPeriod[];
  pending_fx_entries: number;
  month_composition: AmountBreakdown & {
    base_percent: string;
    extra_percent: string;
    other_percent: string;
    one_time_percent?: string;
  };
};

export type BillingServer = {
  client: string;
  name: string;
  region: string;
  group: string;
  original_amount: string;
  original_currency: string;
  currency_valid: boolean;
  billing_cycle_days: number;
  billing_status: "free" | "unconfigured" | "one_time" | "recurring";
  daily_average?: string | null;
  monthly_average?: string | null;
  yearly_average?: string | null;
  month_base: string;
  month_extra: string;
  month_total: string;
  expired_at?: string | null;
  expiry_timezone?: string;
  remaining_days?: number | null;
  remaining_value?: string | null;
};

export type BillingPageInfo = {
  page: number;
  page_size: number;
  total: number;
  pages: number;
};

export type BillingServerPage = {
  currency: BillingCurrency;
  items: BillingServer[];
  pagination: BillingPageInfo;
  regions?: string[];
  groups?: string[];
};

export type BillingPeriodPage = {
  currency: BillingCurrency;
  coverage_start?: string | null;
  items: BillingPeriod[];
  summary: AmountBreakdown;
  monthly_average?: string;
  yearly_average?: string;
  available_years: number[];
  pagination: BillingPageInfo;
};

export type BillingEntry = {
  id: number;
  client: string;
  client_name: string;
  type: string;
  category: string;
  day: string;
  occurred_at: string;
  original_amount: string;
  original_currency: string;
  converted_amount?: string | null;
  converted_currency: BillingCurrency;
  pending_fx: boolean;
  reversal_of?: number | null;
  note: string;
  operator: string;
  voidable: boolean;
  voided: boolean;
};

export type BillingEntryPage = {
  currency: BillingCurrency;
  items: BillingEntry[];
  pagination: BillingPageInfo;
};

type APIEnvelope<T> = {
  status: "success" | "error";
  message?: string;
  data?: T;
};

export const BILLING_CURRENCY_STORAGE_KEY =
  "komari:admin:billing:display-currency";

export const billingCurrencies: BillingCurrency[] = ["CNY", "USD"];
export const billingNativeCurrencies: BillingNativeCurrency[] = [
  "CNY",
  "USD",
  "EUR",
  "GBP",
  "CAD",
  "HKD",
];

const currencySymbols: Record<string, string> = {
  CNY: "¥",
  USD: "$",
  CAD: "C$",
  HKD: "HK$",
  "HK$": "HK$",
  EUR: "€",
  GBP: "£",
  "¥": "¥",
  "￥": "¥",
  $: "$",
  "€": "€",
  "£": "£",
  "C$": "C$",
  "CA$": "C$",
};

export function billingCurrencySymbol(currency: string): string {
  const raw = currency.trim();
  if (!raw) return "";
  return currencySymbols[raw] || currencySymbols[raw.toUpperCase()] || raw;
}

const billingSnapshots = new Map<string, unknown>();
const billingPending = new Map<string, Promise<unknown>>();
const billingSnapshotLimit = 40;
let billingCacheGeneration = 0;

export function getBillingSnapshot<T>(url: string): T | null {
  if (!url) return null;
  return (billingSnapshots.get(url) as T | undefined) ?? null;
}

export function resetBillingCache() {
  billingCacheGeneration += 1;
  billingSnapshots.clear();
  billingPending.clear();
}

export function readStoredBillingCurrency(): BillingCurrency {
  try {
    if (typeof localStorage === "undefined") return "CNY";
    const stored = localStorage.getItem(BILLING_CURRENCY_STORAGE_KEY);
    return billingCurrencies.includes(stored as BillingCurrency)
      ? (stored as BillingCurrency)
      : "CNY";
  } catch {
    return "CNY";
  }
}

export async function billingRequest<T>(
  path: string,
  init?: RequestInit,
): Promise<T> {
  const generation = billingCacheGeneration;
  const response = await fetch(path, { cache: "no-store", ...init });
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new Error(`HTTP ${response.status}`);
  }
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new Error(`Invalid response payload (HTTP ${response.status})`);
  }
  const envelope = payload as APIEnvelope<T>;
  if (!response.ok || envelope.status !== "success" || envelope.data === undefined) {
    throw new Error(envelope.message || `HTTP ${response.status}`);
  }
  const method = String(init?.method || "GET").toUpperCase();
  if (method === "GET" && generation === billingCacheGeneration) {
    billingSnapshots.delete(path);
    billingSnapshots.set(path, envelope.data);
    if (billingSnapshots.size > billingSnapshotLimit) {
      const oldest = billingSnapshots.keys().next().value;
      if (oldest !== undefined) billingSnapshots.delete(oldest);
    }
  }
  return envelope.data;
}

export async function requestBillingCached<T>(url: string): Promise<T> {
  const existing = billingPending.get(url);
  if (existing) return existing as Promise<T>;
  const request = billingRequest<T>(url).finally(() => {
    if (billingPending.get(url) === request) billingPending.delete(url);
  });
  billingPending.set(url, request);
  return request;
}

export async function prefetchBillingCenter(): Promise<void> {
  const currency = readStoredBillingCurrency();
  const overviewURL = billingQuery("/api/admin/billing/overview", { currency });
  if (!getBillingSnapshot(overviewURL)) {
    await requestBillingCached(overviewURL);
  }
}

export function billingQuery(
  path: string,
  values: Record<string, string | number | readonly string[] | undefined>,
): string {
  const params = new URLSearchParams();
  Object.entries(values).forEach(([key, value]) => {
    if (value === undefined || value === "") return;
    if (Array.isArray(value)) {
      if (value.length > 0) params.set(key, value.join(","));
      return;
    }
    params.set(key, String(value));
  });
  const query = params.toString();
  return query ? `${path}?${query}` : path;
}

export function beijingBillingMonth(date = new Date()): string {
  return new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
  }).format(date);
}

export function billingMonthKeys(year: string, month: string): string[] {
  return month ? [`${year}-${month}`] : Array.from(
    { length: 12 },
    (_, index) => `${year}-${String(index + 1).padStart(2, "0")}`,
  );
}

export function billingPeriodRange(period: string): { from: string; to: string } {
  if (/^\d{4}$/.test(period)) {
    return { from: `${period}-01-01`, to: `${period}-12-31` };
  }
  const match = period.match(/^(\d{4})-(0[1-9]|1[0-2])$/);
  if (!match) {
    throw new RangeError(`Invalid billing period: ${period}`);
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const end = new Date(Date.UTC(year, month, 0));
  return {
    from: `${match[1]}-${match[2]}-01`,
    to: `${match[1]}-${match[2]}-${String(end.getUTCDate()).padStart(2, "0")}`,
  };
}

export function formatBillingMoney(
  amount: string | null | undefined,
  currency: string,
  fractionDigits = 2,
): string {
  if (amount == null || amount === "") return "--";
  const match = amount.trim().match(/^(-?)(\d+)(?:\.(\d+))?$/);
  if (!match) return `${amount} ${currency}`;
  const [, sign, whole, rawFraction = ""] = match;
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const fraction = rawFraction.padEnd(fractionDigits, "0").slice(0, fractionDigits);
  const decimal = fractionDigits > 0 ? `.${fraction}` : "";
  const raw = currency.trim();
  const prefix =
    currencySymbols[raw] || currencySymbols[raw.toUpperCase()] || `${raw} `;
  return `${sign}${prefix}${grouped}${decimal}`;
}

export function billingCycleText(days: number): string {
  if (days === -1) return "一次性";
  if (days >= 27 && days <= 32) return "月付";
  if (days >= 87 && days <= 95) return "季付";
  if (days >= 175 && days <= 185) return "半年付";
  if (days >= 360 && days <= 370) return "年付";
  return `${days} 天`;
}

export function billingDate(value?: string | null): string {
  if (!value) return "--";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(undefined, {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

export function billingDateTime(value?: string | null, locale?: string): string {
  if (!value) return "--";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(locale, {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

export function billingStatusLabel(status: BillingPeriod["status"]): string {
  if (status === "in_progress") return "进行中";
  if (status === "projected") return "预计";
  if (status === "settled") return "已结算";
  if (status === "no_record") return "无记录";
  return "--";
}

export function billingTypeLabel(type: string): string {
  const labels: Record<string, string> = {
    base_accrual: "基础费用",
    traffic_reset: "流量重置",
    ip_change: "更换IP",
    adjustment: "一次性费用",
    reversal: "冲销",
    voided: "已作废",
  };
  return labels[type] || type;
}

export type BillingPolicy = { expired_at: string | null; expiry_timezone: string; expiry_local_datetime: string };

export function isLongTermExpiry(value?: string | null): boolean {
  if (!value) return true;
  const date = new Date(value);
  return !Number.isFinite(date.getTime()) || date.getUTCFullYear() < 2 || date.getUTCFullYear() > 2200;
}

export function remainingExpiryDays(value?: string | null, now = Date.now()): number | null {
  return isLongTermExpiry(value) ? null : Math.max(0, Math.ceil((new Date(value!).getTime() - now) / 86400000));
}

export function formatExpiry(value?: string | null, timezone = "Asia/Shanghai"): string {
  if (isLongTermExpiry(value)) return "长期";
  try {
    return new Intl.DateTimeFormat("sv-SE", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).format(new Date(value!)) + " " + timezone;
  } catch { return new Date(value!).toISOString(); }
}

// Omit an untouched expiry so subsecond precision and ambiguous DST instants survive unrelated edits.
export function expiryEditPayload(policy: BillingPolicy, local: string, zone: string): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  if (zone !== policy.expiry_timezone) result.expiry_timezone = zone.trim();
  if (local !== policy.expiry_local_datetime) {
    if (!local) result.expired_at = null;
    else {
      const precise = local.length === 16 ? local + ":00" : local;
      if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(precise)) throw new Error("到期时间需精确到秒");
      result.expiry_local_datetime = precise;
      result.expiry_timezone = zone.trim();
    }
  } else if (zone !== policy.expiry_timezone && local) {
    // Changing timezone keeps the displayed wall clock, matching an explicit editor choice.
    result.expiry_local_datetime = local;
  }
  return result;
}
