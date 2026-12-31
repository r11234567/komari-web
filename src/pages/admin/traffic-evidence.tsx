import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Badge, Button, Callout, Dialog, Select, Tabs, TextField } from "@radix-ui/themes";
import { timestampDate, type Timestamp } from "@bufbuild/protobuf/wkt";
import type {
  TrafficEvidenceNode,
  TrafficEvidenceBytes,
  TrafficEvidenceIncident,
  TrafficEvidencePeer,
} from "@komari/proto/komari/metrics/v1/metrics_pb";
import { TrafficEvidencePeerScope } from "@komari/proto/komari/metrics/v1/metrics_pb";
import { TrafficMonitoringState } from "@komari/proto/komari/report/v1/report_pb";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import type { GetDashboardTrafficTodayResponse } from "@komari/proto/komari/admin/v1/dashboard_pb";
import { connectUnary } from "@/api/connect/client";
import AdminPageTitle, { AdminSectionTitle } from "@/components/admin/AdminPageTitle";
import { AdminPageLoading } from "@/components/admin/AdminLoading";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useConnect } from "@/contexts/ConnectContext";
import { useNodeList, type NodeBasicInfo } from "@/contexts/NodeListContext";
import { CoverageDetails, TrafficHourPanel } from "@/components/admin/TrafficHourPanel";
import { useEvidencePoll } from "@/hooks/useEvidencePoll";
import { evidenceByteLabel, observedBillingDay, trafficHealth } from "@/utils/trafficEvidence";

function localTime(value: Timestamp | undefined, language: string) {
  return value ? timestampDate(value).toLocaleString(language) : "—";
}

function bytes(value: bigint | undefined, language: string) {
  const count = value ?? 0n;
  return <span className="tabular-nums" title={`${count.toLocaleString(language)} B`}>{evidenceByteLabel(count, language)}</span>;
}

function reasonKey(event: TrafficEvidenceIncident) {
  return event.peerScope === TrafficEvidencePeerScope.UNSPECIFIED ? "legacy_rule" : event.reason;
}

function DirectionCells({ value }: { value: TrafficEvidenceBytes | undefined }) {
  const { i18n } = useTranslation();
  return <><TableCell>{bytes(value?.rxBytes, i18n.resolvedLanguage ?? "en")}</TableCell><TableCell>{bytes(value?.txBytes, i18n.resolvedLanguage ?? "en")}</TableCell></>;
}

function PeerTable({ label, peers, other }: { label: string; peers: TrafficEvidencePeer[]; other: bigint }) {
  const { t, i18n } = useTranslation();
  const language = i18n.resolvedLanguage ?? "en";
  return (
    <section className="min-w-0 space-y-2" aria-label={label}>
      <AdminSectionTitle>{label}</AdminSectionTitle>
      <Table>
        <TableHeader><TableRow><TableHead>{t("trafficEvidence.address")}</TableHead><TableHead>{t("trafficEvidence.bytes")}</TableHead></TableRow></TableHeader>
        <TableBody>
          {peers.map((peer) => <TableRow key={peer.ip}><TableCell className="break-all font-mono">{peer.ip}</TableCell><TableCell>{bytes(peer.bytes, language)}</TableCell></TableRow>)}
          {other > 0n && <TableRow><TableCell>{t("trafficEvidence.otherPeers")}</TableCell><TableCell>{bytes(other, language)}</TableCell></TableRow>}
          {!peers.length && other === 0n && <TableRow><TableCell colSpan={2}>{t("trafficEvidence.noPeers")}</TableCell></TableRow>}
        </TableBody>
      </Table>
    </section>
  );
}

function IncidentDetail({ agentId, selected, close, onRead }: { agentId: string; selected: TrafficEvidenceIncident; close: () => void; onRead: () => void }) {
  const { metrics } = useConnect();
  const { t, i18n } = useTranslation();
  const [state, setState] = useState<{ row?: TrafficEvidenceIncident; error?: boolean }>({});
  useEffect(() => {
    const controller = new AbortController();
    void connectUnary({ signal: controller.signal }, (signal, timeoutMs) =>
      metrics.getTrafficEvidenceIncident({ agentId, incidentId: selected.id }, { signal, timeoutMs }),
    ).then(
      async (result) => {
        if (controller.signal.aborted || !result.incident) return;
        setState({ row: result.incident });
        try {
          await connectUnary({ signal: controller.signal }, (signal, timeoutMs) =>
            metrics.markTrafficEvidenceRead({ agentId, incidentId: selected.id }, { signal, timeoutMs }),
          );
          if (!controller.signal.aborted) onRead();
        } catch {
          if (!controller.signal.aborted) setState({ row: result.incident, error: true });
        }
      },
      () => { if (!controller.signal.aborted) setState({ error: true }); },
    );
    return () => controller.abort();
  }, [agentId, metrics, onRead, selected.id]);
  const language = i18n.resolvedLanguage ?? "en";
  const event = state.row ?? selected;
  const combined = event.reason === "usage_total_15m";
  const scope = event.peerScope;
  const legacy = scope === TrafficEvidencePeerScope.UNSPECIFIED;
  return (
    <Dialog.Root open onOpenChange={(open) => { if (!open) close(); }}>
      <Dialog.Content maxWidth="54rem">
        <Dialog.Title>{t("trafficEvidence.detail")}</Dialog.Title>
        <Dialog.Description size="2" className="mb-4">
          {t(`trafficEvidence.reasons.${reasonKey(event)}`, { defaultValue: event.reason })} · {event.interfaceName} · {event.sampler}
          <br />
          {localTime(event.start, language)} – {localTime(event.end, language)}
        </Dialog.Description>
        {state.error && <Callout.Root color="red"><Callout.Text>{t(state.row ? "trafficEvidence.readError" : "trafficEvidence.detailError")}</Callout.Text></Callout.Root>}
        {!state.error && !state.row && <p role="status">{t("trafficEvidence.loading")}</p>}
        {state.row && (
          <>
            <dl className="mb-4 grid grid-cols-2 gap-3 rounded-md border p-3 text-sm">
              <div><dt>{t("trafficEvidence.triggerWindow")}</dt><dd>{localTime(event.triggerStart, language)} – {localTime(event.triggeredAt, language)}</dd></div>
              <div><dt>{t(legacy ? "trafficEvidence.unexplained" : "trafficEvidence.triggerVolume")}</dt><dd>↓ {bytes((event.triggerObserved ?? event.triggerUnexplained)?.rxBytes, language)} · ↑ {bytes((event.triggerObserved ?? event.triggerUnexplained)?.txBytes, language)}</dd></div>
              {combined && <div><dt>{t("trafficEvidence.triggerTotal")}</dt><dd>{bytes((event.triggerObserved?.rxBytes ?? 0n) + (event.triggerObserved?.txBytes ?? 0n), language)}</dd></div>}
              {!legacy && <div><dt>{t(combined ? "trafficEvidence.combinedLimit" : "trafficEvidence.triggerLimit")}</dt><dd>{bytes(event.triggerLimitBytes, language)}</dd></div>}
              <div><dt>{t("trafficEvidence.snapshotVolume")}</dt><dd>↓ {bytes(event.observed?.rxBytes, language)} · ↑ {bytes(event.observed?.txBytes, language)}</dd></div>
              <div><dt>{t("trafficEvidence.packetTimes")}</dt><dd>{localTime(event.firstPacketAt, language)} – {localTime(event.lastPacketAt, language)}</dd></div>
              <div><dt>{t("trafficEvidence.status")}</dt><dd>{t(!event.complete ? "trafficEvidence.collecting" : event.partial ? "trafficEvidence.partial" : "trafficEvidence.complete")}{event.flowsSpanSlices && ` · ${t("trafficEvidence.spansSlices")}`}</dd></div>
              {!!event.unclassifiedBytes && <div><dt>{t("trafficEvidence.unclassified")}</dt><dd>{bytes(event.unclassifiedBytes, language)}</dd></div>}
            </dl>
            <p className="mb-4 text-sm text-muted-foreground">{t(scope === TrafficEvidencePeerScope.NONE ? "trafficEvidence.noPeerRetention" : "trafficEvidence.observation")}</p>
            <div className="grid gap-6 md:grid-cols-2">
              {(legacy || scope === TrafficEvidencePeerScope.BOTH || scope === TrafficEvidencePeerScope.INGRESS) &&
                <PeerTable label={t("trafficEvidence.ingressSources")} peers={event.ingressSources} other={event.other?.rxBytes ?? 0n} />}
              {(legacy || scope === TrafficEvidencePeerScope.BOTH || scope === TrafficEvidencePeerScope.EGRESS) &&
                <PeerTable label={t("trafficEvidence.egressDestinations")} peers={event.egressDestinations} other={event.other?.txBytes ?? 0n} />}
            </div>
          </>
        )}
        <div className="mt-4 flex justify-end"><Button variant="soft" onClick={close}>{t("trafficEvidence.close")}</Button></div>
      </Dialog.Content>
    </Dialog.Root>
  );
}

const monitorStates: Partial<Record<TrafficMonitoringState, string>> = {
  [TrafficMonitoringState.DISABLED]: "disabled",
  [TrafficMonitoringState.REQUIRES_ROOT]: "requiresRoot",
  [TrafficMonitoringState.STARTING]: "starting",
  [TrafficMonitoringState.RUNNING]: "running",
  [TrafficMonitoringState.NO_DEFAULT_INTERFACE]: "noInterface",
  [TrafficMonitoringState.CAPTURE_UNAVAILABLE]: "captureUnavailable",
  [TrafficMonitoringState.MANUAL]: "manual",
};
const isTrafficMonitoring = (state?: TrafficMonitoringState) =>
  state === TrafficMonitoringState.RUNNING || state === TrafficMonitoringState.MANUAL;

function DailyAccounting({ agentId, observed }: { agentId: string; observed?: ReturnType<typeof observedBillingDay> }) {
  const { dashboard } = useConnect();
  const { t, i18n } = useTranslation();
  const language = i18n.resolvedLanguage ?? "en";
  const load = useCallback((signal: AbortSignal): Promise<GetDashboardTrafficTodayResponse> =>
    connectUnary({ signal }, (signal, timeoutMs) => dashboard.getDashboardTrafficToday({ agentId }, { signal, timeoutMs })), [agentId, dashboard]);
  const { data, error } = useEvidencePoll(load, 30_000, `traffic-evidence:daily:${agentId}`);
  const node = data?.node;
  const through = node?.accountingThrough;
  const format = (value: bigint) => bytes(value, language);
  return (
    <section className="space-y-2 rounded-lg border p-3 text-sm" aria-label={t("trafficEvidence.dailyAccounting")}>
      <h3 className="font-medium">{t("trafficEvidence.dailyAccounting")}</h3>
      {error ? <p role="status">{t("admin_dashboard.traffic_today_unavailable")}</p> : !data ? <p role="status">{t("trafficEvidence.loading")}</p> : <>
        <p className="text-xs text-muted-foreground">{t("trafficEvidence.accountingDay", { day: data.day })}
          {data.readAt && ` · ${t("trafficEvidence.accountingReadAt", { value: localTime(data.readAt, language) })}`}</p>
        <dl className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          <div><dt>{t("trafficEvidence.fleetBillable")}</dt><dd title={`${data.fleetBillableBytes.toLocaleString(language)} B`}>{format(data.fleetBillableBytes)}</dd></div>
          <div><dt>{t("trafficEvidence.nodeBillable")}</dt><dd>{node ? node.included ? <span title={`${node.billableBytes.toLocaleString(language)} B`}>{format(node.billableBytes)}</span> : t("trafficEvidence.notIncluded") : "—"}</dd></div>
          <div><dt>{t("trafficEvidence.nodeRaw")}</dt><dd>↓ {node ? format(node.rawDownloadBytes) : "—"} · ↑ {node ? format(node.rawUploadBytes) : "—"}</dd>
            <dd className="text-xs text-muted-foreground">{through ? t("trafficEvidence.accountedUntil", { value: localTime(through, language) }) : t("trafficEvidence.noAccountingCutoff")}</dd></div>
          <div><dt>{t("trafficEvidence.today")}</dt>
            {observed && observed.day === data.day && observed.hours.length > 0 ? <>
              <dd>↓ {format(observed.totals.rx)} · ↑ {format(observed.totals.tx)}</dd>
              <dd className="text-xs text-muted-foreground">
                {observed.interfaces.length > 0 && `${observed.interfaces.join(", ")} · `}
                {observed.through > 0 && t("trafficEvidence.observedUntil", { value: new Date(observed.through * 1000).toLocaleString(language) })}
              </dd>
            </> : <dd>—</dd>}
          </div>
        </dl>
      </>}
      <p className="text-xs text-muted-foreground">{t("trafficEvidence.comparisonNote")}</p>
    </section>
  );
}

function NodeEvidence({ node, selector, onRead }: { node: NodeBasicInfo; selector: ReactNode; onRead: () => void }) {
  const { metrics } = useConnect();
  const { t, i18n } = useTranslation();
  const [range, setRange] = useState(24);
  const [selected, setSelected] = useState<TrafficEvidenceIncident>();
  const language = i18n.resolvedLanguage ?? "en";
  const agentId = node.uuid;
  const load = useCallback(async (signal: AbortSignal) => ({ range, result: await connectUnary({ signal }, (signal, timeoutMs) =>
    metrics.listTrafficEvidence({ agentId, hourLimit: Math.max(range, 26) }, { signal, timeoutMs }),
  ) }), [agentId, metrics, range]);
  const state = useEvidencePoll(load, 10_000, `traffic-evidence:node:${agentId}:${range}`);
  const refresh = state.refresh;
  const refreshRead = useCallback(() => { refresh(); onRead(); }, [onRead, refresh]);
  const data = state.data?.result;
  const now = Number(data?.serverTime?.seconds ?? Math.floor(Date.now() / 1_000));
  const latest = data?.hours[0];
  const coverage = latest?.coverage;
  const maxBuckets = data?.hourRetentionDays ? data.hourRetentionDays * 24 : 168;
  const monitorState = data?.monitoring?.state ?? TrafficMonitoringState.UNSPECIFIED;
  const status = !data?.agentOnline ? "offline"
    : data.monitoringEnabled && monitorState === TrafficMonitoringState.DISABLED ? "starting"
      : monitorStates[monitorState];
  const health = state.error ? "stale" : trafficHealth({online: !!data?.agentOnline, monitoring: isTrafficMonitoring(monitorState),
    iface: data?.monitoring?.interfaceName, reason: data?.monitoring?.reasonCode, coverage,
    through: Number(latest?.through?.seconds ?? 0n), received: Number(data?.lastReportedAt?.seconds ?? 0n), now});

  return (
    <>
      <div className="flex min-w-0 flex-wrap items-end justify-between gap-3">
        {selector}
        <Button variant="soft" onClick={refresh}>{t("trafficEvidence.refresh")}</Button>
      </div>
      {state.updatedAt && <small className="text-muted-foreground">{t("snapshot.updated", { time: new Date(state.updatedAt).toLocaleString() })}</small>}
      {data && <div className="flex flex-wrap items-center gap-2 rounded-lg border p-3 text-sm" role="status">
        <Badge color={status === "captureUnavailable" || status === "noInterface" ? "amber" : "gray"}>
          {t(status ? `trafficEvidence.monitor.${status}` : "trafficEvidence.noLiveState")}
        </Badge>
        <span className="font-mono">{data.monitoring?.sampler || coverage?.sampler} {data.monitoring?.interfaceName || coverage?.interfaceName}</span>
        {data.monitoring?.reasonCode && <Badge color="amber">{t(`trafficEvidence.issues.${data.monitoring.reasonCode}`, { defaultValue: data.monitoring.reasonCode })}</Badge>}
        <Badge color={health === "fresh" ? "green" : "amber"}>
          {t(health === "offline" ? "trafficEvidence.monitor.offline" : `trafficEvidence.${health}`)}
        </Badge>
        <span>{t("trafficEvidence.observedUntil", { value: localTime(latest?.through, language) })}</span>
        <span>{t("trafficEvidence.receivedAt", { value: localTime(data.lastReportedAt, language) })}</span>
        {coverage && <>
          {coverage.workloadState ? <span>{t(`trafficEvidence.workloadState.${coverage.workloadState}`, { defaultValue: coverage.workloadState })}</span> :
          <span>{t(!coverage.attributionSources.length ? "trafficEvidence.noAttribution" : coverage.latestIssues.includes("attribution_unavailable") ? "trafficEvidence.attributionFailed" : "trafficEvidence.attributionConfigured")}
            {!!coverage.attributionSources.length && `: ${coverage.attributionSources.map((source) => t(`trafficEvidence.groups.${source}`, { defaultValue: source })).join(", ")}`}
          </span>}
          <CoverageDetails coverage={coverage} latest />
        </>}
        <Link to="/admin/servers" className="underline">{t("trafficEvidence.monitor.configure")}</Link>
        <Link to="/admin/settings/metrics#traffic-monitoring-storage" className="underline">{t("trafficEvidence.retentionLink")}</Link>
      </div>}
      {state.error && <Callout.Root color="red"><Callout.Text>{t("trafficEvidence.loadError")}</Callout.Text></Callout.Root>}
      {!state.error && !data ? (
        <AdminPageLoading variant="table" className="p-0 md:p-0" />
      ) : (
        <>
          <DailyAccounting agentId={agentId} observed={data && observedBillingDay(data.hours, now)} />
          {data && (
            <Tabs.Root defaultValue="hours" className="min-w-0 space-y-4">
              <Tabs.List><Tabs.Trigger value="hours">{t("trafficEvidence.hours")}</Tabs.Trigger><Tabs.Trigger value="incidents">
                {t("trafficEvidence.incidents")} {data.hourRetentionDays > 0 && <Badge className="ml-2">{t(data.incidentRetentionHours < 72 ? "trafficEvidence.incidentBadgeLimited" : "trafficEvidence.incidentBadge", { unread: data.unreadIncidentsIn72Hours, total: data.incidentsIn72Hours, hours: data.incidentRetentionHours })}</Badge>}
              </Tabs.Trigger></Tabs.List>
              <Tabs.Content value="incidents">
                {data.incidents.length === 0 ? <p className="rounded-lg border p-4 text-sm">{t("trafficEvidence.noIncidents")}</p> : <Table>
                  <TableHeader>
                    <TableRow><TableHead>{t("trafficEvidence.triggerTime")}</TableHead><TableHead>{t("trafficEvidence.reason")}</TableHead><TableHead>{t("trafficEvidence.rx")}</TableHead><TableHead>{t("trafficEvidence.tx")}</TableHead><TableHead>{t("trafficEvidence.status")}</TableHead><TableHead>{t("trafficEvidence.detail")}</TableHead></TableRow>
                  </TableHeader>
                  <TableBody>
                    {data.incidents.map((event) => (
                      <TableRow key={event.id}>
                        <TableCell>{localTime(event.triggeredAt, language)}</TableCell>
                        <TableCell>{t(`trafficEvidence.reasons.${reasonKey(event)}`, { defaultValue: event.reason })} {!event.read && data.hourRetentionDays > 0 && <Badge>{t("trafficEvidence.unread")}</Badge>}</TableCell>
                        <DirectionCells value={event.observed} />
                        <TableCell><Badge color={!event.complete ? "blue" : event.partial ? "amber" : "green"}>
                          {t(!event.complete ? "trafficEvidence.collecting" : event.partial ? "trafficEvidence.partial" : "trafficEvidence.complete")}
                        </Badge></TableCell>
                        <TableCell><Button variant="ghost" onClick={() => setSelected(event)}>{t("trafficEvidence.view")}</Button></TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>}
              </Tabs.Content>
              <Tabs.Content value="hours">
                <div className="mb-3 flex flex-wrap items-center gap-2">
                  {[24, ...(maxBuckets >= 168 ? [168] : []), ...(maxBuckets > 168 ? [maxBuckets] : [])].map((hours) => <Button key={hours} aria-pressed={range === hours} variant={range === hours ? "solid" : "soft"}
                    onClick={() => setRange(hours)}>{t(hours === 24 ? "trafficEvidence.window24" : hours === 168 ? "trafficEvidence.window7d" : "trafficEvidence.windowRetained", { days: hours / 24 })}</Button>)}
                  {data.hourRetentionDays > 0 && <span className="text-sm text-muted-foreground">{t("trafficEvidence.retentionInfo", { days: data.hourRetentionDays, hours: data.incidentRetentionHours })}</span>}
                </div>
                {state.data?.range === range ? <TrafficHourPanel key={range} rows={data.hours} now={now} count={Math.min(range, maxBuckets)} node={node} />
                  : !state.error && <AdminPageLoading variant="table" className="p-0 md:p-0" />}
              </Tabs.Content>
            </Tabs.Root>
          )}
        </>
      )}
      {selected && <IncidentDetail key={selected.id} agentId={agentId} selected={selected} close={() => setSelected(undefined)} onRead={refreshRead} />}
    </>
  );
}

export default function TrafficEvidencePage() {
  const { t } = useTranslation();
  const { nodeList } = useNodeList();
  const { metrics } = useConnect();
  const [selection, setSelection] = useState("");
  const [search, setSearch] = useState("");
  const load = useCallback((signal: AbortSignal) => connectUnary({ signal }, (signal, timeoutMs) =>
    metrics.getTrafficEvidenceOverview({}, { signal, timeoutMs }),
  ), [metrics]);
  const overview = useEvidencePoll(load, 15_000, "traffic-evidence:overview");
  const node = nodeList?.find((row) => row.uuid === selection) ?? nodeList?.[0];
  const now = Number(overview.data?.serverTime?.seconds ?? Math.floor(Date.now() / 1_000));
  const nodes = overview.data?.nodes ?? [];
  const byId = new Map(nodes.map((row) => [row.agentId, row]));
  const enabled = (row: TrafficEvidenceNode) => row.monitoringEnabled || row.monitoring?.state === TrafficMonitoringState.MANUAL ||
    row.monitoring?.state === TrafficMonitoringState.RUNNING;
  const health = (row: TrafficEvidenceNode) => !overview.error && trafficHealth({online: row.agentOnline, monitoring: isTrafficMonitoring(row.monitoring?.state),
    iface: row.monitoring?.interfaceName, reason: row.monitoring?.reasonCode, coverage: row.coverage,
    through: Number(row.dataThrough?.seconds ?? 0n), received: Number(row.lastReportedAt?.seconds ?? 0n), now}) === "fresh";
  const alerts = nodeList?.filter((item) => (byId.get(item.uuid)?.unreadIncidentsIn72Hours ?? 0) > 0) ?? [];
  function nextAlert() {
    if (!alerts.length) return;
    const next = (alerts.findIndex((item) => item.uuid === node?.uuid) + 1) % alerts.length;
    setSearch("");
    setSelection(alerts[next].uuid);
  }
  return (
    <div className="mx-auto w-full min-w-0 max-w-6xl space-y-4">
      <AdminPageTitle description={t("trafficEvidence.description")}>{t("trafficEvidence.title")}</AdminPageTitle>
      {overview.updatedAt && <small className="text-muted-foreground">{t("snapshot.updated", { time: new Date(overview.updatedAt).toLocaleString() })}</small>}
      {overview.error && <p role="status" className="text-sm text-muted-foreground">{t("trafficEvidence.overviewUnavailable")}</p>}
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4" aria-label={t("trafficEvidence.overview")}>
        {[
          ["enabledNodes", overview.data ? nodes.filter(enabled).length : "—"],
          ["healthyNodes", overview.data ? nodes.filter((row) => enabled(row) && health(row)).length : "—"],
          ["degradedNodes", overview.data ? nodes.filter((row) => enabled(row) && !health(row)).length : "—"],
          ["alertNodes", overview.data ? nodes.filter((row) => row.incidentsIn72Hours > 0).length : "—"],
        ].map(([key, count]) => <div key={key} className="rounded-lg border border-[var(--gray-a5)] bg-transparent p-3">
          <div className="text-sm text-muted-foreground">{t(`trafficEvidence.${key}`)}</div>
          <div className="text-xl font-semibold tabular-nums">{count}</div>
          {key === "alertNodes" && (
            <div className="text-xs text-muted-foreground">
              {overview.data ? t("trafficEvidence.unreadNodes", { n: nodes.filter((row) => row.unreadIncidentsIn72Hours > 0).length }) : "—"}
            </div>
          )}
        </div>)}
      </div>
      {node ? (
        <NodeEvidence key={node.uuid} node={node} onRead={overview.refresh} selector={<div className="flex min-w-0 flex-1 flex-col gap-1 sm:max-w-sm">
          <span className="text-sm font-medium">{t("trafficEvidence.node")}</span>
          <TextField.Root type="search" value={search} onChange={(event) => setSearch(event.target.value)}
            aria-label={t("trafficEvidence.searchNodes")} placeholder={t("trafficEvidence.searchNodes")} />
          <Select.Root value={node.uuid} onValueChange={setSelection}>
            <Select.Trigger className="w-full min-w-0" aria-label={t("trafficEvidence.node")} />
            <Select.Content>{nodeList?.filter((item) => item.uuid === node.uuid || item.name.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase())).map((item) => {
              const row = byId.get(item.uuid);
              return <Select.Item key={item.uuid} value={item.uuid}>{item.name}{row && enabled(row) ? ` · ${t(health(row) ? "trafficEvidence.fresh" : "trafficEvidence.needsAttention")}` : ""}
                {!!row?.unreadIncidentsIn72Hours && ` · ${t("trafficEvidence.nodeUnread", { n: row.unreadIncidentsIn72Hours })}`}
              </Select.Item>;
            })}</Select.Content>
          </Select.Root>
          {byId.get(node.uuid) && <div className="flex flex-wrap gap-1.5" aria-label={t("trafficEvidence.detailCoverage")}>{([
              [t("trafficEvidence.programDetails"), byId.get(node.uuid)?.socketProgramState],
              ["TCP",byId.get(node.uuid)?.localTcpState,"trafficEvidence.exchangePartial"],
              ["Unix",byId.get(node.uuid)?.localUnixState,"trafficEvidence.exchangePartial"],
              [t("trafficEvidence.containerTitle"),byId.get(node.uuid)?.containerPathState],
            ]).map(([name,state,partialLabel])=><Badge key={name} variant="soft" color={state === "unavailable" ? "amber" : "gray"}>
              {name}: {t(state === "partial" && partialLabel ? partialLabel : `trafficEvidence.detailState.${state || "unknown"}`)}
            </Badge>)}</div>}
          {!!alerts.length && <Button type="button" variant="soft" size="1" onClick={nextAlert}>{t("trafficEvidence.nextAlert")}</Button>}
        </div>} />
      ) : nodeList === null ? <AdminPageLoading variant="table" className="p-0 md:p-0" /> : <p role="status">{t("trafficEvidence.noNodes")}</p>}
    </div>
  );
}
