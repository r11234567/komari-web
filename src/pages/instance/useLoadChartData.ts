import { useEffect, useMemo, useRef, useState } from "react";
import { CHART_TARGET_POINTS } from "@/utils/chartWindows";
import {
    getPublicPingStats, queryPublicMetrics
} from "@/api/connect/public";
import type {
    MetricSeries,
    PingMetricStat
} from "@/types/metrics";
import {
    isPingMetric, normalizeMetricSeriesList,
    pingMetricStatKey
} from "@/utils/metricSeries";

import { type Aggregation, type DashboardChart, type MetricDefinition, type MetricRangeParams, fallbackCatalogMap } from "./loadChartCatalog";

type LoadChartDataOptions = {
  aggregation: Aggregation;
  definitionsLoaded: boolean;
  definitionMap: ReadonlyMap<string, MetricDefinition>;
  visibleCharts: DashboardChart[];
  isRealtime: boolean;
  queryStart?: string;
  queryEnd?: string;
  queryHours?: number;
  queryRangeSignature: string;
  displayRangeHours?: number;
  pageVisible: boolean;
  uuid?: string;
};

export function useLoadChartData({
  aggregation, definitionsLoaded, definitionMap, visibleCharts, isRealtime,
  queryStart, queryEnd, queryHours, queryRangeSignature, displayRangeHours,
  pageVisible, uuid,
}: LoadChartDataOptions) {
  const [pingStats, setPingStats] = useState<PingMetricStat[]>([]);
  const [metricSeries, setMetricSeries] = useState<MetricSeries[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const metricContextKeyRef = useRef<string>("");
  const pingStatsContextKeyRef = useRef<string>("");
  const metricRangeParams = useMemo<MetricRangeParams>(
    () =>
      queryRangeSignature
        ? { start: queryStart!, end: queryEnd! }
        : { hours: queryHours ?? 1 },
    [queryEnd, queryHours, queryRangeSignature, queryStart],
  );
  const metricKeySignature = useMemo(() => {
    const keys = visibleCharts.flatMap((chart) =>
      chart.metrics.filter((metricKey) => {
        if (definitionsLoaded && !definitionMap.has(metricKey)) return false;
        if (!isRealtime) return true;
        const metric = fallbackCatalogMap.get(metricKey);
        return !metric?.realtimeValue && !metric?.realtimeTaggedValues;
      }),
    );
    return JSON.stringify(Array.from(new Set(keys)).sort());
  }, [visibleCharts, definitionMap, definitionsLoaded, isRealtime]);
  const metricKeys = useMemo<string[]>(() => JSON.parse(metricKeySignature), [metricKeySignature]);

  useEffect(() => {
    const rangeKey = "start" in metricRangeParams
      ? `${metricRangeParams.start}|${metricRangeParams.end}`
      : `hours:${metricRangeParams.hours}`;
    const contextKey = `${uuid ?? ""}|${aggregation}|${rangeKey}`;
    if (metricContextKeyRef.current !== contextKey) {
      metricContextKeyRef.current = contextKey;
      setMetricSeries([]);
    }
    if (!uuid || metricKeys.length === 0) {
      setMetricSeries([]);
      setLoading(false);
      setError(null);
      return;
    }

    if (!pageVisible || !definitionsLoaded) {
      setLoading(false);
      return;
    }
    let active = true;
    const controller = new AbortController();
    setLoading(true);
    setError(null);

    queryPublicMetrics({
        metrics: metricKeys,
        agentIds: [uuid],
        ...("start" in metricRangeParams
          ? { start: new Date(metricRangeParams.start), end: new Date(metricRangeParams.end) }
          : { hours: metricRangeParams.hours }),
        maxPoints: CHART_TARGET_POINTS,
        aggregation,
        fillEmpty: true,
        signal: controller.signal,
      })
      .then((result) => {
        if (!active) return;
        setMetricSeries(normalizeMetricSeriesList(result));
        setLoading(false);
      })
      .catch((err) => {
        if (!active) return;
        setError(err?.message || "Error");
        setLoading(false);
      });

    return () => {
      active = false;
      controller.abort(new DOMException("Chart unmounted", "AbortError"));
    };
  }, [
    aggregation,
    definitionsLoaded,
    metricKeys,
    metricRangeParams,
    displayRangeHours,
    pageVisible,
    uuid,
  ]);

  useEffect(() => {
    if (!uuid || !metricKeys.some(isPingMetric)) {
      pingStatsContextKeyRef.current = "";
      setPingStats([]);
      return;
    }
    const contextKey = `${uuid}|${
      "start" in metricRangeParams
        ? `${metricRangeParams.start}|${metricRangeParams.end}`
        : `hours:${metricRangeParams.hours}`
    }`;
    if (pingStatsContextKeyRef.current !== contextKey) {
      pingStatsContextKeyRef.current = contextKey;
      setPingStats([]);
    }

    let active = true;
    const controller = new AbortController();
    if (!pageVisible || !definitionsLoaded) return;
    getPublicPingStats({
      agentIds: [uuid],
      ...("start" in metricRangeParams
        ? { start: new Date(metricRangeParams.start), end: new Date(metricRangeParams.end) }
        : { hours: metricRangeParams.hours }),
      maxPoints: CHART_TARGET_POINTS,
      signal: controller.signal,
    })
      .then((result) => {
        if (!active) return;
        setPingStats(result);
      })
      .catch(() => {
        if (active) setPingStats([]);
      });

    return () => {
      active = false;
      controller.abort(new DOMException("Chart unmounted", "AbortError"));
    };
  }, [
    definitionsLoaded,
    metricKeys,
    metricRangeParams,
    displayRangeHours,
    pageVisible,
    uuid,
  ]);

  const pingStatsMap = useMemo(
    () => new Map(pingStats.map((stat) => [pingMetricStatKey(stat.entity_id, stat.task_id), stat])),
    [pingStats],
  );

  return { metricSeries, pingStatsMap, loading, error };
}
