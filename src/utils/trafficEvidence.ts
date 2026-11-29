import type { TrafficEvidenceCoverage, TrafficEvidenceHour } from "@komari/proto/komari/metrics/v1/metrics_pb";

export const HOUR = 3_600;
export const FRESH_SECONDS = 150;
export const hourStart = (seconds: number) => Math.floor(seconds / HOUR) * HOUR;

export function hourBuckets(rows: TrafficEvidenceHour[], now: number, count: number) {
  const current = hourStart(now);
  const byStart = new Map(rows.map((row) => [Number(row.hourUtc?.seconds), row]));
  return Array.from({ length: count }, (_, i) => {
    const start = current - (count - 1 - i) * HOUR;
    return { start, row: byStart.get(start) };
  });
}

export function evidenceBytes(row?: TrafficEvidenceHour) {
  const rx = row?.observed?.rxBytes ?? 0n;
  const tx = row?.observed?.txBytes ?? 0n;
  return { rx, tx, total: rx + tx };
}

export function attributedBytes(row: TrafficEvidenceHour) {
  const observed = evidenceBytes(row);
  const groups = Object.values(row.attributedServices);
  if (!groups.length) return undefined;
  let rx = 0n, tx = 0n;
  for (const bytes of groups) {
    rx += bytes.rxBytes;
    tx += bytes.txBytes;
  }
  if (!row.coverage || !["interface_ip", "host_addresses"].includes(row.coverage.observationScope) || rx > observed.rx || tx > observed.tx || rx < 0n || tx < 0n) return undefined;
  return { rx, tx, total: rx + tx };
}

export function observedTotals(rows: readonly TrafficEvidenceHour[]) {
  return rows.reduce((sum, row) => {
    const value = evidenceBytes(row);
    return { rx: sum.rx + value.rx, tx: sum.tx + value.tx, total: sum.total + value.total };
  }, { rx: 0n, tx: 0n, total: 0n });
}

export function coverageNeedsAttention(coverage?: TrafficEvidenceCoverage) {
  return !!coverage && (coverage.workloadState === "partial" || coverage.workloadState === "unavailable" ||
    coverage.latestIssues.some((issue) =>
      ["sample_gap", "incomplete_slice", "invalid_ip", "collector_changed", "clock_overlap", "read_error",
        "peer_detail_limited", "firewall_drops_unavailable", "split_default_route"].includes(issue),
    ));
}

export function evidenceFresh(through: number, received: number, now: number) {
  return through > 0 && received > 0 && through <= now + 60 && received <= now + 5 &&
    now - through <= FRESH_SECONDS && now - received <= FRESH_SECONDS;
}

export function evidenceByteLabel(count: bigint | number, locale: string) {
  if (typeof count === "number" && (!Number.isFinite(count) || count < 0)) return "—";
  const tiers = [
    [1_000_000_000_000n, "TB"], [1_000_000_000n, "GB"], [1_000_000n, "MB"], [1_000n, "kB"], [1n, "B"],
  ] as const;
  const [unit, name] = tiers.find(([factor]) => count >= factor) ?? tiers[4];
  return `${(Number(count) / Number(unit)).toLocaleString(locale, { maximumFractionDigits: 2 })} ${name}`;
}

export function billingDayBounds(now: number) {
  // Dashboard billing uses a fixed UTC+08:00 calendar, independent of the viewer.
  const shift = 8 * HOUR;
  const local = new Date((now + shift) * 1_000);
  local.setUTCHours(0, 0, 0, 0);
  return { day: local.toISOString().slice(0, 10), start: local.getTime() / 1_000 - shift };
}

export function observedBillingDay(rows: readonly TrafficEvidenceHour[], now: number) {
  const { day, start } = billingDayBounds(now);
  const hours = rows.filter((row) => {
    const from = Number(row.hourUtc?.seconds);
    return from >= start && from <= hourStart(now);
  });
  const covered = hours.reduce((sum, row) => sum + (row.coverage?.coveredSeconds ?? 0), 0);
  const through = hours.reduce((latest, row) => Math.max(latest, Number(row.through?.seconds ?? 0n)), 0);
  const scopes = new Set(hours.map((row) => row.coverage?.observationScope));
  const interfaces = [...new Set(hours.flatMap((row) => row.coverage?.interfaceName ? [row.coverage.interfaceName] : []))];
  return { day, start, through, covered, hours, totals: observedTotals(hours), interfaces,
    netdevOnly: scopes.size === 1 && scopes.has("interface_counters") };
}
