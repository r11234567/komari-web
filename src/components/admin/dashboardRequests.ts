
import {
    requestDashboardChartSeries,
    requestDashboardSummary
} from "@/api/connect/dashboard";
import {
    type DashboardChartsData,
    type DashboardData
} from "@/utils/dashboard";
import { isAbortError } from "@/api/connect/client";
import { readDashboardSession, writeDashboardSession } from "@/utils/dashboardSession";

let dashboardSnapshot: { accountKey: string; key: string; data: DashboardData } | null = null;
let pendingDashboardRequest: { accountKey: string; key: string; request: Promise<DashboardData> } | null = null;
let dashboardChartsSnapshot: { accountKey: string; key: string; data: DashboardChartsData } | null = null;
let pendingDashboardChartsRequest: { accountKey: string; key: string; request: Promise<DashboardChartsData> } | null = null;

export async function requestDashboard(
  sections: string[],
  rankingLimit: number,
  accountKey = "authenticated",
  signal?: AbortSignal,
): Promise<DashboardData> {
  const key = `${sections.join(",")}:${rankingLimit}`;
  if (pendingDashboardRequest?.accountKey === accountKey && pendingDashboardRequest.key === key) {
    if (!signal) return pendingDashboardRequest.request;
    if (signal.aborted) throw signal.reason;
    return new Promise<DashboardData>((resolve, reject) => {
      const onAbort = () => reject(signal.reason);
      signal.addEventListener("abort", onAbort, { once: true });
      pendingDashboardRequest!.request.then(
        (data) => {
          signal.removeEventListener("abort", onAbort);
          resolve(data);
        },
        (err) => {
          signal.removeEventListener("abort", onAbort);
          if (isAbortError(err) && !signal.aborted) {
            resolve(requestDashboard(sections, rankingLimit, accountKey, signal));
          } else {
            reject(err);
          }
        },
      );
    });
  }
  const controller = new AbortController();
  const request = requestDashboardSummary(sections, rankingLimit, controller.signal)
    .then((data) => {
      dashboardSnapshot = { accountKey, key, data };
      writeDashboardSession("summary", accountKey, key, data);
      return data;
    })
    .finally(() => {
      if (pendingDashboardRequest?.accountKey === accountKey && pendingDashboardRequest.key === key) {
        pendingDashboardRequest = null;
      }
    });
  pendingDashboardRequest = { accountKey, key, request };

  if (!signal) return request;
  return new Promise<DashboardData>((resolve, reject) => {
    const onAbort = () => reject(signal.reason);
    signal.addEventListener("abort", onAbort, { once: true });
    request.then(
      (data) => {
        signal.removeEventListener("abort", onAbort);
        resolve(data);
      },
      (err) => {
        signal.removeEventListener("abort", onAbort);
        reject(err);
      },
    );
  });
}

export async function requestDashboardCharts(
  sections: string[],
  rankingLimit: number,
  accountKey = "authenticated",
  signal?: AbortSignal,
): Promise<DashboardChartsData> {
  const key = `${sections.join(",")}:${rankingLimit}`;
  if (pendingDashboardChartsRequest?.accountKey === accountKey && pendingDashboardChartsRequest.key === key) {
    if (!signal) return pendingDashboardChartsRequest.request;
    if (signal.aborted) throw signal.reason;
    return new Promise<DashboardChartsData>((resolve, reject) => {
      const onAbort = () => reject(signal.reason);
      signal.addEventListener("abort", onAbort, { once: true });
      pendingDashboardChartsRequest!.request.then(
        (data) => {
          signal.removeEventListener("abort", onAbort);
          resolve(data);
        },
        (err) => {
          signal.removeEventListener("abort", onAbort);
          if (isAbortError(err) && !signal.aborted) {
            resolve(requestDashboardCharts(sections, rankingLimit, accountKey, signal));
          } else {
            reject(err);
          }
        },
      );
    });
  }
  const controller = new AbortController();
  const request = requestDashboardChartSeries(sections, rankingLimit, controller.signal)
    .then((data) => {
      dashboardChartsSnapshot = { accountKey, key, data };
      writeDashboardSession("charts", accountKey, key, data);
      return data;
    })
    .finally(() => {
      if (pendingDashboardChartsRequest?.accountKey === accountKey && pendingDashboardChartsRequest.key === key) {
        pendingDashboardChartsRequest = null;
      }
    });
  pendingDashboardChartsRequest = { accountKey, key, request };

  if (!signal) return request;
  return new Promise<DashboardChartsData>((resolve, reject) => {
    const onAbort = () => reject(signal.reason);
    signal.addEventListener("abort", onAbort, { once: true });
    request.then(
      (data) => {
        signal.removeEventListener("abort", onAbort);
        resolve(data);
      },
      (err) => {
        signal.removeEventListener("abort", onAbort);
        reject(err);
      },
    );
  });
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
