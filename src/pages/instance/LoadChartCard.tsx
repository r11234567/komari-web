import { type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import {
    Card, SegmentedControl,
    Select
} from "@radix-ui/themes";
import {
    useSortable
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
    ChartLine,
    Eye,
    EyeOff,
    Menu, Trash2,
    X
} from "lucide-react";
import { CartesianGrid, Line, LineChart, XAxis, YAxis } from "recharts";
import {
    ChartContainer,
    ChartTooltip,
    ChartTooltipContent
} from "@/components/ui/chart";
import MetricBoundaryAxisTick from "@/components/MetricBoundaryAxisTick";
import PingMetricStatContent from "@/components/PingMetricStatContent";
import Tips from "@/components/ui/tips";
import { cn } from "@/lib/utils";
import type {
    MetricSeries,
    PingMetricStat,
    PublicPingTask,
} from "@/types/metrics";
import {
    applyMetricEwma, isPingMetric,
    metricChartBoundaryTicks,
    metricLineRows,
    trimMetricChartBoundaryRows,
    metricSeriesColor, pingMetricStatKey,
    pingTaskId, formatChartTitle
} from "@/utils/metricSeries";
import type { RecordFormat } from "@/utils/RecordHelper";
import { trafficUnitFromLimitBytes } from "@/utils/trafficQuota";

import { type ChartSize, type DashboardChart, type MetricCatalogItem, type NodeLike, type MetricDefinition, type RenderSeries } from "./loadChartCatalog";
import { formatValue, resolveMetricLabel, toChartConfig, buildRowsFromMetricSeries, buildRowsFromRealtime, mergeBuiltChartData, prepareChartData, labelFormatter, getLatestText, chartSizeClass } from "./loadChartProjection";
type SortableChartCardProps = {
  chartId: string;
  children: ReactNode;
  dragLabel: string;
  size: ChartSize;
};

const SortableChartCard = ({
  chartId,
  children,
  dragLabel,
  size,
}: SortableChartCardProps) => {
  const { attributes, isDragging, listeners, setNodeRef, transform, transition } =
    useSortable({ id: chartId });

  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={cn(
        "min-w-0",
        chartSizeClass[size],
        isDragging && "relative z-10 opacity-80",
      )}
    >
      <Card className="flex h-full min-w-0 flex-col gap-3">
        <div className="-mt-2 flex h-5 shrink-0 items-center justify-center">
          <button
            type="button"
            {...attributes}
            {...listeners}
            className="inline-flex h-6 w-10 touch-none cursor-grab items-center justify-center rounded-md text-muted-foreground hover:bg-accent-3 hover:text-accent-12 active:cursor-grabbing"
          >
            <Menu className="size-4" />
            <span className="sr-only">{dragLabel}</span>
          </button>
        </div>
        {children}
      </Card>
    </div>
  );
};

type LoadChartCardProps = {
  chart: DashboardChart;
  pingStatsMap: ReadonlyMap<string, PingMetricStat>;
  metricSeries: MetricSeries[];
  definitionMap: Map<string, MetricDefinition>;
  pingTaskMap: ReadonlyMap<string, PublicPingTask>;
  t: ReturnType<typeof useTranslation>["t"];
  isRealtime: boolean;
  data: RecordFormat[];
  node: NodeLike | undefined;
  ewmaEnabled: boolean;
  isSeriesHidden: (id: string, series: RenderSeries) => boolean;
  setChartSize: (id: string, size: ChartSize) => void;
  removeChart: (id: string) => void;
  toggleAllSeries: (id: string, series: RenderSeries[]) => void;
  toggleSeries: (id: string, series: RenderSeries) => void;
  metricOptions: MetricCatalogItem[];
  addMetric: (id: string, key: string) => void;
  removeMetric: (id: string, key: string) => void;
  displayRangeHours: number | undefined;
  uuid: string | undefined;
};

export function LoadChartCard({chart, pingStatsMap, metricSeries, definitionMap, pingTaskMap, t, isRealtime, data, node, ewmaEnabled, isSeriesHidden, setChartSize, removeChart, toggleAllSeries, toggleSeries, metricOptions, addMetric, removeMetric, displayRangeHours, uuid}: LoadChartCardProps) {
  const chartPingStatsMap = pingStatsMap;
  const metricBuilt = buildRowsFromMetricSeries(
    metricSeries,
    chart,
    definitionMap,
    pingTaskMap,
    t,
  );
  const rawBuilt = isRealtime
    ? mergeBuiltChartData(
        buildRowsFromRealtime(data, chart, node, pingTaskMap, t),
        metricBuilt,
      )
    : metricBuilt;
  const built = prepareChartData(rawBuilt, chart.metrics, pingTaskMap);
  const chartRows = trimMetricChartBoundaryRows(
    applyMetricEwma(built.rows, built.series, ewmaEnabled),
    built.series.map((item) => item.dataKey),
  );
  const chartTicks = metricChartBoundaryTicks(chartRows);
  const trafficUnit = trafficUnitFromLimitBytes(node?.traffic_limit);
  const chartConfig = toChartConfig(built.series);
  const latestText = getLatestText(chartRows, built.series, trafficUnit);
  const allHidden = built.series.length > 0 && built.series.every((item) => isSeriesHidden(chart.id, item));
  const plottedMetricKeys = new Set(built.series.map((item) => item.metricKey));
  const omittedMetricKeys = new Set(built.omittedSeries.map((item) => item.metricKey));
  const noDataMetrics = chart.metrics.filter(
    (metricKey) => !plottedMetricKeys.has(metricKey) && !omittedMetricKeys.has(metricKey),
  );
  const omittedMetrics = chart.metrics.filter((metricKey) => omittedMetricKeys.has(metricKey));

  return (
    <SortableChartCard
      key={chart.id}
      chartId={chart.id}
      size={chart.size}
      dragLabel={t("admin.nodeTable.dragToReorder")}
    >
      <div className="flex min-w-0 items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <ChartLine className="size-4 shrink-0 text-muted-foreground" />
            <h2 className="truncate text-lg font-bold">{formatChartTitle(chart, t)}</h2>
          </div>
          <div className="mt-1 truncate text-xs text-muted-foreground">
            {latestText}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <SegmentedControl.Root
            size="1"
            value={chart.size}
            onValueChange={(value) => setChartSize(chart.id, value as ChartSize)}
          >
            <SegmentedControl.Item value="small">S</SegmentedControl.Item>
            <SegmentedControl.Item value="medium">M</SegmentedControl.Item>
            <SegmentedControl.Item value="large">L</SegmentedControl.Item>
          </SegmentedControl.Root>
          <button
            type="button"
            title={t("common.delete", "Delete")}
            aria-label={t("common.delete", "Delete")}
            onClick={() => removeChart(chart.id)}
            className="inline-flex size-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent-4 hover:text-accent-12"
          >
            <Trash2 className="size-4" />
          </button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {built.series.length > 0 && (
          <button
            type="button"
            title={allHidden ? t("chart.showAll") : t("chart.hideAll")}
            aria-label={allHidden ? t("chart.showAll") : t("chart.hideAll")}
            onClick={() => toggleAllSeries(chart.id, built.series)}
            className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent-4 hover:text-accent-12"
          >
            {allHidden ? <Eye className="size-4" /> : <EyeOff className="size-4" />}
          </button>
        )}
        {built.series.length > 0 && (
          <>
            {built.series.map((item) => {
              const hidden = isSeriesHidden(chart.id, item);
              const taskId = pingTaskId(item.tags);
              const stat =
                isPingMetric(item.metricKey) && uuid && taskId
                  ? chartPingStatsMap?.get(pingMetricStatKey(uuid, taskId))
                  : undefined;
              return (
                <div
                  key={item.stableKey}
                  className={cn(
                    "inline-flex max-w-full items-center overflow-hidden rounded-md text-xs transition-colors",
                    hidden
                      ? "bg-accent-2 text-muted-foreground"
                      : "bg-accent-3 text-accent-12",
                  )}
                >
                  <button
                    type="button"
                    onClick={() => toggleSeries(chart.id, item)}
                    className="inline-flex min-w-0 items-center gap-1 px-2 py-1"
                  >
                    <span
                      className="size-2 shrink-0 rounded-[2px]"
                      style={{ backgroundColor: hidden ? "var(--gray-8)" : item.color }}
                    />
                    <span className={cn("truncate", hidden && "line-through")}>
                      {item.label}
                    </span>
                    {item.sourceInterval !== undefined && item.sourceInterval > 0 && (
                      <span className="text-muted-foreground" data-testid="chart-source-precision">
                        {t("chart.sourcePrecision", { defaultValue: "Source: {{seconds}}s", seconds: item.sourceInterval })}
                      </span>
                    )}
                    {item.coverage && item.coverage !== "complete" && (
                      <span className="text-amber-600" data-testid="chart-coverage-gap">
                        {t("chart.coverageGap", "Some retained data cannot answer this interval")}
                      </span>
                    )}
                  </button>
                  {stat && (
                    <Tips
                      mode="auto"
                      side="top"
                      className="shrink-0"
                      ariaLabel={`${item.label} ${t("common.details")}`}
                    >
                      <PingMetricStatContent stat={stat} t={t} />
                    </Tips>
                  )}
                  <button
                    type="button"
                    title={t("chart.removeMetric", "Remove metric")}
                    aria-label={t("chart.removeMetric", "Remove metric")}
                    onClick={() => removeMetric(chart.id, item.metricKey)}
                    className="self-stretch px-1.5 text-muted-foreground hover:bg-accent-4 hover:text-accent-12"
                  >
                    <X className="size-3" />
                  </button>
                </div>
              );
            })}
            {omittedMetrics.map((metricKey) => (
              <span
                key={`omitted:${metricKey}`}
                data-testid="chart-omitted-metric"
                className="inline-flex max-w-full items-center gap-1 rounded-md bg-amber-500/15 px-2 py-1 text-xs text-amber-700 dark:text-amber-300"
              >
                <span className="truncate">{resolveMetricLabel(metricKey, definitionMap, t)}</span>
                <span className="shrink-0 opacity-80">
                  ({t("chart.axisLimitNotice", "Max 2 units per chart")})
                </span>
                <button
                  type="button"
                  title={t("chart.removeMetric", "Remove metric")}
                  aria-label={t("chart.removeMetric", "Remove metric")}
                  onClick={() => removeMetric(chart.id, metricKey)}
                  className="rounded-sm text-current opacity-70 hover:opacity-100"
                >
                  <X className="size-3" />
                </button>
              </span>
            ))}
            {noDataMetrics.map((metricKey) => (
              <span
                key={`unplotted:${metricKey}`}
                className="inline-flex max-w-full items-center gap-1 rounded-md bg-accent-2 px-2 py-1 text-xs text-muted-foreground"
              >
                <span className="truncate">{resolveMetricLabel(metricKey, definitionMap, t)}</span>
                <button
                  type="button"
                  title={t("chart.removeMetric", "Remove metric")}
                  aria-label={t("chart.removeMetric", "Remove metric")}
                  onClick={() => removeMetric(chart.id, metricKey)}
                  className="rounded-sm text-current opacity-70 hover:opacity-100"
                >
                  <X className="size-3" />
                </button>
              </span>
            ))}
          </>
        )}
        {built.series.length === 0 &&
          chart.metrics.map((metricKey, index) => (
            <span
              key={metricKey}
              className="inline-flex max-w-full items-center gap-1 rounded-md bg-accent-3 px-2 py-1 text-xs"
            >
              <span
                className="size-2 shrink-0 rounded-[2px]"
                style={{ backgroundColor: metricSeriesColor(index) }}
              />
              <span className="truncate">{resolveMetricLabel(metricKey, definitionMap, t)}</span>
              <button
                type="button"
                title={t("chart.removeMetric", "Remove metric")}
                aria-label={t("chart.removeMetric", "Remove metric")}
                onClick={() => removeMetric(chart.id, metricKey)}
                className="rounded-sm text-muted-foreground hover:text-accent-12"
              >
                <X className="size-3" />
              </button>
            </span>
          ))}
        <Select.Root value="" onValueChange={(value) => addMetric(chart.id, value)}>
          <Select.Trigger
            placeholder="+"
            aria-label={t("chart.addMetric", "Add metric")}
            className="h-7 w-8"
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

      {chartRows.length === 0 || built.series.length === 0 ? (
        <div className="flex h-44 items-center justify-center text-sm text-muted-foreground">
          {t("common.none")}
        </div>
      ) : (
        <ChartContainer config={chartConfig} className="min-h-[220px] w-full">
          <LineChart
            data={chartRows}
            accessibilityLayer
            margin={{ top: 16, right: 8, bottom: 4, left: 8 }}
          >
            <CartesianGrid vertical={false} />
            <XAxis
              dataKey="time"
              tickLine={false}
              axisLine={false}
              ticks={chartTicks}
              tick={<MetricBoundaryAxisTick boundaries={chartTicks} />}
              interval={0}
              height={32}
              allowDuplicatedCategory={false}
            />
            {built.axes.map((axis) => (
              <YAxis
                key={axis.id}
                yAxisId={axis.id}
                tickLine={false}
                axisLine={false}
                domain={axis.kind === "percent" ? [0, 100] : undefined}
                tickFormatter={(value) =>
                  formatValue(Number(value), axis.kind, trafficUnit).replace(
                    / /g,
                    "\u00a0",
                  )
                }
                orientation={axis.orientation}
                type="number"
                width={1}
                mirror
                tick={{ dx: axis.orientation === "left" ? 8 : -8 }}
              />
            ))}
            <ChartTooltip
              cursor={false}
              formatter={(value, name) => {
                const item = built.series.find((series) => series.dataKey === name);
                return formatValue(value, item?.kind ?? "raw", trafficUnit);
              }}
              content={
                <ChartTooltipContent
                  labelFormatter={labelFormatter(displayRangeHours)}
                  indicator="dot"
                />
              }
            />
            {built.series.map((item) => (
              <Line
                key={item.dataKey}
                dataKey={item.dataKey}
                data={metricLineRows(chartRows, item.dataKey)}
                name={item.dataKey}
                yAxisId={item.yAxisId}
                stroke={item.color}
                dot={item.pointCount !== undefined && item.pointCount <= 30}
                isAnimationActive={false}
                strokeWidth={2}
                connectNulls={false}
                type="linear"
                hide={isSeriesHidden(chart.id, item)}
              />
            ))}
          </LineChart>
        </ChartContainer>
      )}
    </SortableChartCard>
  );
}
