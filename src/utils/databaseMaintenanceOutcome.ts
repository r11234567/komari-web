export type MaintenanceOutcomeItem = {
  success: boolean;
  deferred?: boolean;
  error?: string;
  size_error?: string;
};

export type MaintenanceOutcomeReport = {
  all_succeeded: boolean;
  deferred?: boolean;
  main: MaintenanceOutcomeItem;
  monitoring: MaintenanceOutcomeItem;
  traffic_evidence?: MaintenanceOutcomeItem | null;
};

export function isDeferredMaintenanceError(error?: string): boolean {
  if (!error) return false;
  return /vacuum deferred|active readers hold WAL snapshot/i.test(error);
}

export function classifyMaintenanceOutcome(
  result: MaintenanceOutcomeReport,
): "success" | "deferred" | "error" {
  const items: MaintenanceOutcomeItem[] = [result.main, result.monitoring];
  if (result.traffic_evidence) {
    items.push(result.traffic_evidence);
  }
  if (result.all_succeeded && items.every((item) => item.success)) {
    return "success";
  }
  const failedItems = items.filter((item) => !item.success);
  if (
    failedItems.length > 0 &&
    failedItems.every((item) => item.deferred === true || isDeferredMaintenanceError(item.error))
  ) {
    return "deferred";
  }
  if (failedItems.length === 0 && result.deferred === true) {
    return "deferred";
  }
  return "error";
}

export function formatMaintenanceFailures(
  result: MaintenanceOutcomeReport,
  labels: { main: string; monitoring: string; trafficEvidence: string; fallbackError: string },
): string | undefined {
  const entries: Array<[string, MaintenanceOutcomeItem]> = [
    [labels.main, result.main],
    [labels.monitoring, result.monitoring],
  ];
  if (result.traffic_evidence) {
    entries.push([labels.trafficEvidence, result.traffic_evidence]);
  }
  const failures = entries
    .filter(([, item]) => !item.success)
    .map(([label, item]) => `${label}: ${item.error || item.size_error || labels.fallbackError}`);

  return failures.length > 0 ? failures.join("; ") : undefined;
}
