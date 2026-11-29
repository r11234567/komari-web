export interface DashboardOfflineNode {
  uuid: string;
  name: string;
  region: string;
  last_seen: string | null;
}

export interface DashboardTrafficDay {
  day: string;
  up: number;
  down: number;
  billable: number;
  available?: boolean;
}

export interface DashboardTrafficTrend {
  buckets: DashboardTrafficBucket[];
  coverage: string;
  intervalSeconds: number;
  requestedIntervalSeconds: number;
  accountingThrough?: string;
  dataEnd?: string;
  catchingUp: boolean;
  missingClients: number;
  warning?: string;
}

export function dashboardBillingPlotValue(day: DashboardTrafficDay): number | null {
  return day.available === false ? null : day.billable;
}

export interface DashboardTrafficBucket {
  hour: string;
  timestamp: number;
  up: number;
  down: number;
}

export function dashboardTrafficPlot(trend: DashboardTrafficBucket[], status?: DashboardTrafficTrend | null) {
  if (status?.warning !== "minute_history_unavailable" || status.intervalSeconds !== status.requestedIntervalSeconds || !trend.length) {
    return trend;
  }
  const first = trend[0].timestamp;
  const step = status.intervalSeconds * 1000;
  const count = Math.ceil(24 * 60 * 60 * 1000 / step);
  if (step <= 0 || count > 2048 || count <= trend.length) return trend;
  return [
    ...Array.from({ length: count - trend.length }, (_, index) => ({
      timestamp: first - (count - trend.length - index) * step,
      up: null,
      down: null,
    })),
    ...trend,
  ];
}
export interface DashboardTrafficRankItem {
  uuid: string;
  name: string;
  up: number;
  down: number;
  billable: number;
  detail_url?: string;
}

export interface DashboardDatabaseFiles {
  database: number;
  wal: number;
  shm: number;
}

export interface DashboardDatabaseStatus {
  driver: string;
  location: string;
  size: number | null;
  files?: DashboardDatabaseFiles;
  error?: string;
}

export interface DashboardReturnRouteEvent {
  id: number;
  task_name: string;
  node_name: string;
  expected_line: string;
  from_line: string;
  to_line: string;
  kind: string;
  occurred_at: string;
}

export interface DashboardReturnRouteStatus {
  tasks: number;
  active: number;
  healthy: number;
  switched: number;
  abnormal: number;
  recent_events: number;
  latest_event?: DashboardReturnRouteEvent;
  error?: string;
}

export interface DashboardAlertLatest {
  title: string;
  node_name?: string;
  node_uuid?: string;
  task_id?: string;
  task_name?: string;
  occurred_at?: string;
  due_at?: string;
}

export type DashboardAlertKind =
  | "offline"
  | "resource"
  | "latency_loss"
  | "traffic"
  | "return_route"
  | "billing";

export interface DashboardAlertAffectedItem extends DashboardAlertLatest {
  kind: DashboardAlertKind;
}

export interface DashboardAlertItemsResponse {
  kind: DashboardAlertKind;
  items: DashboardAlertAffectedItem[];
  generated_at: string;
}

export interface DashboardAlertSummary {
  current: number;
  affected_nodes: number;
  recovered_today: number;
  latest_alert?: DashboardAlertLatest;
  error?: string;
}

export interface DashboardAlerts {
  resource: DashboardAlertSummary;
  offline: DashboardAlertSummary;
  latency_loss: DashboardAlertSummary;
  traffic: DashboardAlertSummary;
  return_route: DashboardAlertSummary;
  billing: DashboardAlertSummary;
}

export interface DashboardLatencyPoint {
  time: string;
  average: number;
}

export interface DashboardLatencySummary {
  average: number;
  targets: number;
  points: DashboardLatencyPoint[];
  ranking: DashboardLatencyRankItem[];
  jitter_ranking: DashboardLatencyJitterRankItem[];
  jitter_error?: string;
  error?: string;
}

export interface DashboardLatencyRankItem {
  uuid: string;
  name: string;
  average: number;
  detail_url?: string;
}

export interface DashboardLatencyJitterRankItem {
  uuid: string;
  name: string;
  previous: number;
  current: number;
  delta: number;
  detail_url?: string;
}

export interface DashboardPacketLossRankItem {
  uuid: string;
  name: string;
  task_id: string;
  task_name: string;
  loss_rate: number;
  lost: number;
  total: number;
  valid: number;
  detail_url?: string;
}

export interface DashboardResourceRankItem {
  uuid: string;
  name: string;
  cpu: number;
  memory: number;
  disk: number;
  detail_url?: string;
}

export interface DashboardResourceSummary {
  cpu: DashboardResourceRankItem[];
  memory: DashboardResourceRankItem[];
  disk: DashboardResourceRankItem[];
}

export interface DashboardData {
  servers: {
    total: number;
    online: number;
    offline: number;
    offline_nodes: DashboardOfflineNode[];
  };
  resources: DashboardResourceSummary;
  database: {
    type: string;
    size: number;
    main: DashboardDatabaseStatus;
    monitoring: DashboardDatabaseStatus;
    local_total: number | null;
  };
  storage: {
    database_files: number;
    wal: number;
    shm: number;
    retention_days: number;
    last_compacted_at: string | null;
  };
  return_route: DashboardReturnRouteStatus;
  alerts: DashboardAlerts;
  generated_at: string;
}

export interface DashboardChartsData {
  traffic: {
    today_up: number;
    today_down: number;
    today_billable: number;
    hourly: DashboardTrafficBucket[];
    daily: DashboardTrafficDay[];
    ranking: DashboardTrafficRankItem[];
    history_ready: boolean;
    error?: string;
    today_error?: string;
    trend_error?: string;
    ranking_error?: string;
    accounting_through?: string;
    catching_up?: boolean;
    trend_coverage?: string;
  };
  latency: DashboardLatencySummary;
  packet_loss: {
    window_minutes: number;
    ranking: DashboardPacketLossRankItem[];
    error?: string;
  };
  generated_at: string;
}

export function dashboardLocalStorageTotal(data: DashboardData): number | null {
  const measuredTotal = data.storage.database_files + data.storage.wal + data.storage.shm;
  if (typeof data.database.local_total === "number") {
    return measuredTotal;
  }
  if (data.database.main.location === "local") {
    return data.database.main.size;
  }
  return null;
}

export function dashboardRuntimeStorageTotal(data: DashboardData): number {
  return data.storage.wal + data.storage.shm;
}

export function dashboardOnlinePercent(data: DashboardData): number {
  if (data.servers.total <= 0) return 0;
  return Math.round((data.servers.online / data.servers.total) * 100);
}

export function shortDashboardDay(day: string, locale: string): string {
  const parsed = new Date(`${day}T00:00:00+08:00`);
  if (Number.isNaN(parsed.getTime())) return day;
  return new Intl.DateTimeFormat(locale, {
    month: "numeric",
    day: "numeric",
    timeZone: "Asia/Shanghai",
  }).format(parsed);
}

export function dashboardTrafficAxisWidth(values: readonly number[], locale = "en"): number {
  const longestLabel = values.reduce((longest, value) => {
    if (!Number.isFinite(value)) return longest;
    const label = evidenceByteLabel(Math.max(0, value), locale).replace(" ", "");
    return Math.max(longest, label.length);
  }, 0);
  return Math.min(104, Math.max(68, longestLabel * 8 + 16));
}

export function isAbortError(error: unknown): boolean {
  if (!error) return false;
  if (typeof DOMException !== "undefined" && error instanceof DOMException && error.name === "AbortError") {
    return true;
  }
  if (error instanceof Error) {
    if (error.name === "AbortError") return true;
    const lower = error.message.toLowerCase();
    if (lower.includes("[canceled]") || lower.includes("aborted")) return true;
  }
  if (typeof error === "object" && error !== null) {
    const code = (error as { code?: unknown }).code;
    if (code === 1 || code === "canceled") return true;
  }
  return false;
}

import { evidenceByteLabel } from "./trafficEvidence.ts";
