import { useTranslation } from "react-i18next";
import type { TrafficEvidenceHour } from "@komari/proto/komari/metrics/v1/metrics_pb";

type Directions = [bigint | undefined, bigint | undefined];
type Pair = { left: string; right: string; via: string; totals: Directions; hourly: Map<number, Directions> };
const infrastructure = new Set(["init.scope", "systemd-journald.service", "dbus.service", "dbus-broker.service", "systemd-logind.service"]);
const sum = ([a, b]: Directions) => (a ?? 0n) + (b ?? 0n);

export function TrafficLocalExchanges({count,hours,label}:{count:number;hours:TrafficEvidenceHour[];label:(bytes:bigint)=>string}) {
  const {t, i18n} = useTranslation();
  const pairs = new Map<string, Pair>();
  let other = 0n, tcp = 0, unix = 0, withRows = 0;
  for (const h of hours) {
    if (h.localTcpState === "healthy") tcp++;
    if (h.localUnixState === "healthy") unix++;
    if (h.localExchanges.length || h.otherLocalExchangeBytes) withRows++;
    other += h.otherLocalExchangeBytes ?? 0n;
    for (const r of h.localExchanges) {
      const [left, right] = [r.sourceWorkload, r.targetWorkload].sort();
      const key = JSON.stringify([left, right, r.transport]);
      const pair: Pair = pairs.get(key) ?? {left, right, via:r.transport, totals:[undefined, undefined], hourly:new Map()};
      const dir = r.sourceWorkload === left ? 0 : 1;
      pair.totals[dir] = (pair.totals[dir] ?? 0n) + r.bytes;
      if (h.hourUtc) {
        const stamp = Number(h.hourUtc.seconds);
        const values: Directions = pair.hourly.get(stamp) ?? [undefined, undefined];
        values[dir] = (values[dir] ?? 0n) + r.bytes;
        pair.hourly.set(stamp, values);
      }
      pairs.set(key, pair);
    }
  }
  if (!withRows && !hours.some(h => h.localTcpState || h.localUnixState)) return null;
  const sorted = [...pairs.values()].sort((a,b) => sum(a.totals) === sum(b.totals) ? a.left.localeCompare(b.left) : sum(a.totals) > sum(b.totals) ? -1 : 1);
  const system = (r: Pair) => infrastructure.has(r.left) || infrastructure.has(r.right);
  const systemRows = sorted.filter(system);
  const format = (n: bigint | undefined) => n === undefined ? "—" : label(n);
  const time = new Intl.DateTimeFormat(i18n.resolvedLanguage, { month:"short", day:"numeric", hour:"2-digit", minute:"2-digit", timeZoneName:"short" });
  const row = (r: Pair) => <details key={JSON.stringify([r.left,r.right,r.via])} className="border-t py-1 text-sm">
    <summary className="cursor-pointer break-words">{r.left} ↔ {r.right} · {r.via.toUpperCase()} · → {format(r.totals[0])} · ← {format(r.totals[1])}</summary>
    <ul className="pl-4 text-xs">{[...r.hourly].sort(([a],[b]) => b-a).map(([stamp, values]) =>
      <li key={stamp}><time dateTime={new Date(stamp * 1000).toISOString()}>{time.format(stamp * 1000)}</time> · → {format(values[0])} · ← {format(values[1])}
        <small className="ml-2 text-muted-foreground">(→ {values[0]?.toString() ?? "—"} / ← {values[1]?.toString() ?? "—"} B)</small></li>)}</ul>
  </details>;
  return <section className="space-y-2 rounded-lg border p-3">
    <h3 className="font-medium">{t("trafficEvidence.exchanges")}</h3>
    <p className="text-xs text-muted-foreground">{t("trafficEvidence.exchangeScope")}</p>
    <p className="text-xs">{t("trafficEvidence.exchangeRecorded", {rows:withRows, total:count})} · {t("trafficEvidence.exchangeCoverage",{tcp,unix,n:count})}</p>
    {sorted.filter(r => !system(r)).map(row)}
    {systemRows.length > 0 && <details><summary className="cursor-pointer text-sm">{t("trafficEvidence.systemPairs")} ({systemRows.length})</summary>{systemRows.map(row)}</details>}
    {!sorted.length && <p>{t("trafficEvidence.noExchanges")}</p>}
    {other>0n && <p>{t("trafficEvidence.otherExchanges")} · {label(other)}</p>}
  </section>;
}
