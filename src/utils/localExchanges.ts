import type { TrafficEvidenceHour } from "@komari/proto/komari/metrics/v1/metrics_pb";

const infrastructure = new Set(["init.scope", "systemd-journald.service", "dbus.service", "dbus-broker.service", "systemd-logind.service"]);
export const isSystemWorkload = (name: string) => infrastructure.has(name);

export const UNKNOWN_WORKLOAD_KEY = "cgroup-unknown";

export type WorkloadDisplayLabels = {
  userSessions?: string;
  uidSessions?: (uid: string) => string;
  systemdRun?: string;
};

export function canonicalWorkloadKey(value: string): string {
  if (value === UNKNOWN_WORKLOAD_KEY || /^cgroup-\d+$/.test(value)) {
    return UNKNOWN_WORKLOAD_KEY;
  }
  if (/^cgroup-\d+:.+$/.test(value)) {
    return `cgroup-${value.replace(/^cgroup-\d+:/, "")}`;
  }
  if (/^session-\d+\.scope$/.test(value)) {
    return "session-user.scope";
  }
  if (/^run-(?:r[0-9a-f]+|p\d+-i\d+)\.scope$/.test(value)) {
    return "systemd-run.scope";
  }
  if (/^sshd@.+\.service$/.test(value)) {
    return "sshd@.service";
  }
  if (/^systemd-coredump@.+\.service$/.test(value)) {
    return "systemd-coredump@.service";
  }
  return value;
}

export function formatWorkloadDisplayName(
  value: string,
  unknownLabel: string,
  containerNames?: ReadonlyMap<string, string>,
  labels?: WorkloadDisplayLabels,
): string {
  const canonical = canonicalWorkloadKey(value);
  if (canonical === UNKNOWN_WORKLOAD_KEY) {
    return unknownLabel;
  }
  if (canonical === "session-user.scope") {
    return labels?.userSessions ?? canonical;
  }
  const uidSessionMatch = /^user-(\d+):sessions$/.exec(canonical);
  if (uidSessionMatch) {
    return labels?.uidSessions ? labels.uidSessions(uidSessionMatch[1]) : canonical;
  }
  if (canonical === "systemd-run.scope") {
    return labels?.systemdRun ?? canonical;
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

export function sortProgramEntries(
  comms: ReadonlyMap<string, { rx: bigint; tx: bigint }>,
): Array<[string, { rx: bigint; tx: bigint }]> {
  return [...comms.entries()].sort(([a, x], [b, y]) => {
    const totalX = x.rx + x.tx;
    const totalY = y.rx + y.tx;
    return totalX === totalY ? a.localeCompare(b) : totalX > totalY ? -1 : 1;
  });
}

export function formatWorkloadHeadline(
  canonicalKey: string,
  displayName: string,
  groups: ReadonlyMap<string, ReadonlyMap<string, { rx: bigint; tx: bigint }>>,
  maxPrograms = 3,
): string {
  const comms = groups.get(canonicalKey);
  if (!comms || comms.size === 0) {
    return displayName;
  }
  const sorted = sortProgramEntries(comms);
  const top = sorted.slice(0, maxPrograms).map(([comm]) => comm);
  const more = sorted.length > maxPrograms ? "…" : "";
  return `${displayName} (${top.join(", ")}${more})`;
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
