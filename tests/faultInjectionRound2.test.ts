import assert from "node:assert/strict";
import test from "node:test";
import { buildHTTPFallbackURL, buildHTTPSRedirectURL, getHTTPSSettings, reloadHTTPSCertificate } from "../src/lib/https.ts";
import { getCloudflaredStatus } from "../src/lib/cloudflared.ts";
import { formatTicketTime, getBindAuthorizationExpiry } from "../src/utils/bindTicket.ts";
import { trafficRequest } from "../src/utils/trafficCalibration.ts";
import { computeReconnectDelayMs, RECONNECT_INITIAL_DELAY_MS, RECONNECT_MAX_DELAY_MS } from "../src/utils/reconnectBackoff.ts";
import { exportPollDelay } from "../src/utils/historyExport.ts";
import { metricSeriesToLiveRecords } from "../src/utils/liveMetricRecords.ts";
import { chartWindowHours, MAX_CHART_RETENTION_DAYS } from "../src/utils/chartWindows.ts";
import { METRIC_SERIES_COLORS, metricSeriesColor } from "../src/utils/metricSeries.ts";
import { safeBindReturnTo, safeLoginReturnTo, safeOAuthRedirectUrl } from "../src/utils/loginRedirect.ts";
import { resolveNegotiatedUploadChunkSize } from "../src/pages/terminal/fileManagerApi.ts";

test("P1: HTTP/HTTPS redirect builders block protocol-relative open redirects", () => {
  const fb = buildHTTPFallbackURL(
    "http://panel.local",
    { protocol: "https:", pathname: "//evil.com/x", search: "?a=1", hash: "#h" },
    "r1",
  );
  assert.equal(fb, "http://panel.local/evil.com/x?a=1&_komari_http_recovery=r1#h");

  const redir = buildHTTPSRedirectURL(
    "https://panel.local",
    { protocol: "http:", pathname: "//evil.com/x", search: "", hash: "" },
  );
  assert.equal(redir, "https://panel.local/evil.com/x");
});

test("P2: resolveNegotiatedUploadChunkSize clamps fallback chunkSize after adaptation", () => {
  const MiB = 1024 * 1024;
  assert.deepEqual(resolveNegotiatedUploadChunkSize(10 * MiB, null, 6 * MiB, true), {
    chunkSize: 6 * MiB,
    upperBound: 6 * MiB,
    ignoredReduction: false,
  });
  assert.deepEqual(resolveNegotiatedUploadChunkSize(10 * MiB, 512 * 1024, 6 * MiB, true), {
    chunkSize: 6 * MiB,
    upperBound: 6 * MiB,
    ignoredReduction: false,
  });
  assert.deepEqual(resolveNegotiatedUploadChunkSize(10 * MiB, null, 6 * MiB, false), {
    chunkSize: 10 * MiB,
    upperBound: 6 * MiB,
    ignoredReduction: false,
  });
});

test("P2: API wrappers reject 502 HTML and 200 null JSON without SyntaxError or TypeError", async (t) => {
  const htmlResponse = () => new Response("<html>502 Bad Gateway</html>", { status: 502, headers: { "Content-Type": "text/html" } });
  const nullResponse = () => Response.json(null, { status: 200 });
  const html200 = () => new Response("<html>ok</html>", { status: 200, headers: { "Content-Type": "text/html" } });
  const noStatusReload = () => Response.json({ status: "success", data: {} }, { status: 200 });

  const assertCleanError = async (fn: () => Promise<unknown>, label: string) => {
    await assert.rejects(
      fn,
      (err: unknown) => err instanceof Error && !(err instanceof SyntaxError) && !(err instanceof TypeError),
      label,
    );
  };

  for (const [name, factory] of [
    ["502 HTML", htmlResponse],
    ["200 null", nullResponse],
    ["200 HTML", html200],
  ] as const) {
    t.mock.method(globalThis, "fetch", async () => factory());
    await assertCleanError(() => getCloudflaredStatus(), `cloudflared ${name}`);
    await assertCleanError(() => getHTTPSSettings(), `https settings ${name}`);
    await assertCleanError(() => reloadHTTPSCertificate("", new AbortController().signal), `https reload ${name}`);
    await assertCleanError(() => getBindAuthorizationExpiry(new AbortController().signal), `bindTicket ${name}`);
    await assertCleanError(() => trafficRequest("/api/test", new AbortController().signal), `trafficRequest ${name}`);
  }
  t.mock.method(globalThis, "fetch", async () => noStatusReload());
  await assertCleanError(() => reloadHTTPSCertificate("", new AbortController().signal), "https reload missing status");
});

test("P2: reconnect backoff and export poll delay never propagate NaN", () => {
  const d1 = computeReconnectDelayMs(Number.NaN);
  assert.ok(Number.isFinite(d1) && d1 >= RECONNECT_INITIAL_DELAY_MS && d1 <= RECONNECT_MAX_DELAY_MS);
  const d2 = computeReconnectDelayMs(1, () => Number.NaN);
  assert.ok(Number.isFinite(d2) && d2 >= RECONNECT_INITIAL_DELAY_MS && d2 <= RECONNECT_MAX_DELAY_MS);
  assert.equal(exportPollDelay(true, Number.NaN), 5_000);
  assert.equal(exportPollDelay(false, Number.POSITIVE_INFINITY), 30_000);
});

test("P2: metricSeriesToLiveRecords handles null points and non-string device_id", () => {
  const records = metricSeriesToLiveRecords([
    { metric_key: "cpu.usage", points: null as any },
    {
      metric_key: "gpu.device.usage",
      tags: { device_id: 2 as any, device_name: "GPU B" },
      points: [{ time: "2026-12-27T00:00:00Z", value: 42 }],
    },
    {
      metric_key: "gpu.device.usage",
      tags: { device_id: 1 as any, device_name: "GPU A" },
      points: [{ time: "2026-12-27T00:00:00Z", value: 10 }],
    },
  ]);
  assert.equal(records.length, 1);
  assert.deepEqual(records[0].gpu?.detailed_info.map((d) => d.name), ["GPU A", "GPU B"]);
});

test("P2: chartWindowHours caps huge retentionDays", () => {
  const windows = chartWindowHours(365_000);
  assert.equal(Math.max(...windows), MAX_CHART_RETENTION_DAYS * 24);
  assert.ok(windows.length < 300, `expected bounded window count, got ${windows.length}`);
});

test("P3: formatTicketTime, metricSeriesColor, and redirect helpers handle edge cases", () => {
  assert.equal(formatTicketTime(Number.NaN), "00:00");
  assert.equal(formatTicketTime(-5), "00:00");
  assert.equal(formatTicketTime(65.9), "01:05");
  assert.equal(formatTicketTime(Number.POSITIVE_INFINITY), "00:00");

  assert.equal(metricSeriesColor(Number.NaN), METRIC_SERIES_COLORS[0]);
  assert.equal(metricSeriesColor(-1), METRIC_SERIES_COLORS[0]);
  assert.equal(metricSeriesColor(1.5), METRIC_SERIES_COLORS[1]);
  assert.match(metricSeriesColor(20), /^hsl\(\d+ 68% 48%\)$/);

  assert.equal(safeLoginReturnTo("/bind/../../etc"), "/admin/dashboard");
  assert.equal(safeBindReturnTo("/bind/../../etc"), "/bind");
  assert.equal(safeOAuthRedirectUrl("https://user:pass@evil.com"), "/api/oauth");
  assert.equal(safeOAuthRedirectUrl("https://accounts.example/oauth"), "https://accounts.example/oauth");
});
