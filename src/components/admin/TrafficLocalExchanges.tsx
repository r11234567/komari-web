import { useTranslation } from "react-i18next";
import type { TrafficEvidenceHour } from "@komari/proto/komari/metrics/v1/metrics_pb";
import { canonicalWorkloadKey, formatWorkloadDisplayName, isSystemWorkload, systemExchangeTotals } from "@/utils/localExchanges";

type Directions = [bigint | undefined, bigint | undefined];
type Pair = { left: string; right: string; via: string; totals: Directions; hourly: Map<number, Directions> };
const sum = ([a, b]: Directions) => (a ?? 0n) + (b ?? 0n);

export function TrafficLocalExchanges({count,hours,label}:{count:number;hours:TrafficEvidenceHour[];label:(bytes:bigint)=>string}) {
  const {t, i18n} = useTranslation();
  const pairs = new Map<string, Pair>();
  let other = 0n, tcp = 0, unix = 0, withRows = 0;
  const systemTotals = systemExchangeTotals(hours);
  for (const h of hours) {
    if (h.localTcpState === "healthy") tcp++;
    if (h.localUnixState === "healthy") unix++;
    if (h.localExchanges.length || h.otherLocalExchangeBytes) withRows++;
    other += h.otherLocalExchangeBytes ?? 0n;
    for (const r of h.localExchanges) {
      const src = canonicalWorkloadKey(r.sourceWorkload);
      const dst = canonicalWorkloadKey(r.targetWorkload);
      const [left, right] = [src, dst].sort();
      const key = JSON.stringify([left, right, r.transport]);
      const pair: Pair = pairs.get(key) ?? {left, right, via:r.transport, totals:[undefined, undefined], hourly:new Map()};
      const dir = src === left ? 0 : 1;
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
  const system = (r: Pair) => isSystemWorkload(r.left) || isSystemWorkload(r.right);
  const systemRows = sorted.filter(system);
  const format = (n: bigint | undefined) => n === undefined ? "—" : label(n);
  const workloadLabels = {
    userSessions: t("trafficEvidence.userSessions"),
    uidSessions: (uid: string) => t("trafficEvidence.uidSessions", { uid }),
    systemdRun: t("trafficEvidence.systemdRun"),
  };
  const name = (value: string) => formatWorkloadDisplayName(value, t("trafficEvidence.unknownWorkload"), undefined, workloadLabels);
  const full = systemTotals.complete && systemTotals.measured === count;
  const time = new Intl.DateTimeFormat(i18n.resolvedLanguage, { month:"short", day:"numeric", hour:"2-digit", minute:"2-digit", timeZoneName:"short" });
  const row = (r: Pair) => <details key={JSON.stringify([r.left,r.right,r.via])} className="border-t border-[var(--gray-a4)] py-2 text-sm">
    <summary className="cursor-pointer break-words">
      <span className="font-medium" title={`${r.left} ↔ ${r.right}`}>{name(r.left)} ↔ {name(r.right)}</span>
      <span className="ml-2 rounded border border-[var(--gray-a5)] bg-transparent px-1.5 py-0.5 text-xs text-muted-foreground">{r.via === "unix" ? "Unix" : "TCP"}</span>
      <span className="ml-2 whitespace-nowrap text-xs tabular-nums text-muted-foreground">→ {format(r.totals[0])} · ← {format(r.totals[1])}</span>
    </summary>
    {(name(r.left) !== r.left || name(r.right) !== r.right) && <p className="pl-4 text-xs text-muted-foreground">{r.left} ↔ {r.right}</p>}
    <ul className="pl-4 text-xs text-muted-foreground">{[...r.hourly].sort(([a],[b]) => b-a).map(([stamp, values]) =>
      <li key={stamp}><time dateTime={new Date(stamp * 1000).toISOString()}>{time.format(stamp * 1000)}</time> · → {format(values[0])} · ← {format(values[1])}
        <small className="ml-2 text-muted-foreground">(→ {values[0]?.toString() ?? "—"} / ← {values[1]?.toString() ?? "—"} B)</small></li>)}</ul>
  </details>;
  return <section className="space-y-2 rounded-lg border border-[var(--gray-a5)] bg-transparent p-4">
    <h3 className="font-medium text-foreground">{t("trafficEvidence.exchanges")}</h3>
    <p className="text-xs text-muted-foreground">{t("trafficEvidence.exchangeScope")}</p>
    <p className="text-xs text-muted-foreground">{t("trafficEvidence.exchangeRecorded", {rows:withRows, total:count})} · {t("trafficEvidence.exchangeCoverage",{tcp,unix,n:count})}</p>
    {sorted.filter(r => !system(r)).map(row)}
    {systemTotals.seen && <details className="rounded-md border border-[var(--gray-a4)] bg-transparent px-3 py-2">
      <summary className="cursor-pointer text-sm">
        <span className="font-medium text-foreground">{t("trafficEvidence.systemPairs")}</span>
        <span className="ml-2 text-xs text-muted-foreground">{t(full ? "trafficEvidence.exchangeMeasured" : "trafficEvidence.exchangeSubtotal")}</span>
        <span className="ml-2 inline-flex flex-wrap gap-x-3 text-xs tabular-nums text-muted-foreground">
          <span>{t("trafficEvidence.tx")} {label(systemTotals.tx)}</span>
          <span>{t("trafficEvidence.rx")} {label(systemTotals.rx)}</span>
          <span>{t("trafficEvidence.systemInternal")} {label(systemTotals.internal)}</span>
        </span>
      </summary>
      {systemRows.map(row)}
    </details>}
    {!sorted.length && other === 0n && <p className="text-sm text-muted-foreground">{t("trafficEvidence.noExchanges")}</p>}
    {other > 0n && <p className="border-t border-[var(--gray-a4)] pt-2 text-xs text-muted-foreground">
      {t("trafficEvidence.otherExchanges")} · <strong className="tabular-nums text-foreground">{label(other)}</strong><br />
      {t("trafficEvidence.otherExchangeNote")}
    </p>}
  </section>;
}
