import { memo, useEffect, useMemo, useState } from "react";
import { usePageVisible } from "@/hooks/usePageVisible";
import { useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import {
    Card,
    Flex, Select,
    Switch
} from "@radix-ui/themes";
import {
    DndContext,
    KeyboardSensor,
    MouseSensor,
    TouchSensor,
    closestCenter,
    useSensor,
    useSensors,
    type DragEndEvent,
} from "@dnd-kit/core";
import {
    SortableContext,
    arrayMove,
    rectSortingStrategy,
    sortableKeyboardCoordinates
} from "@dnd-kit/sortable";
import {
    Activity, RotateCcw,
    Save
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import Loading from "@/components/loading";
import Tips from "@/components/ui/tips";
import { useAccount } from "@/contexts/AccountContext";
import { useNodeList } from "@/contexts/NodeListContext";
import { usePublicInfo } from "@/contexts/PublicInfoContext";
import {
    listPublicMetricDefinitions,
    listPublicPingTasks
} from "@/api/connect/public";
import { useLocalStorage } from "@/hooks/useLocalStorage";
import type {
    PublicPingTask
} from "@/types/metrics";
import type { RecordFormat } from "@/utils/RecordHelper";

import { type ChartSize, type Aggregation, type DashboardChart, type MetricCatalogItem, type MetricDefinition, type RenderSeries, type CustomTimeRange, DASHBOARD_TEMPLATE_KEY, CUSTOM_RANGE_DEFAULT_DAYS, AGGREGATIONS, DEFAULT_DASHBOARD, fallbackCatalog, rawOnlyMetrics } from "./loadChartCatalog";
import { getMetricKind, resolveMetricLabel, buildTimeViews } from "./loadChartProjection";
import { LoadChartCard } from "./LoadChartCard";
import { useLoadChartData } from "./useLoadChartData";
import { LoadChartTimeControls } from "./LoadChartTimeControls";

type LoadChartProps = {
  data: RecordFormat[];
  onRealtimeActiveChange?: (active: boolean) => void;
};

const normalizeDashboard = (value: unknown): DashboardChart[] => {
  if (!Array.isArray(value)) return DEFAULT_DASHBOARD;
  return value
    .filter((chart): chart is Partial<DashboardChart> => {
      return typeof chart === "object" && chart !== null;
    })
    .map((chart, index) => ({
      id: typeof chart.id === "string" && chart.id ? chart.id : `chart-${index}`,
      title:
        typeof chart.title === "string" && chart.title
          ? chart.title
          : `Chart ${index + 1}`,
      metrics: Array.isArray(chart.metrics)
        ? chart.metrics.filter((metric): metric is string => typeof metric === "string")
        : [],
      size:
        chart.size === "medium" || chart.size === "large" ? chart.size : "small",
    }));
};

const parseDashboardTemplate = (value: unknown): DashboardChart[] => {
  if (Array.isArray(value)) return normalizeDashboard(value);
  if (typeof value !== "string" || value.trim() === "") return DEFAULT_DASHBOARD;
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? normalizeDashboard(parsed) : DEFAULT_DASHBOARD;
  } catch {
    return DEFAULT_DASHBOARD;
  }
};

const toDateTimeLocalValue = (date: Date) => {
  const offset = date.getTimezoneOffset() * 60_000;
  return new Date(date.getTime() - offset).toISOString().slice(0, 16);
};

const buildRecentRange = (days: number): CustomTimeRange => {
  const end = new Date();
  const start = new Date(end.getTime() - days * 24 * 60 * 60 * 1000);
  return {
    start: toDateTimeLocalValue(start),
    end: toDateTimeLocalValue(end),
  };
};

const toQueryRange = (range: CustomTimeRange) => {
  const start = new Date(range.start);
  const end = new Date(range.end);
  if (
    !range.start ||
    !range.end ||
    !Number.isFinite(start.getTime()) ||
    !Number.isFinite(end.getTime()) ||
    end <= start
  ) {
    return null;
  }
  return { start: start.toISOString(), end: end.toISOString() };
};

const LoadChart = ({ data = [], onRealtimeActiveChange }: LoadChartProps) => {
  const { t } = useTranslation();
  const pageVisible = usePageVisible();
  const { uuid } = useParams<{ uuid: string }>();
  const { account } = useAccount();
  const { publicInfo, refresh: refreshPublicInfo } = usePublicInfo();
  const { nodeList } = useNodeList();
  const node = nodeList?.find((item) => item.uuid === uuid);
  const [definitions, setDefinitions] = useState<MetricDefinition[]>([]);
  const [definitionsLoaded, setDefinitionsLoaded] = useState(false);
  const maxMetricRetentionDays = useMemo(() => {
    if (!definitionsLoaded) return 0;
    const retentionDays = definitions
      .map((definition) => Number(definition.retention_days))
      .filter((days) => Number.isFinite(days) && days > 0);
    if (retentionDays.length > 0) return Math.max(...retentionDays);

    const fallback = Number(publicInfo?.metric_retention_days);
    return Number.isFinite(fallback) && fallback > 0 ? fallback : 0;
  }, [definitions, definitionsLoaded, publicInfo?.metric_retention_days]);
  const timeViews = useMemo(
    () => buildTimeViews(t, maxMetricRetentionDays),
    [t, maxMetricRetentionDays],
  );
  const [viewKey, setViewKey] = useState("real-time");
  const selectedView = timeViews.find((view) => view.key === viewKey) ?? timeViews[0];
  const isRealtime = selectedView.key === "real-time";
  const isCustomRange = selectedView.key === "custom";
  const [customDraftRange, setCustomDraftRange] = useState<CustomTimeRange>(() =>
    buildRecentRange(CUSTOM_RANGE_DEFAULT_DAYS),
  );
  const [customQueryRange, setCustomQueryRange] = useState<CustomTimeRange>(() =>
    buildRecentRange(CUSTOM_RANGE_DEFAULT_DAYS),
  );
  const [customQueryRevision, setCustomQueryRevision] = useState(0);
  const [customRangeError, setCustomRangeError] = useState<string | null>(null);
  const [storedAggregation, setAggregation] = useLocalStorage<Aggregation>(
    "komari-instance-metric-aggregation",
    "avg",
  );
  const aggregation: Aggregation = AGGREGATIONS.some((item) => item.value === storedAggregation)
    ? storedAggregation
    : "avg";
  const [ewmaEnabled, setEwmaEnabled] = useLocalStorage(
    "komari-instance-metric-ewma",
    false,
  );
  const [hiddenSeries, setHiddenSeries] = useLocalStorage<Record<string, boolean>>(
    "komari-instance-metric-hidden-series",
    {},
  );
  const globalDashboardTemplate =
    publicInfo?.theme_settings?.[DASHBOARD_TEMPLATE_KEY];
  const [dashboard, setDashboard] = useState<DashboardChart[]>(() =>
    parseDashboardTemplate(globalDashboardTemplate),
  );
  const charts = useMemo(() => normalizeDashboard(dashboard), [dashboard]);
  const visibleCharts = useMemo(
    () => isRealtime ? charts : charts
      .map((chart) => ({ ...chart, metrics: chart.metrics.filter((key) => !rawOnlyMetrics.has(key)) }))
      .filter((chart) => chart.metrics.length > 0),
    [charts, isRealtime],
  );
  const [savingGlobalTemplate, setSavingGlobalTemplate] = useState(false);
  const [pingTasks, setPingTasks] = useState<PublicPingTask[]>([]);
  const chartSensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, {
      activationConstraint: { delay: 180, tolerance: 6 },
    }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  useEffect(() => {
    setDashboard(parseDashboardTemplate(globalDashboardTemplate));
  }, [globalDashboardTemplate]);

  useEffect(() => {
    onRealtimeActiveChange?.(isRealtime);
  }, [isRealtime, onRealtimeActiveChange]);

  useEffect(() => {
    if (!timeViews.some((view) => view.key === viewKey)) {
      setViewKey(timeViews[0]?.key ?? "real-time");
    }
  }, [timeViews, viewKey]);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    listPublicMetricDefinitions(controller.signal)
      .then((items) => {
        if (active) {
          setDefinitions(Array.isArray(items) ? items : []);
          setDefinitionsLoaded(true);
        }
      })
      .catch(() => {
        if (active) {
          setDefinitions([]);
          setDefinitionsLoaded(true);
        }
      });
    return () => {
      active = false;
      controller.abort(new DOMException("Chart unmounted", "AbortError"));
    };
  }, []);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    listPublicPingTasks(controller.signal)
      .then((items) => {
        if (active) setPingTasks(Array.isArray(items) ? items : []);
      })
      .catch(() => {
        if (active) setPingTasks([]);
      });
    return () => {
      active = false;
      controller.abort(new DOMException("Chart unmounted", "AbortError"));
    };
  }, []);

  const definitionMap = useMemo(
    () => new Map(definitions.map((item) => [item.name, item])),
    [definitions],
  );
  const pingTaskMap = useMemo(
    () => new Map(pingTasks.map((item) => [String(item.id), item])),
    [pingTasks],
  );

  const metricOptions = useMemo(() => {
    const merged = new Map<string, MetricCatalogItem>();
    for (const item of fallbackCatalog) merged.set(item.key, item);
    for (const def of definitions) {
      if (!merged.has(def.name)) {
        merged.set(def.name, {
          key: def.name,
          label: def.description || def.name,
          kind: getMetricKind(def.name, def.unit),
          unit: def.unit,
        });
      }
    }
    return Array.from(merged.values())
      .filter((item) => isRealtime || !rawOnlyMetrics.has(item.key))
      .map((item) => ({
        ...item,
        label: resolveMetricLabel(item.key, definitionMap, t),
      }))
      .sort((a, b) => a.label.localeCompare(b.label));
  }, [definitionMap, definitions, isRealtime, t]);

  const customQuery = useMemo(
    () => toQueryRange(customQueryRange),
    [customQueryRange],
  );
  const queryHours = isRealtime ? 1 : selectedView.hours;
  const queryRange = isCustomRange ? customQuery : null;
  const queryStart = queryRange?.start;
  const queryEnd = queryRange?.end;
  const queryRangeSignature =
    queryStart && queryEnd
      ? `${queryStart}|${queryEnd}|${customQueryRevision}`
      : "";
  const displayRangeHours =
    queryStart && queryEnd
      ? (new Date(queryEnd).getTime() - new Date(queryStart).getTime()) / 3_600_000
      : selectedView.hours;
  const { metricSeries, pingStatsMap, loading, error } = useLoadChartData({
    aggregation, definitionsLoaded, definitionMap, visibleCharts, isRealtime,
    queryStart, queryEnd, queryHours, queryRangeSignature, displayRangeHours,
    pageVisible, uuid,
  });

  const hiddenKey = (chartId: string, series: RenderSeries) =>
    `${chartId}:${series.stableKey}`;

  const isSeriesHidden = (chartId: string, series: RenderSeries) =>
    hiddenSeries[hiddenKey(chartId, series)] === true;

  const toggleSeries = (chartId: string, series: RenderSeries) => {
    const key = hiddenKey(chartId, series);
    setHiddenSeries((current) => ({
      ...current,
      [key]: !current[key],
    }));
  };

  const toggleAllSeries = (chartId: string, series: RenderSeries[]) => {
    const allHidden = series.length > 0 && series.every((item) => isSeriesHidden(chartId, item));
    setHiddenSeries((current) => {
      const next = { ...current };
      for (const item of series) {
        next[hiddenKey(chartId, item)] = !allHidden;
      }
      return next;
    });
  };

  const updateChart = (id: string, updater: (chart: DashboardChart) => DashboardChart) => {
    setDashboard((current) => normalizeDashboard(current).map((chart) => (chart.id === id ? updater(chart) : chart)));
  };

  const addChart = (metricKey: string) => {
    if (!metricKey) return;
    setDashboard((current) => {
      const normalized = normalizeDashboard(current);
      const nextIndex = normalized.length + 1;
      const title = resolveMetricLabel(metricKey, definitionMap, t);
      return [
        ...normalized,
        {
          id: `custom-${Date.now()}`,
          title: title || `Chart ${nextIndex}`,
          metrics: [metricKey],
          size: "medium",
        },
      ];
    });
  };

  const removeChart = (id: string) => {
    setDashboard((current) => normalizeDashboard(current).filter((chart) => chart.id !== id));
  };

  const resetDashboard = () => {
    setDashboard(parseDashboardTemplate(globalDashboardTemplate));
  };

  const selectRecentRange = (days: number) => {
    setCustomDraftRange(buildRecentRange(days));
    setCustomRangeError(null);
  };

  const applyCustomRange = () => {
    if (!toQueryRange(customDraftRange)) {
      setCustomRangeError(t("chart.invalidTimeRange"));
      return;
    }
    setCustomQueryRange(customDraftRange);
    setCustomQueryRevision((current) => current + 1);
    setCustomRangeError(null);
  };

  const saveGlobalTemplate = async () => {
    const theme = publicInfo?.theme;
    if (!theme) return;

    setSavingGlobalTemplate(true);
    try {
      const existingSettings =
        publicInfo.theme_settings &&
        typeof publicInfo.theme_settings === "object" &&
        !Array.isArray(publicInfo.theme_settings)
          ? publicInfo.theme_settings
          : {};
      const response = await fetch(
        `/api/admin/theme/settings?theme=${encodeURIComponent(theme)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ...existingSettings,
            [DASHBOARD_TEMPLATE_KEY]: JSON.stringify(charts, null, 2),
          }),
        },
      );
      if (!response.ok) {
        const result = await response.json().catch(() => null);
        throw new Error(result?.message || `HTTP ${response.status}`);
      }
      toast.success(t("chart.globalTemplateSaved"));
      refreshPublicInfo();
    } catch (saveError) {
      const message =
        saveError instanceof Error ? saveError.message : String(saveError);
      toast.error(`${t("chart.globalTemplateSaveFailed")}: ${message}`);
    } finally {
      setSavingGlobalTemplate(false);
    }
  };

  const addMetric = (chartId: string, metricKey: string) => {
    updateChart(chartId, (chart) => {
      if (!metricKey || chart.metrics.includes(metricKey)) return chart;
      return {
        ...chart,
        metrics: [...chart.metrics, metricKey],
      };
    });
  };

  const removeMetric = (chartId: string, metricKey: string) => {
    updateChart(chartId, (chart) => ({
      ...chart,
      metrics: chart.metrics.filter((item) => item !== metricKey),
    }));
  };

  const setChartSize = (chartId: string, size: ChartSize) => {
    updateChart(chartId, (chart) => ({ ...chart, size }));
  };

  const handleChartDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    setDashboard((current) => {
      const normalized = normalizeDashboard(current);
      const oldIndex = normalized.findIndex((chart) => chart.id === active.id);
      const newIndex = normalized.findIndex((chart) => chart.id === over.id);
      if (oldIndex < 0 || newIndex < 0) return current;
      return arrayMove(normalized, oldIndex, newIndex);
    });
  };
  const customInputMax = toDateTimeLocalValue(new Date());

  return (
    <Flex direction="column" align="center" gap="4" className="km-load-chart w-full max-w-screen" data-chart-loading={loading ? "true" : "false"} data-chart-hours={displayRangeHours ?? 1}>
      <LoadChartTimeControls
        viewKey={selectedView.key} setViewKey={setViewKey} timeViews={timeViews}
        customRange={isCustomRange ? customDraftRange : null}
        changeRange={(field, value) => {
          setCustomDraftRange((current) => ({ ...current, [field]: value }));
          setCustomRangeError(null);
        }}
        error={customRangeError} max={customInputMax}
        selectRecentRange={selectRecentRange} applyCustomRange={applyCustomRange}
      />

      <Card className="km-load-chart-controls w-full max-w-[1100px]">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-2 text-sm font-medium">
              <Activity className="size-4 text-muted-foreground" />
              <span>{t("chart.dashboard", "Charts")}</span>
            </div>
            <div className="flex items-center gap-2 text-sm">
              <div className="flex items-center gap-1">
                <span>{t("chart.samplingAlgorithm", "Sampling algorithm")}</span>
                <Tips mode="popup" side="top">
                  <span
                    className="block max-w-72"
                    dangerouslySetInnerHTML={{
                      __html: t("chart.samplingAlgorithmTips"),
                    }}
                  />
                </Tips>
              </div>
              <Select.Root value={aggregation} onValueChange={(value) => setAggregation(value as Aggregation)}>
                <Select.Trigger aria-label={t("chart.samplingAlgorithm", "Sampling algorithm")} />
                <Select.Content>
                  {AGGREGATIONS.map((item) => (
                    <Select.Item key={item.value} value={item.value}>
                      {t(item.labelKey)}
                    </Select.Item>
                  ))}
                </Select.Content>
              </Select.Root>
            </div>
            <label className="flex items-center gap-2 text-sm">
              <Switch checked={ewmaEnabled} onCheckedChange={setEwmaEnabled} />
              <span>EWMA</span>
              <Tips mode="popup" side="top">
                <span dangerouslySetInnerHTML={{ __html: t("chart.cutPeak_tips") }} />
              </Tips>
            </label>
          </div>
          <div className="flex max-w-full flex-wrap items-center justify-end gap-2">
            {account?.logged_in && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={saveGlobalTemplate}
                disabled={savingGlobalTemplate}
              >
                <Save className="size-4" />
                {t("chart.saveGlobalTemplate")}
              </Button>
            )}
            <Button type="button" variant="outline" size="sm" onClick={resetDashboard}>
              <RotateCcw className="size-4" />
              {t("common.reset", "Reset")}
            </Button>
            <Select.Root value="" onValueChange={addChart}>
              <Select.Trigger
                placeholder={t("chart.addChart", "Add chart")}
                aria-label={t("chart.addChart", "Add chart")}
              />
              <Select.Content>
                {metricOptions.map((item) => (
                  <Select.Item key={item.key} value={item.key}>
                    {item.label}
                  </Select.Item>
                ))}
              </Select.Content>
            </Select.Root>
          </div>
        </div>
      </Card>

      {loading && (
        <div className="w-full text-center">
          <Loading />
        </div>
      )}
      {error && <div className="w-full text-center text-red-500">{error}</div>}

      <DndContext
        sensors={chartSensors}
        collisionDetection={closestCenter}
        onDragEnd={handleChartDragEnd}
      >
        <SortableContext
          items={visibleCharts.map((chart) => chart.id)}
          strategy={rectSortingStrategy}
        >
          <div className="km-load-chart-canvas grid w-full max-w-[1100px] grid-cols-1 gap-3 lg:grid-cols-3">
            {visibleCharts.map((chart) => (
              <LoadChartCard key={chart.id}
                chart={chart}
                pingStatsMap={pingStatsMap}
                metricSeries={metricSeries}
                definitionMap={definitionMap}
                pingTaskMap={pingTaskMap}
                t={t}
                isRealtime={isRealtime}
                data={data}
                node={node}
                ewmaEnabled={ewmaEnabled}
                isSeriesHidden={isSeriesHidden}
                setChartSize={setChartSize}
                removeChart={removeChart}
                toggleAllSeries={toggleAllSeries}
                toggleSeries={toggleSeries}
                metricOptions={metricOptions}
                addMetric={addMetric}
                removeMetric={removeMetric}
                displayRangeHours={displayRangeHours}
                uuid={uuid}
              />
            ))}
          </div>
        </SortableContext>
      </DndContext>
    </Flex>
  );
};

export default memo(LoadChart);
