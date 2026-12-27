import { useTranslation } from "react-i18next";
import { chartWindowHours } from "@/utils/chartWindows";
import {
    type ChartConfig
} from "@/components/ui/chart";
import type {
    MetricSeries, PublicPingTask
} from "@/types/metrics";
import {
    PING_LATENCY_METRIC, comparePingTaskOrder,
    formatRemainingTags,
    isPingMetric, metricSeriesColor,
    metricSeriesDataKey,
    metricSeriesKey,
    metricTags,
    metricTagsKey, pingTaskId,
    pingTaskName, getMetricLabel,
    type MetricChartRow
} from "@/utils/metricSeries";
import { formatBytes } from "@/utils/unitHelper";
import { formatTraffic } from "@/utils/trafficDisplay";
import type { TrafficUnit } from "@/utils/trafficQuota";
import type { RecordFormat } from "@/utils/RecordHelper";

import { type ChartSize, type MetricKind, type DashboardChart, type NodeLike, type MetricDefinition, type RenderSeries, type BuiltChartData, type ChartAxis, type PreparedChartData, type TimeView, MAX_REALTIME_POINTS, fallbackCatalogMap } from "./loadChartCatalog";
const formatTags = (
  metricKey: string,
  tags: Record<string, string> | undefined,
  pingTaskMap: ReadonlyMap<string, PublicPingTask>,
  t: ReturnType<typeof useTranslation>["t"],
) => {
  if (!tags || Object.keys(tags).length === 0) return "";

  const taskId = pingTaskId(tags);
  if (isPingMetric(metricKey) && taskId) {
    const taskLabel = pingTaskName(
      taskId,
      pingTaskMap,
      (id) => `${t("ping.task")} ${id}`,
    );
    const remaining = formatRemainingTags(tags, ["task_id"]);
    return remaining ? `${taskLabel} ${remaining}` : taskLabel;
  }

  if (tags.device_name) {
    const remaining = formatRemainingTags(tags, ["device_name", "device_index"]);
    return remaining ? `${tags.device_name} ${remaining}` : String(tags.device_name);
  }
  if (tags.device_index !== undefined) {
    const deviceLabel = `GPU ${Number(tags.device_index) + 1}`;
    const remaining = formatRemainingTags(tags, ["device_index"]);
    return remaining ? `${deviceLabel} ${remaining}` : deviceLabel;
  }
  if (taskId) {
    const taskLabel = `${t("ping.task")} ${taskId}`;
    const remaining = formatRemainingTags(tags, ["task_id"]);
    return remaining ? `${taskLabel} ${remaining}` : taskLabel;
  }
  return formatRemainingTags(tags);
};

const formatSeriesLabel = (
  metricKey: string,
  tags: Record<string, string> | undefined,
  definitions: Map<string, MetricDefinition>,
  pingTaskMap: ReadonlyMap<string, PublicPingTask>,
  t: ReturnType<typeof useTranslation>["t"],
) => {
  const tagLabel = formatTags(metricKey, tags, pingTaskMap, t);
  if (metricKey === PING_LATENCY_METRIC && tagLabel) return tagLabel;
  const metricLabel = resolveMetricLabel(metricKey, definitions, t);
  return tagLabel ? `${metricLabel} ${tagLabel}` : metricLabel;
};

const asMetricValue = (value: number | null | undefined) => {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  return value;
};

export const formatValue = (value: unknown, kind: MetricKind, trafficUnit: TrafficUnit = "GB") => {
  if (typeof value !== "number" || !Number.isFinite(value)) return "-";
  switch (kind) {
    case "percent":
      return `${value.toFixed(2)}%`;
    case "bytes":
      return formatBytes(value);
    case "trafficBytes":
      return formatTraffic(value, trafficUnit);
    case "bytesPerSecond":
      return `${formatBytes(value)}/s`;
    case "count":
      return `${Math.round(value)}`;
    case "temperature":
      return `${value.toFixed(1)}°C`;
    case "milliseconds":
      return `${Math.round(value)} ms`;
    case "load":
      return value.toFixed(2);
    default:
      return Number.isInteger(value) ? String(value) : value.toFixed(2);
  }
};

export const getMetricKind = (metricKey: string, unit?: string): MetricKind => {
  const fallback = fallbackCatalogMap.get(metricKey);
  if (fallback) return fallback.kind;
  const normalizedUnit = (unit ?? "").toLowerCase();
  if (normalizedUnit === "%" || normalizedUnit === "percent") return "percent";
  if (normalizedUnit === "bytes") return "bytes";
  if (normalizedUnit === "bytes/s") return "bytesPerSecond";
  if (normalizedUnit === "ms") return "milliseconds";
  if (normalizedUnit.includes("°") || normalizedUnit.includes("deg")) return "temperature";
  if (normalizedUnit === "count") return "count";
  return "raw";
};

export const resolveMetricLabel = (
  metricKey: string,
  definitions?: Map<string, MetricDefinition>,
  t?: ReturnType<typeof useTranslation>["t"],
) => getMetricLabel(metricKey, definitions, t, fallbackCatalogMap.get(metricKey)?.label);

export const chartSizeClass: Record<ChartSize, string> = {
  small: "lg:col-span-1",
  medium: "lg:col-span-2",
  large: "lg:col-span-3",
};

export const buildTimeViews = (
  t: ReturnType<typeof useTranslation>["t"],
  maxMetricRetentionDays: number,
): TimeView[] => {
  const views: TimeView[] = [
    { key: "real-time", label: t("common.real_time") },
  ];
  for (const hours of chartWindowHours(maxMetricRetentionDays)) {
    views.push({
      key: hours < 24 ? `${hours}h` : `${hours / 24}d`,
      label: hours >= 24 && Number.isInteger(hours / 24)
        ? t("chart.days", { count: hours / 24 })
        : t("chart.hours", { count: hours }),
      hours,
    });
  }

  views.push({ key: "custom", label: t("chart.customRange") });
  return views;
};

export const toChartConfig = (series: RenderSeries[]) => {
  const config: ChartConfig = {};
  for (const item of series) {
    config[item.dataKey] = {
      label: item.label,
      color: item.color,
    };
  }
  return config;
};

export const buildRowsFromMetricSeries = (
  metricSeries: MetricSeries[],
  chart: DashboardChart,
  definitions: Map<string, MetricDefinition>,
  pingTaskMap: ReadonlyMap<string, PublicPingTask>,
  t: ReturnType<typeof useTranslation>["t"],
) => {
  const rows = new Map<string, Record<string, string | number | null>>();
  const renderSeries: RenderSeries[] = [];

  metricSeries
    .filter((series) => chart.metrics.includes(series.metric_key))
    .forEach((series, index) => {
      const tags = metricTags(series);
      const stableKey = metricSeriesKey(series.metric_key, tags);
      const dataKey = metricSeriesDataKey(series.metric_key, tags);
      const label = formatSeriesLabel(series.metric_key, tags, definitions, pingTaskMap, t);
      const kind = getMetricKind(series.metric_key, series.unit);
      renderSeries.push({
        dataKey,
        stableKey,
        metricKey: series.metric_key,
        label,
        color: metricSeriesColor(index),
        kind,
        pointCount: (series.points ?? []).reduce(
          (count, point) => count + (typeof point.value === "number" ? 1 : 0),
          0,
        ),
        unit: series.unit,
        tags,
        coverage: series.coverage,
        sourceInterval: Math.max(0, ...(series.sources ?? []).map(source => source.source_interval_seconds)),
      });

      for (const point of series.points ?? []) {
        const timestamp = new Date(point.time).toISOString();
        const row = rows.get(timestamp) ?? { time: timestamp };
        row[dataKey] = asMetricValue(point.value);
        rows.set(timestamp, row);
      }
    });

  return {
    rows: Array.from(rows.values()).sort(
      (a, b) => new Date(String(a.time)).getTime() - new Date(String(b.time)).getTime(),
    ),
    series: renderSeries,
  };
};

export const buildRowsFromRealtime = (
  records: RecordFormat[],
  chart: DashboardChart,
  node: NodeLike | undefined,
  pingTaskMap: ReadonlyMap<string, PublicPingTask>,
  t: ReturnType<typeof useTranslation>["t"],
) => {
  const rows = new Map<string, Record<string, string | number | null>>();
  const renderSeries: RenderSeries[] = [];
  const seriesIndex = new Map<string, RenderSeries>();
  const recent = Array.isArray(records) ? records.slice(-MAX_REALTIME_POINTS) : [];

  for (const record of recent) {
    const time = record.time;
    if (!time) continue;
    const row = rows.get(time) ?? { time };

    for (const metricKey of chart.metrics) {
      const metric = fallbackCatalogMap.get(metricKey);
      if (!metric) continue;

      if (metric.realtimeTaggedValues) {
        const values = metric.realtimeTaggedValues(record, node);
        for (const tagged of values) {
          const key = `${metricKey}:${metricTagsKey(tagged.tags)}`;
          let item = seriesIndex.get(key);
          if (!item) {
            const metricLabel = resolveMetricLabel(metricKey, undefined, t);
            const tagLabel = formatTags(metricKey, tagged.tags, pingTaskMap, t);
            const stableKey = metricSeriesKey(metricKey, tagged.tags);
            item = {
              dataKey: metricSeriesDataKey(metricKey, tagged.tags),
              stableKey,
              metricKey,
              label: tagLabel ? `${metricLabel} ${tagLabel}` : metricLabel,
              color: metricSeriesColor(renderSeries.length),
              kind: metric.kind,
              unit: metric.unit,
              tags: tagged.tags,
            };
            seriesIndex.set(key, item);
            renderSeries.push(item);
          }
          row[item.dataKey] = asMetricValue(tagged.value);
        }
        continue;
      }

      const key = `${metricKey}:`;
      let item = seriesIndex.get(key);
      if (!item) {
        const stableKey = metricSeriesKey(metricKey);
        item = {
          dataKey: metricSeriesDataKey(metricKey),
          stableKey,
          metricKey,
          label: resolveMetricLabel(metricKey, undefined, t),
          color: metricSeriesColor(renderSeries.length),
          kind: metric.kind,
          unit: metric.unit,
        };
        seriesIndex.set(key, item);
        renderSeries.push(item);
      }
      row[item.dataKey] = asMetricValue(metric.realtimeValue?.(record, node));
    }

    rows.set(time, row);
  }

  return {
    rows: Array.from(rows.values()).sort(
      (a, b) => new Date(String(a.time)).getTime() - new Date(String(b.time)).getTime(),
    ),
    series: renderSeries,
  };
};

export const mergeBuiltChartData = (
  primary: BuiltChartData,
  supplemental: BuiltChartData,
): BuiltChartData => {
  const existingSeries = new Set(primary.series.map((series) => series.stableKey));
  const addedSeries = supplemental.series.filter(
    (series) => !existingSeries.has(series.stableKey),
  );
  if (addedSeries.length === 0) return primary;

  const addedDataKeys = new Set(addedSeries.map((series) => series.dataKey));
  const rows = new Map(primary.rows.map((row) => [String(row.time), { ...row }]));
  for (const row of supplemental.rows) {
    const time = String(row.time);
    const merged = rows.get(time) ?? { time };
    for (const dataKey of addedDataKeys) {
      if (dataKey in row) merged[dataKey] = row[dataKey];
    }
    rows.set(time, merged);
  }

  return {
    rows: Array.from(rows.values()).sort(
      (left, right) =>
        new Date(String(left.time)).getTime() - new Date(String(right.time)).getTime(),
    ),
    series: [...primary.series, ...addedSeries].map((series, index) => ({
      ...series,
      color: metricSeriesColor(index),
    })),
  };
};

const metricUnitKey = (series: RenderSeries) => {
  const unit = series.unit?.trim().toLowerCase();
  return unit ? `unit:${unit}` : `kind:${series.kind}`;
};

export const prepareChartData = (
  built: BuiltChartData,
  metricOrder: string[],
  pingTaskMap: ReadonlyMap<string, PublicPingTask>,
): PreparedChartData => {
  const metricPositions = new Map(
    metricOrder.map((metricKey, index) => [metricKey, index]),
  );
  const orderedSeries = [...built.series].sort((left, right) => {
    const positionDelta =
      (metricPositions.get(left.metricKey) ?? Number.MAX_SAFE_INTEGER) -
      (metricPositions.get(right.metricKey) ?? Number.MAX_SAFE_INTEGER);
    if (positionDelta !== 0) return positionDelta;
    if (
      left.metricKey === right.metricKey &&
      isPingMetric(left.metricKey)
    ) {
      const taskOrder = comparePingTaskOrder(left.tags, right.tags, pingTaskMap);
      if (taskOrder !== 0) return taskOrder;
    }
    if (left.stableKey === right.stableKey) return 0;
    return left.stableKey < right.stableKey ? -1 : 1;
  });

  const unitAxes = new Map<string, "left" | "right">();
  const axes: ChartAxis[] = [];
  const series: RenderSeries[] = [];
  const omittedSeries: RenderSeries[] = [];
  for (const item of orderedSeries) {
    const unitKey = metricUnitKey(item);
    let yAxisId = unitAxes.get(unitKey);
    if (!yAxisId) {
      if (unitAxes.size >= 2) {
        omittedSeries.push(item);
        continue;
      }
      yAxisId = unitAxes.size === 0 ? "left" : "right";
      unitAxes.set(unitKey, yAxisId);
      axes.push({ id: yAxisId, kind: item.kind, orientation: yAxisId });
    }
    series.push({
      ...item,
      yAxisId,
      color: metricSeriesColor(series.length),
    });
  }

  const plottedDataKeys = new Set(series.map((item) => item.dataKey));
  const rows = built.rows.map((row) => {
    const plottedRow: MetricChartRow = { time: row.time };
    for (const dataKey of plottedDataKeys) {
      if (dataKey in row) plottedRow[dataKey] = row[dataKey];
    }
    return plottedRow;
  });

  return { rows, series, axes, omittedSeries };
};

export const labelFormatter = (hours: number | undefined) => {
  return (value: any) => {
    const date = new Date(value);
    if (!hours || hours < 24) {
      return date.toLocaleTimeString([], {
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      });
    }
    return date.toLocaleString([], {
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });
  };
};

export const getLatestText = (
  rows: Array<Record<string, string | number | null>>,
  series: RenderSeries[],
  trafficUnit: TrafficUnit = "GB",
) => {
  for (let rowIndex = rows.length - 1; rowIndex >= 0; rowIndex--) {
    const row = rows[rowIndex];
    for (let seriesIndex = 0; seriesIndex < series.length; seriesIndex++) {
      const item = series[seriesIndex];
      const value = row[item.dataKey];
      if (typeof value === "number" && Number.isFinite(value)) {
        return `${item.label}: ${formatValue(value, item.kind, trafficUnit)}`;
      }
    }
  }
  return "-";
};
