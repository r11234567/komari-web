import { useId, useState } from "react";
import { canonicalWorkloadKey, formatWorkloadDisplayName, formatWorkloadHeadline } from "@/utils/localExchanges";
import { socketProgramTotals } from "@/utils/socketPrograms";
import {TrafficLocalExchanges} from "./TrafficLocalExchanges";
import {TrafficContainerPaths} from "./TrafficContainerPaths";
import { Badge, Button } from "@radix-ui/themes";
import type { TrafficEvidenceCoverage, TrafficEvidenceHour } from "@komari/proto/komari/metrics/v1/metrics_pb";
import { useTranslation } from "react-i18next";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { NodeBasicInfo } from "@/contexts/NodeListContext";
import { formatTraffic } from "@/utils/trafficDisplay";
import { trafficUnitFromLimitBytes } from "@/utils/trafficQuota";
import { attributedBytes, evidenceByteLabel, evidenceBytes, HOUR, hourBuckets, hourStart, observedBillingDay, observedTotals, trafficChartBuckets } from "@/utils/trafficEvidence";

export function CoverageDetails({ coverage, latest = false }: { coverage: TrafficEvidenceCoverage; latest?: boolean }) {
  const { t, i18n } = useTranslation();
  const label = (n: bigint) => evidenceByteLabel(n, i18n.resolvedLanguage ?? "en");
  const issues = latest ? coverage.latestIssues : coverage.issues;
  return (
    <details className="whitespace-normal" title={issues.map((issue) => t(`trafficEvidence.issues.${issue}`, { defaultValue: issue })).join(" · ")}>
      <summary className="cursor-pointer underline decoration-dotted">{latest ? t(`trafficEvidence.scope.${coverage.observationScope}`, { defaultValue: coverage.observationScope }) : t("trafficEvidence.hourDiagnostics")}</summary>
      <div className="space-y-1">
        {issues.map((issue) => <div key={issue}>{t(`trafficEvidence.issues.${issue}`, { defaultValue: issue })}</div>)}
        {!!coverage.unmatchedIpBytes && <div>{t("trafficEvidence.unmatched", { value: label(coverage.unmatchedIpBytes) })}</div>}
        {!!coverage.invalidIpBytes && <div>{t("trafficEvidence.invalid", { value: label(coverage.invalidIpBytes) })}</div>}
      </div>
    </details>
  );
}

type View = "total" | "rx" | "tx";

export function TrafficHourPanel({ rows, now, count, node }: { rows: TrafficEvidenceHour[]; now: number; count: number; node: NodeBasicInfo }) {
  const { t, i18n } = useTranslation();
  const [view, setView] = useState<View>("total");
  const [hover, setHover] = useState<number>();
  const [focused, setFocused] = useState<number>();
  const [pinned, setPinned] = useState<number>();
  const tooltipId = useId();
  const locale = i18n.resolvedLanguage ?? "en";
  const trafficUnit = trafficUnitFromLimitBytes(node.traffic_limit);
  const label = (n: bigint) => evidenceByteLabel(n, locale, trafficUnit);
  const time = (n: number) => new Date(n * 1_000).toLocaleString(locale, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", timeZoneName: "shortOffset" });
  const current = hourStart(now);
  const range = hourBuckets(rows, now, count);
  const available = range.flatMap(({ row }) => row ? [row] : []);
  const chart = trafficChartBuckets(range, now);
  const windowLabel = t(count === 24 ? "trafficEvidence.window24" : count === 168 ? "trafficEvidence.window7d" : "trafficEvidence.windowRetained", { days: count / 24 });
  const chartTitle = count === 24 ? t("trafficEvidence.chart") : t("trafficEvidence.rangeChart", { range: windowLabel });
  const hasAttributed = chart.some((bar) => bar.attributed);
  const plainBars = chart.filter((bar) => bar.hours && !bar.attributed);
  const today = observedBillingDay(rows, now);
  const currentRow = range[range.length - 1].row;
  const maxBytes = chart.reduce((max, bar) => bar.bytes[view] > max ? bar.bytes[view] : max, 1n);
  const activeIndex = chart.findIndex(({ start }) => start === (focused ?? hover ?? pinned));
  const active = chart[activeIndex];
  const chartHeight = (value: bigint) => value === 0n ? 0 : Math.max(2, Number(value) / Number(maxBytes) * 100);
  const workloadCounts = new Map<string, { rx: bigint; tx: bigint; total: bigint }>();
  for (const row of available) {
    for (const [name, counts] of Object.entries(row.workloads)) {
      const key = canonicalWorkloadKey(name);
      const old = workloadCounts.get(key) ?? { rx: 0n, tx: 0n, total: 0n };
      const rx = old.rx + counts.rxBytes, tx = old.tx + counts.txBytes;
      workloadCounts.set(key, { rx, tx, total: rx + tx });
    }
  }
  const workloadRows = [...workloadCounts].sort(([a, x], [b, y]) =>
    x[view] === y[view] ? a.localeCompare(b) : x[view] > y[view] ? -1 : 1);
  const workloadHours = available.filter((row) => Object.keys(row.workloads).length > 0);
  const programs = socketProgramTotals(available);
  const containerNames = new Map<string,string>();
  for (const h of available) for (const r of h.containerPaths ?? []) {
    if (r.displayName) containerNames.set(r.containerId,r.displayName);
  }
  const workloadLabels = {
    userSessions: t("trafficEvidence.userSessions"),
    uidSessions: (uid: string) => t("trafficEvidence.uidSessions", { uid }),
    systemdRun: t("trafficEvidence.systemdRun"),
  };
  const workloadName = (name: string) =>
    formatWorkloadDisplayName(name, t("trafficEvidence.unknownWorkload"), containerNames, workloadLabels);
  const account = node.trafficAccounting;
  const rule = account?.countingType || node.traffic_limit_type;
  const hasQuota = node.traffic_limit > 0 && !!node.traffic_limit_type;
  const billing = hasQuota && account?.cycleAvailable && Number.isFinite(account.billable)
    ? node.traffic_limit - account.billable : undefined;
  const cards = [
    { title: t("trafficEvidence.liveHour"), value: currentRow ? label(evidenceBytes(currentRow).total) : "—",
      note: currentRow?.through ? t("trafficEvidence.observedUntil", { value: time(Number(currentRow.through.seconds)) }) : t("trafficEvidence.noLive") },
    { title: t("trafficEvidence.today"), value: today.hours.length ? label(today.totals.total) : "—",
      note: today.hours.length ? <>
        <div>{today.day} · {today.interfaces.length ? `${today.interfaces.join(", ")} · ` : ""}↓ {label(today.totals.rx)} · ↑ {label(today.totals.tx)}</div>
        {today.through > 0 && <div>{t("trafficEvidence.observedUntil", { value: time(today.through) })}</div>}
        {today.netdevOnly ? <div>{t("trafficEvidence.dailyCoverage", { covered: today.covered, expected: Math.max(0, today.through - today.start) })}</div>
          : <div>{t("trafficEvidence.filteredDailyCoverage")}</div>}
      </> : t("trafficEvidence.missing") },
    { title: windowLabel, value: available.length ? label(observedTotals(available).total) : "—",
      note: t("trafficEvidence.recordedBuckets", { n: available.length, total: count }) },
    { title: t("trafficEvidence.billing"), value: !hasQuota ? t("trafficEvidence.unlimited")
      : billing == null ? "—" : billing < 0 ? t("trafficEvidence.overQuota", { value: formatTraffic(-billing, trafficUnit) }) : formatTraffic(billing, trafficUnit),
      note: hasQuota ? t("trafficEvidence.billingNote", { rule }) : undefined },
  ];
  return (
    <div className="space-y-4">
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        {cards.map((card) => <div key={card.title} className="rounded-lg border p-3">
          <div className="text-sm text-muted-foreground">{card.title}</div>
          <div className="text-xl font-semibold tabular-nums">{card.value}</div>
          <div className="text-xs text-muted-foreground">{card.note}</div>
        </div>)}
      </div>
      <section className="space-y-2 rounded-lg border p-3" aria-label={chartTitle}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-medium">{chartTitle}</h3>
          <div className="flex gap-1">
            {(["total", "rx", "tx"] as const).map((key) => <Button type="button" key={key} size="1" aria-pressed={view === key}
              variant={view === key ? "solid" : "soft"} onClick={() => setView(key)}>{t(`trafficEvidence.${key}`)}</Button>)}
          </div>
        </div>
        <div className="relative">
          <div className="grid h-32 gap-1" style={{ gridTemplateColumns: "repeat(" + chart.length + ", minmax(0, 1fr))" }}>
          {chart.map(({ start, end, hours, bytes, attributed }) => {
            const value = bytes[view];
            const known = attributed?.[view];
            const fraction = value === 0n ? 0 : Number(known ?? 0n) / Number(value) * 100;
            const tip = `${time(start)} · ${hours ? label(value) : t("trafficEvidence.missing")}${known == null ? "" : ` · ${t("trafficEvidence.attributed")}: ${label(known)}`}`;
            return <button key={start} type="button" aria-label={tip} aria-pressed={pinned === start}
              aria-describedby={active?.start === start ? tooltipId : undefined}
              onPointerEnter={(event) => { if (event.pointerType === "mouse") setHover(start); }}
              onPointerLeave={(event) => { if (event.pointerType === "mouse") setHover(undefined); }}
              onFocus={(event) => { if (event.currentTarget.matches(":focus-visible")) setFocused(start); }}
              onBlur={() => setFocused(undefined)}
              onClick={() => setPinned((old) => old === start ? undefined : start)}
              onKeyDown={(event) => { if (event.key === "Escape") { setHover(undefined); setFocused(undefined); setPinned(undefined); } }}
              className={`flex flex-col justify-end rounded-sm outline-offset-1 focus-visible:outline ${!hours ? "border border-dashed border-[var(--gray-6)]" : ""} ${end > current ? "outline outline-[var(--accent-8)]" : ""}`}>
              {hours > 0 && <div className={`w-full overflow-hidden rounded-sm ${known == null ? "bg-[var(--gray-9)]" : "bg-[var(--blue-7)]"}`}
                style={{ height: value === 0n ? "2px" : `${chartHeight(value)}%` }}>
                <div className="bg-[var(--blue-10)]" style={{ height: `${fraction}%` }} />
              </div>}
            </button>;
          })}
          </div>
          {active && <div id={tooltipId} role="tooltip"
            className="pointer-events-none absolute z-20 grid gap-1 rounded-md border border-[var(--gray-a5)] bg-[var(--km-admin-surface-solid,var(--accent-1))] px-3 py-2 text-xs tabular-nums shadow-lg"
            style={{
              width: "min(17rem, 100%)",
              left: `clamp(0px, calc(${(activeIndex + 0.5) / chart.length * 100}% - 8.5rem), max(0px, calc(100% - 17rem)))`,
              bottom: `calc(${active.hours ? chartHeight(active.bytes[view]) : 50}% + 0.35rem)`,
            }}>
          <strong>{time(active.start)} – {time(active.end)}</strong>
          {active.hours ? <>
            {(["rx", "tx", "total"] as const).map((key) => <span key={key} title={`${active.bytes[key].toLocaleString(locale)} B`}>
              {t(`trafficEvidence.${key}`)}: {label(active.bytes[key])}
            </span>)}
            {active.through > 0 && <span>{t("trafficEvidence.observedUntil", { value: time(active.through) })}</span>}
            {active.expectedHours > 1 && <span>{t("trafficEvidence.recordedBuckets", { n: active.hours, total: active.expectedHours })}</span>}
            {active.covered != null && <span>{t("trafficEvidence.coveredSeconds", { got: active.covered,
              total: active.expectedSeconds })}</span>}
          </> : <span>{t("trafficEvidence.missing")}</span>}
          </div>}
        </div>
        <div className="flex flex-wrap justify-between gap-2 text-xs text-muted-foreground"><span>{time(chart[0].start)}</span><span>{time(current)}</span></div>
        <div className="flex flex-wrap gap-3 text-xs">
          {hasAttributed && <><span className="text-[var(--blue-11)]">■ {t("trafficEvidence.attributed")}</span>
          <span className="text-[var(--blue-9)]">■ {t("trafficEvidence.unattributed")}</span></>}
          {plainBars.length > 0 && <span className="text-[var(--gray-11)]">■ {t(plainBars.every((bar) => bar.interfaceOnly) ? "trafficEvidence.interfaceTotal" : "trafficEvidence.observedOnly")}</span>}
          {chart.some((bar) => !bar.hours) && <span>□ {t("trafficEvidence.missing")}</span>}
        </div>
      </section>
      <section className="space-y-2 rounded-lg border p-3" aria-label={t("trafficEvidence.workloads")}>
        <h3 className="font-medium">{t("trafficEvidence.workloads")} · {windowLabel}</h3>
        <p className="text-xs">{time(range[0].start)} – {time(now)} · {t("trafficEvidence.workloadHours", { n: workloadHours.length, total: count })}</p>
        <p className="text-xs text-muted-foreground">{t("trafficEvidence.workloadNote")}</p>
        <p className="text-xs">{t("trafficEvidence.programCoverage",{n:programs.healthy,total:count})} · {t("trafficEvidence.recordedBuckets",{n:available.length,total:count})}</p>
        {programs.measured > 0 && <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs tabular-nums text-muted-foreground">
          <span>{t("trafficEvidence.programIdentified")} · ↓ {label(programs.knownRX)} · ↑ {label(programs.knownTX)}</span>
          <span>{t("trafficEvidence.programUnidentified")} · ↓ {label(programs.unknownRX)} · ↑ {label(programs.unknownTX)}</span>
          {programs.lost > 0n && <span>{t("trafficEvidence.programLost", { n: programs.lost.toLocaleString(locale) })}</span>}
          <span>{t("trafficEvidence.recordedBuckets", { n: programs.measured, total: count })}</span>
        </div>}
        {(programs.unknownRX > 0n || programs.unknownTX > 0n) &&
          <p className="text-xs text-muted-foreground">{t("trafficEvidence.programUnidentifiedNote")}</p>}
        {(programs.otherRX > 0n || programs.otherTX > 0n) && <p className="text-xs">{t("trafficEvidence.otherPrograms")} · ↓ {label(programs.otherRX)} · ↑ {label(programs.otherTX)}</p>}
        {workloadRows.length === 0 ? <p className="text-sm">{t("trafficEvidence.noWorkloads")}</p> :
          <Table><TableHeader><TableRow><TableHead>{t("trafficEvidence.workloads")}</TableHead>
            {(["rx", "tx", "total"] as const).map((key) => <TableHead key={key}><Button type="button" size="1" variant={view === key ? "soft" : "ghost"}
              aria-pressed={view === key} onClick={() => setView(key)}>{t(`trafficEvidence.${key}`)}</Button></TableHead>)}
          </TableRow></TableHeader><TableBody>
            {workloadRows.map(([name, counts]) => <TableRow key={name}><TableCell>{programs.groups.has(name) ? <details>
              <summary className="cursor-pointer">{formatWorkloadHeadline(name, workloadName(name), programs.groups)}</summary>
              {[...programs.groups.get(name)!].sort(([a],[b])=>a.localeCompare(b)).map(([comm,v])=>
                <div key={comm} className="pl-3 text-xs">{comm} · ↓ {label(v.rx)} · ↑ {label(v.tx)}</div>)}
            </details> : <span title={name}>{workloadName(name)}</span>}</TableCell>
              {(["rx", "tx", "total"] as const).map((key) => <TableCell key={key} title={`${counts[key].toLocaleString(locale)} B`}>{label(counts[key])}</TableCell>)}
            </TableRow>)}
          </TableBody></Table>}
      </section>
      <TrafficLocalExchanges count={count} hours={available} label={label}/>
      <TrafficContainerPaths count={count} hours={available} label={label}/>
      {!available.length ? <p className="rounded-lg border p-4 text-sm">{t("trafficEvidence.noHours")}</p> : <Table>
        <TableHeader><TableRow>{["period", "coverage", "service", "rx", "tx", "total"].map((name) =>
          <TableHead key={name}>{t(`trafficEvidence.${name}`)}</TableHead>)}</TableRow></TableHeader>
        <TableBody>
          {range.slice().reverse().map(({ start, row }) => {
            if (!row) return null;
            const observed = evidenceBytes(row);
            const assigned = attributedBytes(row);
            const coverage = row.coverage;
            const elapsed = start === current ? Math.max(0, Math.min(HOUR, Number(row.through?.seconds ?? 0n) - start)) : HOUR;
            const gap = coverage ? Math.max(0, elapsed - coverage.coveredSeconds) : undefined;
            const sources = Object.entries(row.attributedServices);
            const hourServices = new Map<string, { rxBytes: bigint; txBytes: bigint }>();
            for (const [name, n] of Object.entries(row.workloads)) {
              const key = canonicalWorkloadKey(name);
              const prev = hourServices.get(key) ?? { rxBytes: 0n, txBytes: 0n };
              hourServices.set(key, { rxBytes: prev.rxBytes + n.rxBytes, txBytes: prev.txBytes + n.txBytes });
            }
            const services = [...hourServices.entries()].sort(([, a], [, b]) => {
              const x = a.rxBytes + a.txBytes, y = b.rxBytes + b.txBytes;
              return x === y ? 0 : x > y ? -1 : 1;
            });
            const hourPrograms = socketProgramTotals([row]).groups;
            const percent = (value: bigint) => observed.total > 0n ? Number(value * 1_000n / observed.total) / 10 : 0;
            const format = (n: bigint) => <span title={`${n.toLocaleString(locale)} B`}>{label(n)}</span>;
            return <TableRow key={start}>
              <TableCell>{time(start)} – {time(start + HOUR)} {start === current && <Badge color="blue">{t("trafficEvidence.collecting")}</Badge>}</TableCell>
              <TableCell>{coverage ? <div>
                <Badge color={gap || row.partial ? "amber" : "green"}>{t("trafficEvidence.coveredSeconds", { got: coverage.coveredSeconds, total: elapsed })}</Badge>
                {(coverage.issues.length > 0 || coverage.unmatchedIpBytes > 0n || coverage.invalidIpBytes > 0n) && <CoverageDetails coverage={coverage} />}
              </div> : <Badge color={row.partial ? "amber" : "gray"}>{t(row.partial ? "trafficEvidence.legacyPartial" : "trafficEvidence.legacy")}</Badge>}</TableCell>
              <TableCell>
                {services.length > 0 ? <details><summary className="cursor-pointer">{formatWorkloadHeadline(services[0][0], workloadName(services[0][0]), hourPrograms)} · {label(services[0][1].rxBytes + services[0][1].txBytes)}{services.length > 1 && " (+" + (services.length - 1) + ")"}</summary>
                  {services.map(([name, n]) => <div key={name} title={name}>{formatWorkloadHeadline(name, workloadName(name), hourPrograms)} · ↓ {format(n.rxBytes)} · ↑ {format(n.txBytes)}</div>)}
                </details> : assigned ? (!observed.total ? "—" : [
                  ...sources.map(([key, n]) => `${t(`trafficEvidence.groups.${key}`, { defaultValue: key })} ${percent(n.rxBytes + n.txBytes)}%`),
                  `${t("trafficEvidence.unattributed")} ${percent(observed.total - assigned.total)}%`,
                ].join(" · ")) : row.coverage?.workloadState ? t(row.coverage.workloadState === "healthy" ? "trafficEvidence.noHourlyWorkloads" : `trafficEvidence.workloadState.${row.coverage.workloadState}`) : t("trafficEvidence.legacy")}
                {services.length > 0 && coverage?.workloadState && coverage.workloadState !== "healthy" &&
                  <div className="text-xs">{t("trafficEvidence.workloadState." + coverage.workloadState)}</div>}
                {!!Object.keys(row.services).length && <details><summary className="cursor-pointer">{t("trafficEvidence.rawCounters")}</summary>
                  {Object.entries(row.services).map(([key, n]) => <div key={key}>{t(`trafficEvidence.groups.${key}`, { defaultValue: key })} · ↓ {format(n.rxBytes)} · ↑ {format(n.txBytes)}</div>)}
                </details>}
              </TableCell>
              <TableCell>{format(observed.rx)}</TableCell><TableCell>{format(observed.tx)}</TableCell><TableCell>{format(observed.total)}</TableCell>
            </TableRow>;
          })}
        </TableBody>
        <TableFooter><TableRow><TableCell colSpan={3}>{t("trafficEvidence.observedOnly")} · {t("trafficEvidence.recordedBuckets", { n: available.length, total: count })}</TableCell>
          {(["rx", "tx", "total"] as const).map((key) => <TableCell key={key}>{label(observedTotals(available)[key])}</TableCell>)}
        </TableRow></TableFooter>
      </Table>}
    </div>
  );
}
