import type { TrafficEvidenceHour } from "@komari/proto/komari/metrics/v1/metrics_pb";

const infrastructure = new Set(["init.scope", "systemd-journald.service", "dbus.service", "dbus-broker.service", "systemd-logind.service"]);
export const isSystemWorkload = (name: string) => infrastructure.has(name);

export const UNKNOWN_WORKLOAD_KEY = "cgroup-unknown";

export function canonicalWorkloadKey(value: string): string {
  if (value === UNKNOWN_WORKLOAD_KEY || /^cgroup-\d+$/.test(value)) {
    return UNKNOWN_WORKLOAD_KEY;
  }
  if (/^cgroup-\d+:.+$/.test(value)) {
    return `cgroup-${value.replace(/^cgroup-\d+:/, "")}`;
  }
  return value;
}

export function formatWorkloadDisplayName(
  value: string,
  unknownLabel: string,
  containerNames?: ReadonlyMap<string, string>,
): string {
  const canonical = canonicalWorkloadKey(value);
  if (canonical === UNKNOWN_WORKLOAD_KEY) {
    return unknownLabel;
  }
  if (/^cgroup-.+$/.test(canonical)) {
    return canonical.replace(/^cgroup-/, "");
  }
  const containerMatch = /^(docker|cri-containerd|libpod)-([0-9a-f]{64})\.scope$/.exec(canonical);
  if (containerMatch) {
    return `${containerMatch[1]}:${containerNames?.get(containerMatch[2]) ?? containerMatch[2].slice(0, 12)}`;
  }
  return canonical;
}

export function systemExchangeTotals(hours: TrafficEvidenceHour[]) {
  let rx = 0n, tx = 0n, internal = 0n, measured = 0, complete = hours.length > 0, seen = false;
  for (const h of hours) {
    const totals = h.systemExchangeTotals;
    if (totals) {
      measured++;
      seen = true;
      complete &&= !totals.incomplete;
      rx += totals.external?.rxBytes ?? 0n;
      tx += totals.external?.txBytes ?? 0n;
      internal += totals.internalBytes;
      continue;
    }
    complete = false;
    for (const r of h.localExchanges) {
      const from = isSystemWorkload(r.sourceWorkload), to = isSystemWorkload(r.targetWorkload);
      seen ||= from || to;
      if (from && to) internal += r.bytes;
      else if (from) tx += r.bytes;
      else if (to) rx += r.bytes;
    }
  }
  return {rx, tx, internal, complete, measured, seen};
}
