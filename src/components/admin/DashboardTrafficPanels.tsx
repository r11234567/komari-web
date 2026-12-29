import { PanelHeader, DashboardRankingItemLink, DashboardRankingGrid, DashboardRankingItem } from "./DashboardPanelParts";
import { AdminChartPlaceholder } from "@/components/admin/AdminLoading";
import {
    Activity, ArrowRight,
    ArrowUpDown, CheckCircle2, Timer,
    WifiOff
} from "lucide-react";
import React from "react";
import { useTranslation } from "react-i18next";
import {
    Bar,
    BarChart,
    CartesianGrid,
    Line,
    LineChart,
    Tooltip,
    XAxis,
    YAxis,
} from "recharts";

import { ChartContainer } from "@/components/ui/chart";
import {
    dashboardTrafficPlot, type DashboardChartsData, type DashboardTrafficBucket
} from "@/utils/dashboard";
import { evidenceByteLabel } from "@/utils/trafficEvidence";

export function TrafficTrendPanel({
  trend,
  status,
  error,
  axisWidth,
}: {
  trend: DashboardTrafficBucket[] | null;
  status?: import("@/utils/dashboard").DashboardTrafficTrend | null;
  error: string | null;
  axisWidth: number;
}) {
  const { t, i18n } = useTranslation();
  const formatTraffic = (value: number) => evidenceByteLabel(value, i18n.resolvedLanguage ?? "en");
  const plot = React.useMemo(() => trend && dashboardTrafficPlot(trend, status), [trend, status]);
  const ticks = React.useMemo(
    () => (plot ?? [])
      .filter((bucket) => {
        const date = new Date(bucket.timestamp);
        return date.getMinutes() === 0 && date.getHours() % 2 === 0;
      })
      .map((bucket) => bucket.timestamp),
    [plot],
  );
  const tickFormatter = React.useCallback((value: number) => {
    const date = new Date(value);
    const part = (partValue: number) => String(partValue).padStart(2, "0");
    if (date.getHours() === 0) {
      return `${part(date.getMonth() + 1)}-${part(date.getDate())} 00:00`;
    }
    return `${part(date.getHours())}:00`;
  }, []);
  return (
    <section className="@container flex h-full min-w-0 flex-col rounded-md border border-[var(--gray-a5)] bg-transparent p-4">
      <PanelHeader
        title={t("admin_dashboard.today_traffic")}
        description={t("admin_dashboard.hourly_traffic_hint", { minutes: (status?.intervalSeconds ?? 900) / 60 })}
        responsive
        trailing={(
          <div className="mt-0.5 flex shrink-0 items-center gap-3 text-xs text-muted-foreground">
            <span className="flex items-center gap-1.5"><span className="size-2 rounded-sm bg-[var(--accent-9)]" />{t("admin_dashboard.upload")}</span>
            <span className="flex items-center gap-1.5"><span className="size-2 rounded-sm bg-[var(--orange-9)]" />{t("admin_dashboard.download")}</span>
          </div>
        )}
      />
      {status && status.coverage !== "complete" && status.coverage !== "unavailable" ? (
        <p role="status" data-testid="traffic-coverage" className="mb-2 text-xs text-muted-foreground">
          {status.intervalSeconds !== status.requestedIntervalSeconds
            ? t("admin_dashboard.traffic_coarse", { minutes: status.intervalSeconds / 60 })
            : t(status.warning === "minute_history_unavailable" ? "admin_dashboard.traffic_minute_gap"
              : status.warning === "traffic_unplaced_after_gap" ? "admin_dashboard.traffic_unplaced_after_gap"
              : "admin_dashboard.traffic_partial")}
          {status.dataEnd ? ` · ${t("admin_dashboard.traffic_data_end", { time: new Date(status.dataEnd).toLocaleString() })}` : ""}
        </p>
      ) : null}
      {error || status?.coverage === "unavailable" ? (
        <div className="flex min-h-[220px] flex-1 items-center justify-center text-sm text-[var(--red-11)]">
          {t("admin_dashboard.data_unavailable")}
        </div>
      ) : plot ? (
        <ChartContainer
          config={{
            up: { label: t("admin_dashboard.upload"), color: "var(--accent-9)" },
            down: { label: t("admin_dashboard.download"), color: "var(--orange-9)" },
          }}
          className="min-h-[220px] w-full flex-1 aspect-auto"
        >
          <LineChart data={plot} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
            <CartesianGrid vertical={false} strokeDasharray="3 3" stroke="var(--km-admin-divider, var(--gray-a4))" />
            <XAxis
              dataKey="timestamp"
              type="number"
              domain={["dataMin", "dataMax"]}
              ticks={ticks}
              tickFormatter={tickFormatter}
              tickLine={false}
              axisLine={false}
            />
            <YAxis tickLine={false} axisLine={false} width={axisWidth} tickFormatter={(value) => formatTraffic(Number(value)).replace(" ", "")} />
            <Tooltip
              content={({ active, payload }) => active && payload?.length ? (
                <div className="rounded-md border border-[var(--gray-a5)] bg-[var(--km-admin-surface-solid,var(--background))] px-3 py-2 text-xs shadow-sm">
                  <div className="mb-1.5 text-muted-foreground">{String(payload[0]?.payload?.hour ?? "-")}</div>
                  <div className="font-medium text-[var(--accent-11)]">{t("admin_dashboard.upload")}: {formatTraffic(Number(payload[0]?.value ?? 0))}</div>
                  <div className="mt-1 font-medium text-[var(--orange-11)]">{t("admin_dashboard.download")}: {formatTraffic(Number(payload[1]?.value ?? 0))}</div>
                </div>
              ) : null}
            />
            <Line type="monotone" dataKey="up" stroke="var(--color-up)" strokeWidth={2} dot={{ r: 1.5 }} activeDot={{ r: 3 }} isAnimationActive={false} />
            <Line type="monotone" dataKey="down" stroke="var(--color-down)" strokeWidth={2} dot={{ r: 1.5 }} activeDot={{ r: 3 }} isAnimationActive={false} />
          </LineChart>
        </ChartContainer>
      ) : <AdminChartPlaceholder minHeight="min-h-[220px]" />}
    </section>
  );
}

export function BillingTrendPanel({
  charts,
  error,
  data,
  axisWidth,
}: {
  charts: DashboardChartsData | null;
  error: string | null;
  data: Array<Omit<DashboardChartsData["traffic"]["daily"][number], "billable"> & { label: string; billable: number | null }>;
  axisWidth: number;
}) {
  const { t, i18n } = useTranslation();
  const formatTraffic = (value: number) => evidenceByteLabel(value, i18n.resolvedLanguage ?? "en");
  return (
    <section className="@container flex h-full min-w-0 flex-col rounded-md border border-[var(--gray-a5)] bg-transparent p-4">
      <PanelHeader
        title={t("admin_dashboard.daily_billable")}
        description={t("admin_dashboard.daily_billable_hint")}
        responsive
        trailing={<span className="rounded-full bg-[var(--accent-a3)] px-2.5 py-1 text-xs font-medium text-[var(--accent-11)]">{t("admin_dashboard.recent_month")}</span>}
      />
      {charts && !charts.traffic.error && !charts.traffic.history_ready ? (
        <p className="mb-2 text-xs text-muted-foreground">{t("admin_dashboard.history_preparing")}</p>
      ) : null}
      {charts?.traffic.today_error && !charts.traffic.error ? <p role="status" className="mb-2 text-xs text-[var(--orange-11)]">{t("admin_dashboard.traffic_today_unavailable")}</p> : null}
      {error || charts?.traffic.error ? (
        <div className="flex min-h-[220px] flex-1 items-center justify-center text-sm text-[var(--red-11)]">
          {t("admin_dashboard.data_unavailable")}
        </div>
      ) : charts ? (
        <ChartContainer config={{ billable: { label: t("admin_dashboard.billable"), color: "var(--accent-9)" } }} className="min-h-[220px] w-full flex-1 aspect-auto">
          <BarChart data={data} margin={{ top: 8, right: 4, left: 0, bottom: 0 }}>
            <CartesianGrid vertical={false} strokeDasharray="3 3" stroke="var(--km-admin-divider, var(--gray-a4))" />
            <XAxis dataKey="label" tickLine={false} axisLine={false} interval="preserveStartEnd" minTickGap={24} />
            <YAxis tickLine={false} axisLine={false} width={axisWidth} tickFormatter={(value) => formatTraffic(Number(value)).replace(" ", "")} />
            <Tooltip
              cursor={{ fill: "var(--accent-a3)" }}
              content={({ active, payload, label }) => active && payload?.length ? (
                <div className="rounded-md border border-[var(--gray-a5)] bg-[var(--km-admin-surface-solid,var(--background))] px-3 py-2 text-xs shadow-sm">
                  <div className="mb-1 text-muted-foreground">{label}</div>
                  <div className="font-medium">{t("admin_dashboard.billable")}: {formatTraffic(Number(payload[0]?.value ?? 0))}</div>
                </div>
              ) : null}
            />
            <Bar dataKey="billable" fill="var(--color-billable)" radius={[2, 2, 0, 0]} maxBarSize={24} isAnimationActive={false} />
          </BarChart>
        </ChartContainer>
      ) : <AdminChartPlaceholder minHeight="min-h-[220px]" />}
    </section>
  );
}

export function DailyTrafficRankingPanel({
  charts,
  error,
  limit,
}: {
  charts: DashboardChartsData | null;
  error: string | null;
  limit: number;
}) {
  const { t, i18n } = useTranslation();
  const formatTraffic = (value: number) => evidenceByteLabel(value, i18n.resolvedLanguage ?? "en");
  const items = charts?.traffic.ranking ?? [];
  const maximum = items[0]?.billable ?? 0;
  return (
    <section className="h-full min-w-0 rounded-lg border border-[var(--gray-a5)] bg-transparent p-4">
      <PanelHeader
        title={t("admin_dashboard.daily_traffic_ranking")}
        description={t("admin_dashboard.daily_traffic_ranking_hint")}
        trailing={(
          <span className="flex shrink-0 items-center gap-1.5 rounded-full bg-[var(--accent-a3)] px-2.5 py-1 text-xs font-medium text-[var(--accent-11)]">
            <ArrowUpDown size={13} /> Top {limit}
          </span>
        )}
      />
      {error || charts?.traffic.error || charts?.traffic.ranking_error ? (
        <div className="flex min-h-44 items-center justify-center text-sm text-[var(--red-11)]">
          {t("admin_dashboard.data_unavailable")}
        </div>
      ) : !charts ? (
        <div className="flex min-h-[220px] flex-col justify-center gap-3 py-2" role="status" aria-busy="true">
          {[0, 1, 2, 3].map((row) => (
            <div key={row} className="space-y-1.5">
              <div className="flex items-center justify-between gap-3">
                <div className="km-shimmer-bar h-3" style={{ width: `${row % 2 === 0 ? 58 : 42}%` }} />
                <div className="km-shimmer-bar h-3 w-12" />
              </div>
              <div className="km-shimmer-bar h-1.5 w-full rounded-full" />
            </div>
          ))}
        </div>
      ) : items.length === 0 ? (
        <div className="flex min-h-44 items-center justify-center text-sm text-muted-foreground">
          {t("admin_dashboard.no_daily_traffic_data")}
        </div>
      ) : (
        <DashboardRankingGrid limit={limit}>
          {items.map((item, index) => (
            <DashboardRankingItemLink key={item.uuid} href={item.detail_url}>
              <DashboardRankingItem
                index={index}
                name={item.name}
                value={formatTraffic(item.billable)}
                progress={(
                  <div
                    className="flex h-full overflow-hidden rounded-full"
                    style={{ width: `${maximum > 0 ? (item.billable / maximum) * 100 : 0}%` }}
                  >
                    <span
                      className="h-full bg-[var(--orange-9)]"
                      style={{ width: `${item.up + item.down > 0 ? (item.up / (item.up + item.down)) * 100 : 0}%` }}
                    />
                    <span
                      className="h-full bg-[var(--blue-9)]"
                      style={{ width: `${item.up + item.down > 0 ? (item.down / (item.up + item.down)) * 100 : 0}%` }}
                    />
                  </div>
                )}
                detail={(
                  <div className="flex min-w-0 flex-wrap items-center justify-end gap-y-1">
                    <span className="inline-flex items-center gap-1.5 pr-2">
                      <span className="size-1.5 rounded-full bg-[var(--orange-9)]" />
                      {t("admin_dashboard.upload")} {formatTraffic(item.up)}
                    </span>
                    <span className="inline-flex items-center gap-1.5 border-l border-[var(--gray-a6)] pl-2">
                      <span className="size-1.5 rounded-full bg-[var(--blue-9)]" />
                      {t("admin_dashboard.download")} {formatTraffic(item.down)}
                    </span>
                  </div>
                )}
              />
            </DashboardRankingItemLink>
          ))}
        </DashboardRankingGrid>
      )}
    </section>
  );
}

export function LatencyRankingPanel({
  charts,
  error,
  limit,
}: {
  charts: DashboardChartsData | null;
  error: string | null;
  limit: number;
}) {
  const { t } = useTranslation();
  const items = charts?.latency.ranking ?? [];
  const maximum = items[0]?.average ?? 0;
  return (
    <section className="h-full min-w-0 rounded-lg border border-[var(--gray-a5)] bg-transparent p-4">
      <PanelHeader
        title={t("admin_dashboard.latency_ranking")}
        description={t("admin_dashboard.latency_ranking_hint")}
        trailing={(
          <span className="flex shrink-0 items-center gap-1.5 rounded-full bg-[var(--orange-a3)] px-2.5 py-1 text-xs font-medium text-[var(--orange-11)]">
            <Timer size={13} /> Top {limit}
          </span>
        )}
      />
      {error || charts?.latency.error ? (
        <div className="flex min-h-44 items-center justify-center text-sm text-[var(--red-11)]">
          {t("admin_dashboard.data_unavailable")}
        </div>
      ) : !charts ? (
        <div className="flex min-h-[220px] flex-col justify-center gap-3 py-2" role="status" aria-busy="true">
          {[0, 1, 2, 3].map((row) => (
            <div key={row} className="space-y-1.5">
              <div className="flex items-center justify-between gap-3">
                <div className="km-shimmer-bar h-3" style={{ width: `${row % 2 === 0 ? 58 : 42}%` }} />
                <div className="km-shimmer-bar h-3 w-12" />
              </div>
              <div className="km-shimmer-bar h-1.5 w-full rounded-full" />
            </div>
          ))}
        </div>
      ) : items.length === 0 ? (
        <div className="flex min-h-44 items-center justify-center text-sm text-muted-foreground">
          {t("admin_dashboard.no_latency_ranking_data")}
        </div>
      ) : (
        <DashboardRankingGrid limit={limit}>
          {items.map((item, index) => (
            <DashboardRankingItemLink key={item.uuid} href={item.detail_url}>
              <DashboardRankingItem
                index={index}
                name={item.name}
                value={`${item.average.toFixed(1)} ms`}
                progress={(
                <div
                  className="h-full rounded-full bg-[var(--orange-9)]"
                  style={{ width: `${maximum > 0 ? (item.average / maximum) * 100 : 0}%` }}
                />
                )}
              />
            </DashboardRankingItemLink>
          ))}
        </DashboardRankingGrid>
      )}
    </section>
  );
}

export function LatencyJitterRankingPanel({
  charts,
  error,
  limit,
}: {
  charts: DashboardChartsData | null;
  error: string | null;
  limit: number;
}) {
  const { t } = useTranslation();
  const items = charts?.latency.jitter_ranking ?? [];
  const maximum = Math.max(0, ...items.map((item) => Math.abs(item.delta)));
  return (
    <section className="h-full min-w-0 rounded-lg border border-[var(--gray-a5)] bg-transparent p-4">
      <PanelHeader
        title={t("admin_dashboard.latency_jitter_ranking")}
        description={t("admin_dashboard.latency_jitter_ranking_hint")}
        trailing={(
          <span className="flex shrink-0 items-center gap-1.5 rounded-full bg-[var(--orange-a3)] px-2.5 py-1 text-xs font-medium text-[var(--orange-11)]">
            <Activity size={13} /> Top {limit}
          </span>
        )}
      />
      {error || charts?.latency.jitter_error ? (
        <div className="flex min-h-44 items-center justify-center text-sm text-[var(--red-11)]">
          {t("admin_dashboard.data_unavailable")}
        </div>
      ) : !charts ? (
        <div className="flex min-h-[220px] flex-col justify-center gap-3 py-2" role="status" aria-busy="true">
          {[0, 1, 2, 3].map((row) => (
            <div key={row} className="space-y-1.5">
              <div className="flex items-center justify-between gap-3">
                <div className="km-shimmer-bar h-3" style={{ width: `${row % 2 === 0 ? 58 : 42}%` }} />
                <div className="km-shimmer-bar h-3 w-12" />
              </div>
              <div className="km-shimmer-bar h-1.5 w-full rounded-full" />
            </div>
          ))}
        </div>
      ) : items.length === 0 ? (
        <div className="flex min-h-44 items-center justify-center text-sm text-muted-foreground">
          {t("admin_dashboard.no_latency_jitter_data")}
        </div>
      ) : (
        <DashboardRankingGrid limit={limit}>
          {items.map((item, index) => {
            const increased = item.delta > 0;
            return (
              <DashboardRankingItemLink
                key={item.uuid}
                href={item.detail_url}
              >
                <DashboardRankingItem
                  index={index}
                  name={item.name}
                  value={`${item.delta > 0 ? "+" : ""}${item.delta.toFixed(1)} ms`}
                  valueClassName={increased ? "text-[var(--orange-11)]" : item.delta < 0 ? "text-[var(--green-11)]" : ""}
                  progress={(
                    <div
                      className={`h-full rounded-full ${increased ? "bg-[var(--orange-9)]" : "bg-[var(--green-9)]"}`}
                      style={{ width: `${maximum > 0 ? (Math.abs(item.delta) / maximum) * 100 : 0}%` }}
                    />
                  )}
                  detail={(
                    <div className="flex items-center justify-end gap-1 tabular-nums">
                      <span>{t("admin_dashboard.previous_minute")} {item.previous.toFixed(1)} ms</span>
                      <ArrowRight size={11} aria-hidden="true" />
                      <span>{t("admin_dashboard.current_minute")} {item.current.toFixed(1)} ms</span>
                    </div>
                  )}
                />
              </DashboardRankingItemLink>
            );
          })}
        </DashboardRankingGrid>
      )}
    </section>
  );
}

export function PacketLossRankingPanel({
  charts,
  error,
  limit,
}: {
  charts: DashboardChartsData | null;
  error: string | null;
  limit: number;
}) {
  const { t } = useTranslation();
  const items = charts?.packet_loss?.ranking ?? [];
  const maximum = items[0]?.loss_rate ?? 0;
  return (
    <section className="h-full min-w-0 rounded-lg border border-[var(--gray-a5)] bg-transparent p-4">
      <PanelHeader
        title={t("admin_dashboard.packet_loss_ranking")}
        description={t("admin_dashboard.packet_loss_ranking_hint")}
        trailing={(
          <span className="flex shrink-0 items-center gap-1.5 rounded-full bg-[var(--red-a3)] px-2.5 py-1 text-xs font-medium text-[var(--red-11)]">
            <WifiOff size={13} /> Top {limit}
          </span>
        )}
      />
      {error || charts?.packet_loss?.error ? (
        <div className="flex min-h-44 items-center justify-center text-sm text-[var(--red-11)]">
          {t("admin_dashboard.data_unavailable")}
        </div>
      ) : !charts ? (
        <div className="flex min-h-[220px] flex-col justify-center gap-3 py-2" role="status" aria-busy="true">
          {[0, 1, 2, 3].map((row) => (
            <div key={row} className="space-y-1.5">
              <div className="flex items-center justify-between gap-3">
                <div className="km-shimmer-bar h-3" style={{ width: `${row % 2 === 0 ? 58 : 42}%` }} />
                <div className="km-shimmer-bar h-3 w-12" />
              </div>
              <div className="km-shimmer-bar h-1.5 w-full rounded-full" />
            </div>
          ))}
        </div>
      ) : items.length === 0 ? (
        <div className="flex min-h-44 items-center justify-center gap-2 text-sm font-medium text-[var(--green-11)]">
          <CheckCircle2 className="shrink-0" size={18} aria-hidden="true" />
          {t("admin_dashboard.packet_loss_all_normal")}
        </div>
      ) : (
        <DashboardRankingGrid limit={limit}>
          {items.map((item, index) => {
            const tone = item.loss_rate >= 50
              ? "bg-[var(--red-9)]"
              : item.loss_rate >= 10
                ? "bg-[var(--orange-9)]"
                : "bg-[var(--accent-9)]";
            const textTone = item.loss_rate >= 50
              ? "text-[var(--red-11)]"
              : item.loss_rate >= 10
                ? "text-[var(--orange-11)]"
                : "text-[var(--accent-11)]";
            return (
              <DashboardRankingItemLink key={`${item.uuid}:${item.task_id}`} href={item.detail_url}>
                <DashboardRankingItem
                  index={index}
                  name={item.name}
                  value={`${item.loss_rate.toFixed(1)}%`}
                  valueClassName={textTone}
                  progress={(
                    <div
                      className={`h-full rounded-full ${tone}`}
                      style={{ width: `${maximum > 0 ? (item.loss_rate / maximum) * 100 : 0}%` }}
                    />
                  )}
                  detail={(
                    <div className="flex min-w-0 flex-1 items-center justify-between gap-3">
                      <span className="min-w-0 truncate">{item.task_name}</span>
                      <span className="shrink-0 tabular-nums">
                        {t("admin_dashboard.packet_loss_samples", { lost: item.lost, total: item.total })}
                      </span>
                    </div>
                  )}
                />
              </DashboardRankingItemLink>
            );
          })}
        </DashboardRankingGrid>
      )}
    </section>
  );
}
