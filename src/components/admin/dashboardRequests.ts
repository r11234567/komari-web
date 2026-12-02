
import {
    requestDashboardChartSeries,
    requestDashboardSummary
} from "@/api/connect/dashboard";
import {
    type DashboardChartsData,
    type DashboardData
} from "@/utils/dashboard";
import { readDashboardSession, writeDashboardSession } from "@/utils/dashboardSession";

let dashboardSnapshot: { accountKey: string; key: string; data: DashboardData } | null = null;
let dashboardChartsSnapshot: { accountKey: string; key: string; data: DashboardChartsData } | null = null;

export async function requestDashboard(
  sections: string[],
  rankingLimit: number,
  accountKey: string,
  signal: AbortSignal,
): Promise<DashboardData> {
  const key = `${sections.join(",")}:${rankingLimit}`;
  const data = await requestDashboardSummary(sections, rankingLimit, signal);
  signal.throwIfAborted();
  dashboardSnapshot = { accountKey, key, data };
  writeDashboardSession("summary", accountKey, key, data);
  return data;
}

export async function requestDashboardCharts(
  sections: string[],
  rankingLimit: number,
  accountKey: string,
  signal: AbortSignal,
): Promise<DashboardChartsData> {
  const key = `${sections.join(",")}:${rankingLimit}`;
  const data = await requestDashboardChartSeries(sections, rankingLimit, signal);
  signal.throwIfAborted();
  dashboardChartsSnapshot = { accountKey, key, data };
  writeDashboardSession("charts", accountKey, key, data);
  return data;
}

export function getDashboardSnapshot(key: string, accountKey = "authenticated"): DashboardData | null {
  if (dashboardSnapshot?.accountKey === accountKey && dashboardSnapshot.key === key) {
    return dashboardSnapshot.data;
  }
  const data = readDashboardSession<DashboardData>("summary", accountKey, key);
  if (data) dashboardSnapshot = { accountKey, key, data };
  return data;
}

export function getDashboardChartsSnapshot(key: string, accountKey = "authenticated"): DashboardChartsData | null {
  if (dashboardChartsSnapshot?.accountKey === accountKey && dashboardChartsSnapshot.key === key) {
    return dashboardChartsSnapshot.data;
  }
  const data = readDashboardSession<DashboardChartsData>("charts", accountKey, key);
  if (data) dashboardChartsSnapshot = { accountKey, key, data };
  return data;
}
