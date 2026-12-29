import React from "react";
import { Button, Callout } from "@radix-ui/themes";
import {
  AlertCircle,
  ArrowDownToLine,
  ArrowUpFromLine,
  CircleDollarSign,
  Database,
  RefreshCw,
  Server,
  WalletCards,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";

import AdminPageTitle from "@/components/admin/AdminPageTitle";
import { useAccount } from "@/contexts/AccountContext";
import {
  AlertOverviewPanel,
  BillingTrendPanel,
  DailyTrafficRankingPanel,
  getDashboardChartsSnapshot,
  getDashboardSnapshot,
  getDashboardTrafficTrendSnapshot,
  LatencyPanel,
  LatencyJitterRankingPanel,
  LatencyRankingPanel,
  OverviewSkeleton,
  PacketLossRankingPanel,
  requestDashboard,
  requestDashboardCharts,
  requestDashboardTrafficTrend,
  ResourceRankingPanel,
  ReturnRouteStatusPanel,
  StoragePanel,
  SummaryPanel,
  TrafficTrendPanel,
} from "@/components/admin/DashboardPanels";
import { AdminCardPlaceholder } from "@/components/admin/AdminLoading";
import { useDashboardSettings } from "@/hooks/useDashboardSettings";
import { isAbortError } from "@/api/connect/client";
import {
  dashboardLocalStorageTotal,
  dashboardRuntimeStorageTotal,
  dashboardTrafficAxisWidth,
  dashboardBillingPlotValue,
  shortDashboardDay,
  type DashboardChartsData,
  type DashboardData,
  type DashboardTrafficBucket,
  type DashboardTrafficTrend,
} from "@/utils/dashboard";
import {
  dashboardChartSections,
  dashboardModuleSpans,
  dashboardSummarySections,
  enabledDashboardModules,
  packDashboardModules,
  type DashboardModuleId,
} from "@/utils/dashboardSettings";
import { formatBytes } from "@/utils/unitHelper";
import { evidenceByteLabel } from "@/utils/trafficEvidence";
import {
  billingQuery,
  formatBillingMoney,
  getBillingSnapshot,
  readStoredBillingCurrency,
  billingRequest,
  type BillingOverview,
} from "@/utils/billing";
import {
  readDashboardSession,
  writeDashboardSession,
  type DashboardViewState,
} from "@/utils/dashboardSession";

import { startForegroundPolling } from "@/utils/foregroundPolling";

const moduleGridClass: Record<number, string> = {
  1: "md:col-span-1",
  2: "md:col-span-2",
  3: "md:col-span-3",
  4: "md:col-span-4",
  5: "md:col-span-5",
  6: "md:col-span-6",
};

export default function AdminDashboard() {
  const { t, i18n } = useTranslation();
  const { account, loading: accountLoading } = useAccount();
  const accountKey = account?.uuid || account?.username || "authenticated";
  const {
    settings,
    loading: settingsLoading,
    error: settingsError,
    refetch: refetchSettings,
  } = useDashboardSettings(accountKey);

  const summarySections = React.useMemo(() => dashboardSummarySections(settings), [settings]);
  const chartSections = React.useMemo(() => dashboardChartSections(settings), [settings]);
  const summaryKey = `${summarySections.join(",")}:${settings.ranking_limit}`;
  const chartKey = `${chartSections.join(",")}:${settings.ranking_limit}`;
  const visibleModules = React.useMemo(() => enabledDashboardModules(settings), [settings]);
  const costCenterVisible = visibleModules.includes("cost_center");
  const billingCurrency = readStoredBillingCurrency();
  const billingURL = billingQuery("/api/admin/billing/overview", { currency: billingCurrency });
  const moduleSpans = React.useMemo(() => dashboardModuleSpans(settings), [settings]);
  const packedModules = React.useMemo(
    () => packDashboardModules(visibleModules, moduleSpans, settings.preset !== "custom"),
    [moduleSpans, settings.preset, visibleModules],
  );
  const viewKey = React.useMemo(
    () => settings.preset === "overview"
      ? "overview"
      : `${settings.preset}:${packedModules.map(({ id, span }) => `${id}:${span}`).join(",")}`,
    [packedModules, settings.preset],
  );
  const dashboardRootRef = React.useRef<HTMLDivElement>(null);
  const navigationAnchorRef = React.useRef<Omit<DashboardViewState, "scrollTop"> | null>(null);
  const restoredViewKeyRef = React.useRef<string | null>(null);
  const [refreshRevision, setRefreshRevision] = React.useState(0);

  const [data, setData] = React.useState<DashboardData | null>(() => getDashboardSnapshot(summaryKey, accountKey));
  const [charts, setCharts] = React.useState<DashboardChartsData | null>(() => getDashboardChartsSnapshot(chartKey, accountKey));
  const initialTrafficTrend = getDashboardTrafficTrendSnapshot(accountKey);
  const [trafficTrend, setTrafficTrend] = React.useState<DashboardTrafficBucket[] | null>(() => initialTrafficTrend?.buckets ?? null);
  const [trafficTrendStatus, setTrafficTrendStatus] = React.useState<DashboardTrafficTrend | null>(() => initialTrafficTrend);
  const [billing, setBilling] = React.useState<BillingOverview | null>(() => getBillingSnapshot<BillingOverview>(billingURL));
  const [loading, setLoading] = React.useState(() => getDashboardSnapshot(summaryKey, accountKey) === null);
  const [error, setError] = React.useState<string | null>(null);
  const [chartsError, setChartsError] = React.useState<string | null>(null);
  const [trafficTrendError, setTrafficTrendError] = React.useState<string | null>(null);

  const loadSummary = React.useCallback(async (signal: AbortSignal) => {
    if (summarySections.length === 0) {
      setData(null);
      setLoading(false);
      return;
    }
    try {
      const next = await requestDashboard(summarySections, settings.ranking_limit, accountKey, signal);
      if (signal.aborted) return;
      setData(next);
      setError(null);
    } catch (reason) {
      if (!signal.aborted && !isAbortError(reason)) {
        setError(reason instanceof Error ? reason.message : String(reason));
      }
    } finally {
      if (!signal.aborted) setLoading(false);
    }
  }, [accountKey, settings.ranking_limit, summaryKey, summarySections]);

  const loadCharts = React.useCallback(async (signal: AbortSignal) => {
    if (chartSections.length === 0) {
      setCharts(null);
      setChartsError(null);
      return;
    }
    try {
      const next = await requestDashboardCharts(chartSections, settings.ranking_limit, accountKey, signal);
      if (signal.aborted) return;
      setCharts(next);
      setChartsError(null);
    } catch (reason) {
      if (!signal.aborted && !isAbortError(reason)) {
        setChartsError(reason instanceof Error ? reason.message : String(reason));
      }
    }
  }, [accountKey, chartSections, settings.ranking_limit]);

  const loadTrafficTrend = React.useCallback(async (signal: AbortSignal) => {
    if (!chartSections.includes("traffic")) {
      setTrafficTrend(null);
      setTrafficTrendStatus(null);
      setTrafficTrendError(null);
      return;
    }
    try {
      const next = await requestDashboardTrafficTrend(accountKey, signal);
      if (signal.aborted) return;
      setTrafficTrend(next.buckets);
      setTrafficTrendStatus(next);
      setTrafficTrendError(null);
    } catch (reason) {
      if (!signal.aborted && !isAbortError(reason)) {
        setTrafficTrendError(reason instanceof Error ? reason.message : String(reason));
      }
    }
  }, [accountKey, chartSections]);

  const loadBilling = React.useCallback(async (signal: AbortSignal) => {
    if (!costCenterVisible) {
      setBilling(null);
      return;
    }
    try {
      const next = await billingRequest<BillingOverview>(billingURL, { signal });
      if (!signal.aborted) setBilling(next);
    } catch {
      // The card remains available with placeholders; dashboard errors stay
      // scoped to the metric panels instead of hiding the whole first screen.
    }
  }, [billingURL, costCenterVisible]);

  const refreshAll = React.useCallback(() => setRefreshRevision((value) => value + 1), []);

  React.useEffect(() => {
    if (accountLoading) return;
    const summary = getDashboardSnapshot(summaryKey, accountKey);
    const trendSnapshot = getDashboardTrafficTrendSnapshot(accountKey);
    setData(summary);
    setCharts(getDashboardChartsSnapshot(chartKey, accountKey));
    setTrafficTrend(trendSnapshot?.buckets ?? null);
    setTrafficTrendStatus(trendSnapshot);
    setLoading(!summary);
  }, [accountKey, accountLoading, chartKey, summaryKey]);

  React.useEffect(() => {
    if (accountLoading) return;
    return startForegroundPolling(loadSummary, settings.refresh_seconds * 1000);
  }, [accountLoading, loadSummary, refreshRevision, settings.refresh_seconds]);

  React.useEffect(() => {
    if (accountLoading) return;
    return startForegroundPolling(async (signal) => {
      await Promise.all([loadCharts(signal), loadTrafficTrend(signal)]);
    }, settings.chart_refresh_seconds * 1000);
  }, [accountLoading, loadCharts, loadTrafficTrend, refreshRevision, settings.chart_refresh_seconds]);

  React.useEffect(() => {
    if (accountLoading || !costCenterVisible) return;
    const snapshot = getBillingSnapshot<BillingOverview>(billingURL);
    if (snapshot) setBilling(snapshot);
  }, [accountLoading, billingURL, costCenterVisible]);

  React.useEffect(() => {
    if (accountLoading || !costCenterVisible) return;
    return startForegroundPolling(loadBilling, settings.refresh_seconds * 1000);
  }, [accountLoading, costCenterVisible, loadBilling, refreshRevision, settings.refresh_seconds]);

  const saveDashboardView = React.useCallback((anchor = navigationAnchorRef.current) => {
    const root = dashboardRootRef.current;
    const container = root?.closest<HTMLElement>("[data-admin-scroll-container]");
    if (!container) return;
    writeDashboardSession<DashboardViewState>("view", accountKey, viewKey, {
      scrollTop: container.scrollTop,
      ...(anchor ?? {}),
    });
  }, [accountKey, viewKey]);

  const rememberClickedModule = React.useCallback((event: React.MouseEvent<HTMLDivElement>) => {
    const target = event.target instanceof Element ? event.target : null;
    if (!target?.closest("a[href]")) return;
    const moduleElement = target.closest<HTMLElement>("[data-dashboard-module]");
    const container = dashboardRootRef.current?.closest<HTMLElement>("[data-admin-scroll-container]");
    if (!moduleElement || !container) return;
    const anchor = {
      moduleId: moduleElement.dataset.dashboardModule,
      moduleOffset: moduleElement.getBoundingClientRect().top - container.getBoundingClientRect().top,
    };
    navigationAnchorRef.current = anchor;
    saveDashboardView(anchor);
  }, [saveDashboardView]);

  React.useLayoutEffect(() => {
    if (settingsLoading || restoredViewKeyRef.current === viewKey) return;
    restoredViewKeyRef.current = viewKey;
    const snapshot = readDashboardSession<DashboardViewState>("view", accountKey, viewKey);
    const root = dashboardRootRef.current;
    const container = root?.closest<HTMLElement>("[data-admin-scroll-container]");
    if (!snapshot || !root || !container) return;

    let animationFrame = 0;
    let frameCount = 0;
    let stableFrames = 0;
    let previousHeight = -1;
    const restore = () => {
      frameCount++;
      const moduleElement = snapshot.moduleId
        ? root.querySelector<HTMLElement>(`[data-dashboard-module="${snapshot.moduleId}"]`)
        : null;
      if (moduleElement && Number.isFinite(snapshot.moduleOffset)) {
        const currentOffset = moduleElement.getBoundingClientRect().top - container.getBoundingClientRect().top;
        container.scrollTop = Math.max(0, container.scrollTop + currentOffset - (snapshot.moduleOffset ?? 0));
      } else {
        container.scrollTop = Math.max(0, snapshot.scrollTop);
      }

      if (container.scrollHeight === previousHeight) stableFrames++;
      else stableFrames = 0;
      previousHeight = container.scrollHeight;
      if (stableFrames < 2 && frameCount < 12) {
        animationFrame = window.requestAnimationFrame(restore);
      }
    };
    animationFrame = window.requestAnimationFrame(restore);
    return () => window.cancelAnimationFrame(animationFrame);
  }, [accountKey, settingsLoading, viewKey]);

  React.useEffect(() => {
    const saveBeforePageHide = () => saveDashboardView();
    const saveWhenHidden = () => {
      if (document.visibilityState === "hidden") saveDashboardView();
    };
    window.addEventListener("pagehide", saveBeforePageHide);
    document.addEventListener("visibilitychange", saveWhenHidden);
    return () => {
      saveDashboardView();
      window.removeEventListener("pagehide", saveBeforePageHide);
      document.removeEventListener("visibilitychange", saveWhenHidden);
    };
  }, [saveDashboardView]);

  const locale = i18n.resolvedLanguage || i18n.language || "zh-CN";
  const dailyChartData = React.useMemo(
    () => (charts?.traffic.daily ?? []).map((item) => ({
      ...item,
      billable: dashboardBillingPlotValue(item),
      label: shortDashboardDay(item.day, locale),
    })),
    [charts?.traffic.daily, locale],
  );
  const trafficTrendAxisWidth = React.useMemo(
    () => dashboardTrafficAxisWidth(
      (trafficTrend ?? []).flatMap((item) => [item.up, item.down]),
      locale,
    ),
    [trafficTrend, locale],
  );
  const dailyTrafficAxisWidth = React.useMemo(
    () => dashboardTrafficAxisWidth(
      (charts?.traffic.daily ?? []).map((item) => item.billable),
      locale,
    ),
    [charts?.traffic.daily, locale],
  );

  const renderModule = (module: DashboardModuleId): React.ReactNode => {
    switch (module) {
      case "server_status":
        return (
          <SummaryPanel
            icon={<Server size={18} />}
            label={t("admin_dashboard.servers")}
            value={data ? `${data.servers.online} / ${data.servers.total}` : "—"}
            tone={data && data.servers.offline > 0 ? "orange" : "green"}
          >
            {data ? (
              <div className="flex items-center justify-between gap-3">
                <span>{t("admin_dashboard.online_count", { count: data.servers.online })}</span>
                <span className={data.servers.offline > 0 ? "text-[var(--orange-11)]" : "text-[var(--green-11)]"}>
                  {t("admin_dashboard.offline_count", { count: data.servers.offline })}
                </span>
              </div>
            ) : <span>{t("admin_dashboard.chart_loading")}</span>}
          </SummaryPanel>
        );
      case "traffic_summary":
        return (
          <SummaryPanel
            icon={<WalletCards size={18} />}
            label={t("admin_dashboard.today_billable")}
            value={charts && !charts.traffic.error && !charts.traffic.today_error ? evidenceByteLabel(charts.traffic.today_billable, locale) : "-"}
          >
            {charts && !charts.traffic.error && !charts.traffic.today_error ? (
              <div className="grid grid-cols-2 gap-x-3 gap-y-1">
                <span className="col-span-2">{t("admin_dashboard.traffic_billing_scope")}</span>
                <span className="flex min-w-0 items-center gap-1.5">
                  <ArrowUpFromLine size={14} className="shrink-0 text-[var(--accent-11)]" />
                  <span className="truncate">{t("admin_dashboard.upload")} {evidenceByteLabel(charts.traffic.today_up, locale)}</span>
                </span>
                <span className="flex min-w-0 items-center justify-end gap-1.5 text-right">
                  <ArrowDownToLine size={14} className="shrink-0 text-[var(--orange-11)]" />
                  <span className="truncate">{t("admin_dashboard.download")} {evidenceByteLabel(charts.traffic.today_down, locale)}</span>
                </span>
              </div>
            ) : <span>{charts?.traffic.today_error ? t("admin_dashboard.traffic_today_unavailable")
              : chartsError || charts?.traffic.error ? t("admin_dashboard.data_unavailable") : t("admin_dashboard.chart_loading")}</span>}
          </SummaryPanel>
        );
      case "storage_summary":
        return (
          <SummaryPanel
            icon={<Database size={18} />}
            label={t("admin_dashboard.database_usage")}
            value={data
              ? dashboardLocalStorageTotal(data) === null
                ? t("admin_dashboard.external_storage")
                : formatBytes(dashboardLocalStorageTotal(data) ?? 0)
              : "—"}
          >
            {data ? (
              <div className="flex items-center justify-between gap-3">
                <span>{t("admin_dashboard.database_files")} {formatBytes(data.storage.database_files)}</span>
                <span>WAL + SHM {formatBytes(dashboardRuntimeStorageTotal(data))}</span>
              </div>
            ) : <span>{t("admin_dashboard.chart_loading")}</span>}
          </SummaryPanel>
        );
      case "cost_center":
        return (
          <Link to="/admin/billing" className="block h-full min-w-0 text-inherit no-underline">
            <SummaryPanel
              icon={<CircleDollarSign size={18} />}
              label={t("billing.title")}
              value={billing ? formatBillingMoney(billing.summary.month.total, billingCurrency) : "-"}
              tone="green"
            >
              {billing ? (
                <div className="flex items-center justify-between gap-3">
                  <span>{t("admin_dashboard.cost_year")} {formatBillingMoney(billing.summary.year.total, billingCurrency)}</span>
                  <span>{t("admin_dashboard.remaining_value")} {formatBillingMoney(billing.summary.remaining_value, billingCurrency)}</span>
                </div>
              ) : <span>{t("admin_dashboard.data_unavailable")}</span>}
            </SummaryPanel>
          </Link>
        );
      case "resource_ranking":
        return data
          ? <ResourceRankingPanel data={data} limit={settings.ranking_limit} />
          : <AdminCardPlaceholder minHeight="min-h-[260px]" rows={4} />;
      case "daily_traffic_ranking":
        return (
          <DailyTrafficRankingPanel
            charts={charts}
            error={chartsError}
            limit={settings.ranking_limit}
          />
        );
      case "latency_ranking":
        return (
          <LatencyRankingPanel
            charts={charts}
            error={chartsError}
            limit={settings.ranking_limit}
          />
        );
      case "latency_jitter_ranking":
        return (
          <LatencyJitterRankingPanel
            charts={charts}
            error={chartsError}
            limit={settings.ranking_limit}
          />
        );
      case "packet_loss_ranking":
        return (
          <PacketLossRankingPanel
            charts={charts}
            error={chartsError}
            limit={settings.ranking_limit}
          />
        );
      case "latency_trend":
        return (
          <LatencyPanel
            charts={charts}
            locale={locale}
            requestError={chartsError}
            warningCount={data?.alerts?.latency_loss?.error ? 0 : data?.alerts?.latency_loss?.current ?? 0}
          />
        );
      case "traffic_trend":
        return <TrafficTrendPanel trend={trafficTrend} status={trafficTrendStatus} error={trafficTrendError} axisWidth={trafficTrendAxisWidth} />;
      case "billing_trend":
        return (
          <BillingTrendPanel
            charts={charts}
            error={chartsError}
            data={dailyChartData}
            axisWidth={dailyTrafficAxisWidth}
          />
        );
      case "return_route":
        return data
          ? <ReturnRouteStatusPanel data={data} locale={locale} />
          : <AdminCardPlaceholder minHeight="min-h-[286px]" rows={4} />;
      case "alerts":
        return data
          ? <AlertOverviewPanel data={data} locale={locale} accountKey={accountKey} />
          : <AdminCardPlaceholder minHeight="min-h-[210px]" rows={3} />;
      case "storage_detail":
        return data
          ? <StoragePanel data={data} locale={locale} />
          : <AdminCardPlaceholder minHeight="min-h-[190px]" rows={3} />;
      default:
        return null;
    }
  };

  const generatedAt = data?.generated_at || charts?.generated_at;
  const formalLayout = (
    <>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {(["server_status", "traffic_summary", "storage_summary", "cost_center"] as const).map((module) => (
          <div key={module} data-dashboard-module={module} className="min-w-0">{renderModule(module)}</div>
        ))}
      </div>
      <div data-dashboard-module="latency_trend" className="min-w-0">{renderModule("latency_trend")}</div>
      <div className="grid grid-cols-1 gap-3 xl:grid-cols-2">
        {(["traffic_trend", "billing_trend"] as const).map((module) => (
          <div key={module} data-dashboard-module={module} className="min-w-0 [&>*]:h-full">{renderModule(module)}</div>
        ))}
      </div>
      <div className="grid grid-cols-1 gap-3 xl:grid-cols-2">
        {(["return_route", "alerts"] as const).map((module) => (
          <div
            key={module}
            data-dashboard-module={module}
            data-dashboard-span="3"
            className="min-w-0 [&>*]:h-full"
          >
            {renderModule(module)}
          </div>
        ))}
      </div>
    </>
  );

  return (
    <div ref={dashboardRootRef} onClickCapture={rememberClickedModule} className="flex flex-col gap-3 p-0 md:p-4">
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-3">
        <AdminPageTitle description={t("admin_dashboard.subtitle")}>
          {t("admin_dashboard.title")}
        </AdminPageTitle>
        {generatedAt ? (
          <Button style={{ marginRight: 0 }} variant="ghost" color="gray" size="1" onClick={refreshAll}>
            <RefreshCw size={14} />
            {t("admin_dashboard.updated_at", {
              time: new Intl.DateTimeFormat(locale, {
                hour: "2-digit",
                minute: "2-digit",
                second: "2-digit",
              }).format(new Date(generatedAt)),
            })}
          </Button>
        ) : null}
      </div>

      {(!isAbortError(settingsError) && settingsError) || (!isAbortError(error) && error) ? (
        <Callout.Root color="red" role="alert">
          <Callout.Icon><AlertCircle size={16} /></Callout.Icon>
          <Callout.Text className="flex flex-wrap items-center gap-2">
            <span>{t("admin_dashboard.load_failed")}: {settingsError?.message || error}</span>
            <Button size="1" variant="soft" onClick={() => {
              if (settingsError) void refetchSettings(true);
              refreshAll();
            }}>
              <RefreshCw size={14} />
              {t("common.retry")}
            </Button>
          </Callout.Text>
        </Callout.Root>
      ) : null}

      {loading && !data && chartSections.length === 0 ? (
        <OverviewSkeleton />
      ) : settings.preset === "overview" ? formalLayout : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-6">
          {packedModules.map(({ id, span }) => (
            <div
              key={id}
              data-dashboard-module={id}
              data-dashboard-span={span}
              className={`min-w-0 [&>*]:h-full ${moduleGridClass[span]}`}
            >
              {renderModule(id)}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
