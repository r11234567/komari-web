import type { TrafficEvidenceHour } from "@komari/proto/komari/metrics/v1/metrics_pb";
import { canonicalWorkloadKey } from "./localExchanges.ts";

export function socketProgramTotals(hours: TrafficEvidenceHour[]) {
  const groups = new Map<string, Map<string, { rx: bigint; tx: bigint }>>();
  let otherRX = 0n, otherTX = 0n, healthy = 0;
  let knownRX = 0n, knownTX = 0n, unknownRX = 0n, unknownTX = 0n, lost = 0n, measured = 0;
  for (const h of hours) {
    if (h.socketProgramState === "healthy") healthy++;
    otherRX += h.otherSocketPrograms?.rxBytes ?? 0n;
    otherTX += h.otherSocketPrograms?.txBytes ?? 0n;
    const c = h.socketProgramCoverage;
    if (c) {
      measured++;
      knownRX += c.identified?.rxBytes ?? 0n;
      knownTX += c.identified?.txBytes ?? 0n;
      unknownRX += c.unidentified?.rxBytes ?? 0n;
      unknownTX += c.unidentified?.txBytes ?? 0n;
      lost += c.lostPackets;
    }
    for (const r of h.socketPrograms ?? []) {
      if (!r.bytes) continue;
      const workload = canonicalWorkloadKey(r.workload);
      const group = groups.get(workload) ?? new Map<string, { rx: bigint; tx: bigint }>();
      groups.set(workload, group);
      const prev = group.get(r.comm) ?? { rx: 0n, tx: 0n };
      group.set(r.comm, { rx: prev.rx + r.bytes.rxBytes, tx: prev.tx + r.bytes.txBytes });
    }
  }
  return { groups, otherRX, otherTX, healthy, knownRX, knownTX, unknownRX, unknownTX, lost, measured };
}
