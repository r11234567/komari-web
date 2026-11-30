import { useTranslation } from "react-i18next";
import type { TrafficEvidenceHour } from "@komari/proto/komari/metrics/v1/metrics_pb";

export function TrafficLocalExchanges({count,hours,label}:{count:number;hours:TrafficEvidenceHour[];label:(bytes:bigint)=>string}) {
  const {t}=useTranslation();
  const sums=new Map<string,{from:string;to:string;via:string;bytes:bigint}>();
  let other=0n,tcp=0,unix=0;
  for(const h of hours){
    if(h.localTcpState==="healthy")tcp++;
    if(h.localUnixState==="healthy")unix++;
    other+=h.otherLocalExchangeBytes??0n;
    for(const row of h.localExchanges??[]){
      const key=JSON.stringify([row.sourceWorkload,row.targetWorkload,row.transport]);
      const prev=sums.get(key);
      sums.set(key,{from:row.sourceWorkload,to:row.targetWorkload,via:row.transport,bytes:row.bytes+(prev?.bytes??0n)});
    }
  }
  const rows=[...sums.values()].sort((a,b)=>a.bytes===b.bytes?a.from.localeCompare(b.from):a.bytes>b.bytes?-1:1);
  if(!hours.some(h=>h.localTcpState||h.localUnixState))return null;
  return <section className="space-y-2 rounded-lg border p-3">
    <h3 className="font-medium">{t("trafficEvidence.exchanges")}</h3>
    <p className="text-xs text-muted-foreground">{t("trafficEvidence.exchangeNote")}</p>
    <p className="text-xs">{t("trafficEvidence.exchangeCoverage",{tcp,unix,n:count})} · {t("trafficEvidence.recordedBuckets",{n:hours.length,total:count})}</p>
    {rows.length ? <ul>{rows.map(r=><li key={JSON.stringify([r.from,r.to,r.via])}>{r.from} → {r.to} · {r.via.toUpperCase()} · {label(r.bytes)}</li>)}</ul> : <p>{t("trafficEvidence.noExchanges")}</p>}
    {other>0n && <p>{t("trafficEvidence.otherExchanges")} · {label(other)}</p>}
  </section>;
}
