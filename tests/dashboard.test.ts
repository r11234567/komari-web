import assert from "node:assert/strict";
import test from "node:test";

import {
  dashboardBillingPlotValue,
  dashboardLocalStorageTotal,
  dashboardOnlinePercent,
  dashboardRuntimeStorageTotal,
  dashboardTrafficAxisWidth,
  dashboardTrafficPlot,
  shortDashboardDay,
  isAbortError,
  type DashboardData,
} from "../src/utils/dashboard.ts";

test("keeps the 24-hour grid and renders missing quarter hours as null", () => {
  const step = 15 * 60 * 1000;
  const latest = Date.UTC(2026, 10, 24, 13, 45);
  const rows = [
    { hour: "13:30", timestamp: latest - step, up: 0, down: 0 },
    { hour: "13:45", timestamp: latest, up: 100, down: 60 },
  ];
  const status = {
    buckets: rows, coverage: "partial", intervalSeconds: 900, requestedIntervalSeconds: 900,
    catchingUp: false, missingClients: 0, warning: "minute_history_unavailable",
  };
  const plotted = dashboardTrafficPlot(rows, status);
  assert.equal(plotted.length, 96);
  assert.equal(plotted[0].timestamp, latest - 95 * step);
  assert.equal(plotted[93].up, null);
  assert.equal(plotted[94].up, 0);
  assert.deepEqual(plotted.slice(94), rows);
  assert.equal(dashboardTrafficPlot(rows, { ...status, intervalSeconds: 3600 }), rows);
});

test("billing plot preserves real zero and leaves unavailable days as gaps", () => {
  const day = { day: "2026-11-11", up: 1, down: 2, billable: 3 };
  assert.equal(dashboardBillingPlotValue(day), 3);
  assert.equal(dashboardBillingPlotValue({ ...day, billable: 0 }), 0);
  assert.equal(dashboardBillingPlotValue({ ...day, available: false }), null);
  assert.equal(dashboardBillingPlotValue({ ...day, available: true }), 3);
});
import {
  dashboardAlertCategoryPath,
  dashboardAlertDetailPath,
  formatBillingAlertStatus,
} from "../src/utils/adminAlertFilters.ts";

const sample = {
  servers: { total: 4, online: 3, offline: 1, offline_nodes: [] },
  resources: { cpu: [], memory: [], disk: [] },
  traffic: {
    today_up: 1,
    today_down: 2,
    today_billable: 2,
    hourly: [],
    daily: [],
    history_ready: true,
  },
  database: {
    type: "sqlite",
    size: 10,
    main: { driver: "sqlite", location: "local", size: 10 },
    monitoring: { driver: "sqlite", location: "local", size: 20 },
    local_total: 30,
  },
  storage: {
    database_files: 20,
    wal: 8,
    shm: 2,
    retention_days: 30,
    last_compacted_at: null,
  },
  return_route: {
    tasks: 3,
    active: 2,
    healthy: 1,
    switched: 1,
    abnormal: 0,
    recent_events: 1,
  },
  generated_at: "2026-07-31T08:00:00Z",
} satisfies DashboardData;

test("derives dashboard totals without altering source values", () => {
  assert.equal(dashboardOnlinePercent(sample), 75);
  assert.equal(dashboardLocalStorageTotal(sample), 30);
  assert.equal(dashboardRuntimeStorageTotal(sample), 10);
  assert.equal(
    dashboardLocalStorageTotal(sample),
    sample.storage.database_files + dashboardRuntimeStorageTotal(sample),
  );
  assert.equal(dashboardOnlinePercent({ ...sample, servers: { ...sample.servers, total: 0 } }), 0);
});

test("uses the visible storage breakdown when a stale aggregate disagrees", () => {
  assert.equal(
    dashboardLocalStorageTotal({
      ...sample,
      database: { ...sample.database, local_total: 999 },
    }),
    30,
  );
});

test("falls back to the local main database when a combined size is unavailable", () => {
  assert.equal(
    dashboardLocalStorageTotal({
      ...sample,
      database: { ...sample.database, local_total: null },
    }),
    10,
  );
});

test("formats Beijing ledger day keys for chart labels", () => {
  assert.match(shortDashboardDay("2026-07-31", "zh-CN"), /7.*31/);
  assert.equal(shortDashboardDay("invalid", "zh-CN"), "invalid");
});

test("reserves enough chart space for complete traffic labels on desktop and mobile", () => {
  const value = 558.79 * 1024 ** 3;
  const sixDigitGigabytes = 1001.55 * 1024 ** 3;
  assert.ok(dashboardTrafficAxisWidth([value]) > 58);
  assert.equal(dashboardTrafficAxisWidth([]), 68);
  assert.ok(dashboardTrafficAxisWidth([sixDigitGigabytes]) >= 68); // Decimal formatter promotes the label to TB.
  assert.ok(dashboardTrafficAxisWidth([Number.MAX_VALUE]) <= 104);
});

test("dashboard alert links preserve category and exact target filters", () => {
  assert.equal(dashboardAlertCategoryPath("offline"), "/admin/servers?alert=offline");
  assert.equal(
    dashboardAlertCategoryPath("latency_loss"),
    "/admin/notification/ping-loss?state=active",
  );
  assert.equal(
    dashboardAlertCategoryPath("return_route"),
    "/admin/return-route?state=switched",
  );
  assert.equal(
    dashboardAlertDetailPath("latency_loss", {
      title: "loss",
      node_uuid: "00000000-0000-4000-8000-000000000014",
      task_id: 7,
    }),
    "/admin/notification/ping-loss?node=00000000-0000-4000-8000-000000000014&task=7",
  );
  assert.equal(
    dashboardAlertDetailPath("return_route", { title: "route", task_id: 9 }),
    "/admin/return-route?task=9",
  );
});

test("billing alert labels distinguish overdue and upcoming states", () => {
  const now = Date.parse("2026-08-08T00:00:00Z");
  assert.equal(formatBillingAlertStatus("2026-08-11T00:00:00Z", "zh-CN", now), "3 天后到期");
  assert.equal(formatBillingAlertStatus("2026-08-07T12:00:00Z", "zh-CN", now), "已到期 1 天");
});

test("isAbortError correctly identifies Connect and DOM abort errors", () => {
  assert.equal(isAbortError(new DOMException("The operation was aborted", "AbortError")), true);
  assert.equal(isAbortError(new Error("[canceled] signal is aborted without reason")), true);
  assert.equal(isAbortError(new Error("Network request aborted")), true);
  assert.equal(isAbortError({ code: 1, message: "signal is aborted" }), true);
  assert.equal(isAbortError(new Error("Database connection failed")), false);
  assert.equal(isAbortError(null), false);
  assert.equal(isAbortError(undefined), false);
});
test("latency alert links retain a full-width ping task ID", () => {
  assert.equal(
    dashboardAlertDetailPath("latency_loss", {
      title: "loss", node_uuid: "node-1", task_id: "18446744073709551615",
    }),
    "/admin/notification/ping-loss?node=node-1&task=18446744073709551615",
  );
  assert.equal(
    dashboardAlertDetailPath("latency_loss", {
      title: "ping latency high", node_uuid: "node-1", task_id: "18446744073709551615",
    }),
    "/admin/notification/ping-loss?node=node-1&task=18446744073709551615&type=latency",
  );
});
