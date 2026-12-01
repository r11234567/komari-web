import type { TrafficEvidenceHour } from "@komari/proto/komari/metrics/v1/metrics_pb";

export type PathBytes = { rx: bigint; tx: bigint };
type PathRow = { id: string; path: string; peer: string; forward?: PathBytes; reverse?: PathBytes; mirrored: boolean };

const add = (a: PathBytes | undefined, b: PathBytes): PathBytes => ({rx: (a?.rx ?? 0n) + b.rx, tx: (a?.tx ?? 0n) + b.tx});

export function containerPathRows(hours: TrafficEvidenceHour[]) {
  const counts = new Map<string, PathRow>();
  const names = new Map<string, string>();
  const runtime = new Map<string, PathBytes>();
  let other = {rx: 0n, tx: 0n}, healthy = 0;
  for (const h of hours) {
    if (h.containerPathState === "healthy") healthy++;
    other = add(other, {rx: h.otherContainerPaths?.rxBytes ?? 0n, tx: h.otherContainerPaths?.txBytes ?? 0n});
    for (const name of ["docker.service", "containerd.service"]) {
      const bytes = h.workloads[name];
      if (bytes) runtime.set(name, add(runtime.get(name), {rx: bytes.rxBytes, tx: bytes.txBytes}));
    }
    const bucket = new Map<string, PathRow>();
    for (const r of h.containerPaths) {
      if (r.displayName) names.set(r.containerId, r.displayName);
      const reversed = r.path === "container_peer" && r.containerId > r.peerWorkload;
      const [id, peer] = reversed ? [r.peerWorkload, r.containerId] : [r.containerId, r.peerWorkload];
      const key = JSON.stringify([id, r.path, peer]);
      const row = bucket.get(key) ?? {id, path: r.path, peer, mirrored: false};
      const side = reversed ? "reverse" : "forward";
      row[side] = add(row[side], {rx: r.bytes?.rxBytes ?? 0n, tx: r.bytes?.txBytes ?? 0n});
      bucket.set(key, row);
    }
    for (const [key, row] of bucket) {
      // Equal and opposite observations must match in each hour. Equal
      // range totals alone can hide missing or unequal endpoint coverage.
      row.mirrored = !!row.forward && !!row.reverse && row.forward.rx === row.reverse.tx && row.forward.tx === row.reverse.rx;
      const prev = counts.get(key);
      if (!prev) counts.set(key, row);
      else {
        if (row.forward) prev.forward = add(prev.forward, row.forward);
        if (row.reverse) prev.reverse = add(prev.reverse, row.reverse);
        prev.mirrored &&= row.mirrored;
      }
    }
  }
  const volume = (row: PathRow) => {
    const a = (row.forward?.rx ?? 0n) + (row.forward?.tx ?? 0n);
    const b = (row.reverse?.rx ?? 0n) + (row.reverse?.tx ?? 0n);
    return a > b ? a : b;
  };
  const rows = [...counts.entries()].sort(([ka, a], [kb, b]) =>
    volume(a) === volume(b) ? ka.localeCompare(kb) : volume(a) > volume(b) ? -1 : 1);
  return {rows, names, runtime, other, healthy};
}
