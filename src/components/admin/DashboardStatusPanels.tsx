import { PanelHeader, DashboardRankingItemLink, DatabaseStatusLine, relativeTime } from "./DashboardPanelParts";
import { AdminChartPlaceholder } from "@/components/admin/AdminLoading";
import {
    BellRing,
    CheckCircle2,
    Clock3,
    Cpu,
    HardDrive,
    MemoryStick,
    Route
} from "lucide-react";
import React from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate } from "react-router-dom";
import {
    CartesianGrid,
    Line,
    LineChart,
    Tooltip,
    XAxis,
    YAxis
} from "recharts";

import {
    prefetchDashboardAlertItems
} from "@/api/connect/dashboard";
import { ChartContainer } from "@/components/ui/chart";
import {
    type DashboardAlertKind,
    type DashboardAlertSummary,
    type DashboardChartsData,
    type DashboardData, type DashboardResourceRankItem
} from "@/utils/dashboard";
import {
    dashboardAlertCategoryPath,
    dashboardAlertDetailPath,
    formatBillingAlertStatus,
    serverAlertKinds,
} from "@/utils/adminAlertFilters";
import { formatBytes } from "@/utils/unitHelper";

export function AlertOverviewPanel({
  data,
  locale,
  accountKey = "authenticated",
}: {
  data: DashboardData;
  locale: string;
  accountKey?: string;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const prepareCategory = React.useCallback((kind: DashboardAlertKind) => {
    if (serverAlertKinds.has(kind)) {
      void prefetchDashboardAlertItems(kind, accountKey).catch(() => undefined);
    }
  }, [accountKey]);
  const openCategory = React.useCallback(async (
    event: React.MouseEvent<HTMLAnchorElement>,
    kind: DashboardAlertKind,
    to: string,
  ) => {
    if (
      !serverAlertKinds.has(kind)
      || event.button !== 0
      || event.metaKey
      || event.ctrlKey
      || event.shiftKey
      || event.altKey
    ) return;
    event.preventDefault();
    try {
      await prefetchDashboardAlertItems(kind, accountKey);
    } catch {
      // The destination page keeps its normal error handling if prefetch fails.
    }
    navigate(to);
  }, [accountKey, navigate]);
  const items: Array<{
    kind: DashboardAlertKind;
    label: string;
    summary: DashboardAlertSummary;
    marker: string;
  }> = [
    { kind: "offline", label: t("admin_dashboard.alert_offline"), summary: data.alerts.offline, marker: "bg-[var(--red-9)]" },
    { kind: "resource", label: t("admin_dashboard.alert_resource"), summary: data.alerts.resource, marker: "bg-[var(--orange-9)]" },
    { kind: "latency_loss", label: t("admin_dashboard.alert_latency_loss"), summary: data.alerts.latency_loss, marker: "bg-[var(--orange-9)]" },
    { kind: "traffic", label: t("admin_dashboard.alert_traffic"), summary: data.alerts.traffic, marker: "bg-[var(--accent-9)]" },
    { kind: "return_route", label: t("admin_dashboard.alert_return_route"), summary: data.alerts.return_route, marker: "bg-[var(--orange-9)]" },
    { kind: "billing", label: t("admin_dashboard.alert_billing"), summary: data.alerts.billing, marker: "bg-[var(--gray-8)]" },
  ];
  const available = items.filter((item) => !item.summary.error);
  const current = available.reduce((total, item) => total + item.summary.current, 0);
  const affected = available.reduce((total, item) => total + item.summary.affected_nodes, 0);
  const recovered = available.reduce((total, item) => total + item.summary.recovered_today, 0);

  return (
    <section
      className="flex h-full min-w-0 flex-col rounded-lg border border-[var(--gray-a5)] bg-transparent p-4"
      style={{ containerType: "inline-size" }}
    >
      <PanelHeader
        title={t("admin_dashboard.alerts_overview")}
        description={t("admin_dashboard.alerts_overview_hint")}
        trailing={<BellRing size={18} className="mt-0.5 text-muted-foreground" />}
      />
      <div className="grid grid-cols-3 divide-x pb-3">
        {[
          [t("admin_dashboard.current_alerts"), current, "text-[var(--red-11)]"],
          [t("admin_dashboard.affected_nodes"), affected, "text-[var(--orange-11)]"],
          [t("admin_dashboard.recovered_today"), recovered, "text-[var(--green-11)]"],
        ].map(([label, value, color], index) => (
          <div key={String(label)} className={index === 0 ? "pr-3" : "px-3"}>
            <div className={`text-xl font-semibold leading-none tabular-nums ${color}`}>{value}</div>
            <div className="mt-1 text-[11px] text-muted-foreground">{label}</div>
          </div>
        ))}
      </div>
      <div className="dashboard-alert-grid grid flex-1 auto-rows-fr">
        {items.map((item) => {
          const latest = item.summary.latest_alert;
          const categoryTo = dashboardAlertCategoryPath(item.kind);
          const detailTo = dashboardAlertDetailPath(item.kind, latest);
          const detailSummary = item.kind === "billing"
            ? formatBillingAlertStatus(latest?.due_at, locale)
            : item.kind === "offline"
              ? item.label
              : item.kind === "latency_loss"
                ? latest?.task_name || item.label
                : latest?.title || item.label;
          return (
            <div
              key={item.kind}
              className="flex min-h-16 min-w-0 flex-col justify-start gap-1.5 border-t border-[var(--gray-a5)] px-1 py-3"
            >
              <Link
                to={categoryTo}
                onPointerEnter={() => prepareCategory(item.kind)}
                onFocus={() => prepareCategory(item.kind)}
                onTouchStart={() => prepareCategory(item.kind)}
                onClick={(event) => void openCategory(event, item.kind, categoryTo)}
                className="flex min-w-0 items-start justify-between gap-2 rounded-sm text-xs outline-none hover:text-[var(--accent-11)] focus-visible:ring-2 focus-visible:ring-[var(--accent-8)]"
              >
                <span className="flex min-w-0 items-start gap-1.5 font-medium">
                  <span className={`mt-1 size-1.5 shrink-0 rounded-full ${item.marker}`} />
                  <span className="break-words leading-4">{item.label}</span>
                </span>
                <strong className="shrink-0 font-semibold tabular-nums text-foreground">
                  {item.summary.error ? "-" : item.summary.current}
                </strong>
              </Link>
              {item.summary.error ? (
                <span className="break-words text-[11px] leading-4 text-[var(--red-11)]">
                  {t("admin_dashboard.not_available")}
                </span>
              ) : item.summary.current === 0 ? (
                <span className="flex items-center gap-1 text-[11px] leading-4 text-[var(--green-11)]">
                  <CheckCircle2 size={12} className="shrink-0" />
                  {t("admin_dashboard.alert_normal", "正常")}
                </span>
              ) : latest ? (
                <Link
                  to={detailTo}
                  className="min-w-0 break-words rounded-sm text-[11px] leading-4 text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-[var(--accent-8)]"
                >
                  <span className="font-medium text-foreground">{latest.node_name || latest.task_name || item.label}</span>
                  {detailSummary ? <span> · {detailSummary}</span> : null}
                  {latest.occurred_at ? (
                    <span className="mt-0.5 flex items-center gap-1 text-[10px] text-muted-foreground">
                      <Clock3 size={10} />
                      {relativeTime(latest.occurred_at, locale, t("admin_dashboard.not_available"))}
                    </span>
                  ) : null}
                </Link>
              ) : (
                <Link
                  to={categoryTo}
                  onPointerEnter={() => prepareCategory(item.kind)}
                  onFocus={() => prepareCategory(item.kind)}
                  onTouchStart={() => prepareCategory(item.kind)}
                  onClick={(event) => void openCategory(event, item.kind, categoryTo)}
                  className="break-words text-[11px] leading-4 text-muted-foreground hover:text-foreground"
                >
                  {t("admin_dashboard.affected_nodes", { count: item.summary.affected_nodes })}
                </Link>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}

export function LatencyPanel({
  charts,
  locale,
  requestError,
  warningCount,
}: {
  charts: DashboardChartsData | null;
  locale: string;
  requestError?: string | null;
  warningCount: number;
}) {
  const { t } = useTranslation();
  const points = React.useMemo(
    () => (charts?.latency.points ?? []).map((point) => {
      const date = new Date(point.time);
      return {
        ...point,
        timestamp: date.getTime(),
        label: new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit" }).format(date),
      };
    }),
    [charts?.latency.points, locale],
  );
  const ticks = React.useMemo(
    () => points.filter((point) => new Date(point.timestamp).getMinutes() === 0).map((point) => point.timestamp),
    [points],
  );
  return (
    <section className="min-h-[148px] rounded-lg border border-[var(--gray-a5)] bg-transparent p-4">
      <PanelHeader
        title={t("admin_dashboard.latency_overview")}
        description={t("admin_dashboard.latency_overview_hint")}
        trailing={(
          <span className="mt-0.5 flex shrink-0 items-center gap-3 text-xs text-muted-foreground">
            <span className="flex items-center gap-1.5">
              <span className="size-2 rounded-sm bg-[var(--accent-9)]" />
              {t("admin_dashboard.average_latency")}
            </span>
          </span>
        )}
      />
      <div className="grid min-h-[78px] grid-cols-1 items-center gap-3 md:grid-cols-[17rem_minmax(0,1fr)]">
        <div className="grid grid-cols-3 divide-x divide-[var(--gray-a4)]">
          {[
            [charts ? `${charts.latency.average.toFixed(0)} ms` : "-", t("admin_dashboard.average_latency"), "text-foreground"],
            [charts?.latency.targets ?? "-", t("admin_dashboard.monitor_targets"), "text-[var(--accent-11)]"],
            [warningCount, t("admin_dashboard.packet_loss_alerts"), "text-[var(--orange-11)]"],
          ].map(([value, label, color], index) => (
            <div key={String(label)} className={index === 0 ? "pr-3" : "px-3"}>
              <div className={`text-xl font-semibold leading-none tabular-nums ${color}`}>{value}</div>
              <div className="mt-1.5 text-[11px] text-muted-foreground">{label}</div>
            </div>
          ))}
        </div>
        {requestError || charts?.latency.error ? (
          <div className="flex h-[78px] items-center justify-center text-xs text-[var(--red-11)]">
            {t("admin_dashboard.data_unavailable")}
          </div>
        ) : charts ? (
          <ChartContainer
            config={{ average: { label: t("admin_dashboard.average_latency"), color: "var(--accent-9)" } }}
            className="h-[78px] w-full aspect-auto"
          >
            <LineChart data={points} margin={{ top: 3, right: 3, left: 0, bottom: 0 }}>
              <CartesianGrid vertical={false} strokeDasharray="3 3" stroke="var(--km-admin-divider, var(--gray-a4))" />
              <XAxis
                dataKey="timestamp"
                type="number"
                domain={["dataMin", "dataMax"]}
                ticks={ticks}
                tickFormatter={(value) => new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit" }).format(new Date(Number(value)))}
                tickLine={false}
                axisLine={false}
              />
              <YAxis hide domain={["auto", "auto"]} />
              <Tooltip
                content={({ active, payload }) => active && payload?.length ? (
                  <div className="rounded-md border border-[var(--gray-a5)] bg-[var(--km-admin-surface-solid,var(--background))] px-3 py-2 text-xs shadow-sm">
                    <div className="text-muted-foreground">{String(payload[0]?.payload?.label ?? "-")}</div>
                    <div className="mt-1 font-medium">{Number(payload[0]?.value ?? 0).toFixed(1)} ms</div>
                  </div>
                ) : null}
              />
              <Line type="monotone" dataKey="average" stroke="var(--color-average)" strokeWidth={2} dot={{ r: 2 }} activeDot={{ r: 4 }} isAnimationActive={false} />
            </LineChart>
          </ChartContainer>
        ) : (
          <AdminChartPlaceholder minHeight="min-h-[78px]" />
        )}
      </div>
    </section>
  );
}

export function ReturnRouteStatusPanel({ data, locale }: { data: DashboardData; locale: string }) {
  const { t } = useTranslation();
  const status = data.return_route;
  const total = Math.max(0, status.active ?? status.tasks ?? 0);
  const healthy = Math.min(total, Math.max(0, status.healthy));
  const switched = Math.min(total - healthy, Math.max(0, status.switched));
  const abnormal = Math.min(total - healthy - switched, Math.max(0, status.abnormal));
  const healthyEnd = total > 0 ? (healthy / total) * 360 : 0;
  const switchedEnd = total > 0 ? ((healthy + switched) / total) * 360 : 0;
  const abnormalEnd = total > 0 ? ((healthy + switched + abnormal) / total) * 360 : 0;
  const latest = status.latest_event;
  const latestName = [latest?.node_name, latest?.task_name].filter(Boolean).join(" · ");
  const statusMessage = switched > 0
    ? t("admin_dashboard.return_route_changed_tasks", { count: switched })
    : abnormal > 0
      ? t("admin_dashboard.return_route_abnormal_tasks", { count: abnormal })
      : t("admin_dashboard.return_route_all_normal");

  return (
    <Link
      to="/admin/return-route"
      className="group block h-full rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-8)]"
    >
      <section className="h-full min-h-[286px] rounded-lg border border-[var(--gray-a5)] bg-transparent p-4 transition-colors group-hover:border-[var(--accent-a7)]">
        <PanelHeader
          title={t("admin_dashboard.return_route_status")}
          description={t("admin_dashboard.return_route_status_hint")}
          trailing={<Route size={18} className="mt-0.5 text-muted-foreground" />}
        />
        {total === 0 ? (
          <div className="flex min-h-[218px] items-center justify-center gap-5">
            <div className="size-28 shrink-0 rounded-full border-[10px] border-[var(--gray-a5)]" />
            <span className="max-w-44 text-sm leading-6 text-muted-foreground">
              {t("admin_dashboard.return_route_none")}
            </span>
          </div>
        ) : (
          <>
            <div className="text-center text-sm font-medium text-foreground sm:text-left">
              {statusMessage}
            </div>
            <div className="mt-3 grid grid-cols-1 items-center gap-4 sm:grid-cols-[8rem_minmax(0,1fr)]">
              <div className="flex justify-center">
                <div
                  className="relative size-28 rounded-full"
                  style={{
                    background: `conic-gradient(var(--green-9) 0 ${healthyEnd}deg, var(--orange-9) ${healthyEnd}deg ${switchedEnd}deg, var(--red-9) ${switchedEnd}deg ${abnormalEnd}deg, var(--gray-a5) ${abnormalEnd}deg 360deg)`,
                  }}
                >
                  <div className="absolute inset-[10px] flex flex-col items-center justify-center rounded-full bg-[var(--km-admin-canvas,var(--accent-1))]">
                    <span className="text-xl font-semibold tabular-nums">{healthy} / {total}</span>
                    <span className="mt-0.5 text-xs text-muted-foreground">{t("admin_dashboard.return_route_healthy")}</span>
                  </div>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-x-5 gap-y-2.5 text-sm sm:grid-cols-1">
                {[
                  [t("admin_dashboard.return_route_normal"), healthy, "bg-[var(--green-9)]"],
                  [t("admin_dashboard.return_route_changed"), switched, "bg-[var(--orange-9)]"],
                  [t("admin_dashboard.return_route_abnormal"), abnormal, "bg-[var(--red-9)]"],
                  [t("admin_dashboard.return_route_recent_events"), status.recent_events, "bg-[var(--gray-8)]"],
                ].map(([label, value, marker]) => (
                  <div key={String(label)} className="flex items-center justify-between gap-3">
                    <span className="flex min-w-0 items-center gap-2 text-muted-foreground">
                      <span className={`size-1.5 shrink-0 rounded-full ${marker}`} />
                      <span className="truncate">{label}</span>
                    </span>
                    <span className="shrink-0 font-medium tabular-nums text-foreground">{value}</span>
                  </div>
                ))}
              </div>
            </div>
            {latest ? (
              <div className="mt-5 flex items-end justify-between gap-3 border-t pt-3 text-xs">
                <div className="min-w-0">
                  <div className="truncate font-medium text-foreground">
                    {t("admin_dashboard.return_route_latest_change")}{latestName ? ` · ${latestName}` : ""}
                  </div>
                  <div className="mt-1 truncate leading-5 text-muted-foreground">
                    {t("admin_dashboard.return_route_expected")} {latest.expected_line || t("admin_dashboard.not_available")}
                    {" · "}
                    {t("admin_dashboard.return_route_current")} {latest.to_line || t("admin_dashboard.not_available")}
                  </div>
                </div>
                <span className="flex h-5 shrink-0 items-center gap-1 leading-5 text-muted-foreground">
                  <Clock3 size={14} />
                  {relativeTime(latest.occurred_at, locale, t("admin_dashboard.not_available"))}
                </span>
              </div>
            ) : null}
          </>
        )}
      </section>
    </Link>
  );
}

export function StoragePanel({ data, locale }: { data: DashboardData; locale: string }) {
  const { t } = useTranslation();
  const storageTotal = data.storage.database_files + data.storage.wal + data.storage.shm;
  const storageParts = [
    {
      label: t("admin_dashboard.database_files"),
      value: data.storage.database_files,
      barClass: "bg-[var(--accent-9)]",
      labelClass: "font-medium text-foreground",
    },
    {
      label: "WAL",
      value: data.storage.wal,
      barClass: "bg-[var(--orange-9)]",
      labelClass: "text-muted-foreground",
    },
    {
      label: "SHM",
      value: data.storage.shm,
      barClass: "bg-[var(--gray-9)]",
      labelClass: "text-muted-foreground",
    },
  ];

  return (
    <section className="h-full rounded-lg border border-[var(--gray-a5)] bg-transparent p-4">
      <PanelHeader
        title={t("admin_dashboard.database_usage")}
        trailing={<span className="text-sm font-semibold tabular-nums text-foreground">{formatBytes(storageTotal)}</span>}
      />
      <div className="space-y-2 text-xs">
        <div className="space-y-2">
          {storageParts.map((part) => {
            const share = storageTotal > 0 ? (part.value / storageTotal) * 100 : 0;
            return (
              <div
                key={part.label}
                className="grid grid-cols-[minmax(4.5rem,auto)_minmax(2.5rem,1fr)_5.5rem] items-center gap-2"
              >
                <span className={part.labelClass}>{part.label}</span>
                <div className="h-1.5 overflow-hidden rounded-full bg-[var(--gray-a4)]">
                  <div
                    className={`h-full rounded-full ${part.barClass}`}
                    style={{ width: `${share}%` }}
                  />
                </div>
                <span className="text-right tabular-nums text-muted-foreground">
                  {formatBytes(part.value)}
                </span>
              </div>
            );
          })}
        </div>
        <div className="grid grid-cols-2 gap-3 border-t pt-2">
          <div className="min-w-0">
            <span>{t("admin_dashboard.retention_period")}</span>
            <div className="mt-0.5 truncate tabular-nums text-muted-foreground">
              {data.storage.retention_days > 0
                ? t("admin_dashboard.days", { count: data.storage.retention_days })
                : t("admin_dashboard.not_available")}
            </div>
          </div>
          <div className="min-w-0 text-right">
            <span>{t("admin_dashboard.last_compaction")}</span>
            <div className="mt-0.5 truncate tabular-nums text-muted-foreground">
              {relativeTime(data.storage.last_compacted_at, locale, t("admin_dashboard.not_available"))}
            </div>
          </div>
        </div>
      </div>
      <DatabaseStatusLine status={data.database.main} />
      <DatabaseStatusLine status={data.database.monitoring} />
    </section>
  );
}

export function ResourceRankingPanel({ data, limit }: { data: DashboardData; limit: number }) {
  const { t } = useTranslation();
  const groups: Array<{
    key: "cpu" | "memory" | "disk";
    label: string;
    icon: React.ReactNode;
    items: DashboardResourceRankItem[];
    color: string;
  }> = [
    {
      key: "cpu",
      label: t("admin_dashboard.top_cpu"),
      icon: <Cpu size={16} />,
      items: data.resources?.cpu ?? [],
      color: "bg-[var(--accent-9)]",
    },
    {
      key: "memory",
      label: t("admin_dashboard.top_memory"),
      icon: <MemoryStick size={16} />,
      items: data.resources?.memory ?? [],
      color: "bg-[var(--green-9)]",
    },
    {
      key: "disk",
      label: t("admin_dashboard.top_disk"),
      icon: <HardDrive size={16} />,
      items: data.resources?.disk ?? [],
      color: "bg-[var(--orange-9)]",
    },
  ];

  return (
    <section className="rounded-lg border border-[var(--gray-a5)] bg-transparent p-4">
      <PanelHeader
        title={t("admin_dashboard.resource_ranking")}
        description={t("admin_dashboard.resource_ranking_hint")}
        trailing={(
          <span className="rounded-full bg-[var(--accent-a3)] px-2.5 py-1 text-xs font-medium text-[var(--accent-11)]">
            Top {limit}
          </span>
        )}
      />
      <div
        className="grid gap-5"
        style={{ gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 16rem), 1fr))" }}
      >
        {groups.map((group) => (
          <div key={group.key} className="min-w-0">
            <div className="mb-2 flex items-center gap-2 text-sm font-medium text-muted-foreground">
              <span className="text-[var(--accent-11)]">{group.icon}</span>
              {group.label}
            </div>
            {group.items.length === 0 ? (
              <div className="flex min-h-28 items-center justify-center text-xs text-muted-foreground">
                {t("admin_dashboard.no_live_resource_data")}
              </div>
            ) : (
              <div className={limit >= 15 ? "space-y-2" : "space-y-2.5"}>
                {group.items.map((item, index) => {
                  const value = Math.max(0, Math.min(100, item[group.key]));
                  return (
                    <DashboardRankingItemLink key={item.uuid} href={item.detail_url}>
                      <div className="mb-1 flex items-center justify-between gap-2 text-xs">
                        <span className="min-w-0 truncate text-foreground">
                          <span className="mr-1 text-muted-foreground">{index + 1}.</span>
                          {item.name}
                        </span>
                        <strong className="shrink-0 font-semibold tabular-nums">{value.toFixed(1)}%</strong>
                      </div>
                      <div className="h-1.5 overflow-hidden rounded-full bg-[var(--gray-a4)]">
                        <div className={`h-full rounded-full ${group.color}`} style={{ width: `${value}%` }} />
                      </div>
                    </DashboardRankingItemLink>
                  );
                })}
              </div>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}
