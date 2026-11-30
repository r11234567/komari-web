import type { TrafficEvidenceHour } from "@komari/proto/komari/metrics/v1/metrics_pb";
import { useTranslation } from "react-i18next";

export function TrafficContainerPaths({ count, hours, label }: { count:number; hours: TrafficEvidenceHour[]; label: (bytes: bigint) => string }) {
  const { t } = useTranslation();
  if (!hours.some(h => h.containerPathState)) return null;
  const counts = new Map<string, { id: string; name: string; path: string; peer: string; rx: bigint; tx: bigint }>();
  const names = new Map<string, string>();
  let otherRX = 0n, otherTX = 0n, healthy = 0;
  const runtime = new Map<string,{rx: bigint;tx: bigint}>();
  for (const h of hours) {
    if (h.containerPathState === "healthy") healthy++;
    otherRX += h.otherContainerPaths?.rxBytes ?? 0n;
    otherTX += h.otherContainerPaths?.txBytes ?? 0n;
    for (const name of ["docker.service","containerd.service"]) {
      const bytes=h.workloads[name]; if(!bytes)continue;
      const old=runtime.get(name);runtime.set(name,{rx:bytes.rxBytes+(old?.rx??0n),tx:bytes.txBytes+(old?.tx??0n)});
    }
    for (const r of h.containerPaths ?? []) {
      const key = JSON.stringify([r.containerId,r.path,r.peerWorkload]);
      if(r.displayName)names.set(r.containerId,r.displayName);
      const old=counts.get(key);
      counts.set(key,{id:r.containerId,name:r.displayName,path:r.path,peer:r.peerWorkload,
        rx:(r.bytes?.rxBytes??0n)+(old?.rx??0n),tx:(r.bytes?.txBytes??0n)+(old?.tx??0n)});
    }
  }
  const short=(v:string)=>names.get(v)??(/^[0-9a-f]{64}$/.test(v)?v.slice(0,12):v);
  const rows=[...counts.entries()].sort(([,a],[,b])=>a.rx+a.tx===b.rx+b.tx?0:a.rx+a.tx>b.rx+b.tx?-1:1);
  return <section className="space-y-2 rounded-lg border p-3">
    <h3 className="font-medium">{t("trafficEvidence.containerTitle")}</h3>
    <p className="text-xs">{t("trafficEvidence.containerCoverage",{n:healthy,total:count})} · {t("trafficEvidence.recordedBuckets",{n:hours.length,total:count})}</p>
    {runtime.size>0 && <div><p className="text-xs">{t("trafficEvidence.runtimeNote")}</p>
      {[...runtime].map(([name,v])=><div key={name}>{name} · ↓ {label(v.rx)} · ↑ {label(v.tx)}</div>)}</div>}
    {rows.length ? <ul>{rows.map(([key,r])=><li key={key}><span title={r.id}>{short(r.id)}</span> · {t("trafficEvidence.paths."+r.path)}
      {r.peer && <> · {short(r.peer)}</>} · ↓ {label(r.rx)} · ↑ {label(r.tx)}</li>)}</ul> : <p>{t("trafficEvidence.noContainerRows")}</p>}
    {(otherRX>0n||otherTX>0n)&&<p>{t("trafficEvidence.otherPaths")} · ↓ {label(otherRX)} · ↑ {label(otherTX)}</p>}
  </section>;
}
