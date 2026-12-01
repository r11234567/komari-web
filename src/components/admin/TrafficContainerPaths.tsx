import type { TrafficEvidenceHour } from "@komari/proto/komari/metrics/v1/metrics_pb";
import { useTranslation } from "react-i18next";
import { containerPathRows, type PathBytes } from "@/utils/containerPaths";

export function TrafficContainerPaths({ count, hours, label }: { count: number; hours: TrafficEvidenceHour[]; label: (bytes: bigint) => string }) {
  const { t } = useTranslation();
  if (!hours.some(h => h.containerPathState)) return null;
  const { rows, names, runtime, other, healthy } = containerPathRows(hours);
  const short = (id: string) => names.get(id) ?? (/^[0-9a-f]{64}$/.test(id) ? id.slice(0, 12) : id);
  const endpoint = (id: string) => <span className="break-all font-medium" title={id}>{short(id)}</span>;
  const amounts = (bytes: PathBytes) => <>
    <td className="whitespace-nowrap px-2 py-1.5 text-right tabular-nums">{label(bytes.rx)}</td>
    <td className="whitespace-nowrap py-1.5 pl-2 text-right tabular-nums">{label(bytes.tx)}</td>
  </>;
  return <section className="space-y-2 rounded-lg border p-3">
    <h3 className="font-medium">{t("trafficEvidence.containerTitle")}</h3>
    <p className="text-xs text-muted-foreground">{t("trafficEvidence.containerCoverage", { n: healthy, total: count })}</p>
    {!!runtime.size && <p className="text-xs text-muted-foreground">{t("trafficEvidence.runtimeNote")}</p>}
    {rows.length || runtime.size || other.rx || other.tx ? <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">
        <thead className="text-xs text-muted-foreground"><tr>
          <th scope="col" className="py-1.5">{t("trafficEvidence.containerTitle")}</th>
          <th scope="col" className="px-2 text-right">{t("trafficEvidence.rx")}</th>
          <th scope="col" className="pl-2 text-right">{t("trafficEvidence.tx")}</th>
        </tr></thead>
        <tbody>
          {[...runtime].map(([name, bytes]) => <tr key={name} className="border-t"><td>{endpoint(name)}</td>{amounts(bytes)}</tr>)}
          {rows.flatMap(([key, row]) => {
            const view = (id: string, peer: string, side: string, bytes: PathBytes, single: boolean) =>
              <tr key={key + side} className="border-t">
                <td className="py-1.5">
                  {endpoint(id)}{peer && <> ↔ {endpoint(peer)}</>}
                  <div className="text-xs text-muted-foreground">{t("trafficEvidence.paths." + row.path)}
                    {row.path === "container_peer" && <> · {t(single ? "trafficEvidence.containerPairOnce" : "trafficEvidence.containerEndpointView", { name: short(id) })}</>}
                  </div>
                </td>
                {amounts(bytes)}
              </tr>;
            return [
              row.forward && view(row.id, row.peer, "a", row.forward, row.mirrored),
              row.reverse && !row.mirrored && view(row.peer, row.id, "b", row.reverse, false),
            ];
          })}
          {(other.rx > 0n || other.tx > 0n) && <tr className="border-t text-muted-foreground">
            <td className="py-1.5 text-xs">{t("trafficEvidence.otherPaths")}</td>{amounts(other)}
          </tr>}
        </tbody>
      </table>
    </div> : <p className="text-sm">{t("trafficEvidence.noContainerRows")}</p>}
  </section>;
}
