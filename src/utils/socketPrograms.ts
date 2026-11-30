import type { TrafficEvidenceHour } from "@komari/proto/komari/metrics/v1/metrics_pb";

export function socketProgramTotals(hours: TrafficEvidenceHour[]) {
  const groups = new Map<string, Map<string, { rx: bigint; tx: bigint }>>();
  let otherRX = 0n, otherTX = 0n, healthy = 0;
  for (const h of hours) {
    if (h.socketProgramState === "healthy") healthy++;
    otherRX += h.otherSocketPrograms?.rxBytes ?? 0n;
    otherTX += h.otherSocketPrograms?.txBytes ?? 0n;
    for (const r of h.socketPrograms ?? []) {
      if (!r.bytes) continue;
      const group = groups.get(r.workload) ?? new Map<string, { rx: bigint; tx: bigint }>();
      groups.set(r.workload, group);
      const prev = group.get(r.comm) ?? { rx: 0n, tx: 0n };
      group.set(r.comm, { rx: prev.rx + r.bytes.rxBytes, tx: prev.tx + r.bytes.txBytes });
    }
  }
  return { groups, otherRX, otherTX, healthy };
}
