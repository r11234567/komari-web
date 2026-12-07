import type { ExecutionTier, PluginPackage, PluginPackageActivation, PluginPermissions } from "@komari/proto/komari/plugin/v1/plugin_pb";

const EXECUTION_TIER_UNSPECIFIED: ExecutionTier = 0;

export function isLegacyV1Package(review: PluginPackage): boolean {
  return (review.plugin?.apiVersion ?? 0) < 2;
}

export function currentPackageExecutionTier(review: PluginPackage): ExecutionTier {
  return review.approvedExecutionTier || review.recommendedExecutionTier;
}

export function needsExecutionTierApproval(review: PluginPackage): boolean {
  return isLegacyV1Package(review) &&
    review.recommendedExecutionTier !== EXECUTION_TIER_UNSPECIFIED &&
    review.approvedExecutionTier === EXECUTION_TIER_UNSPECIFIED;
}

export function canEditPackageExecutionTier(review: PluginPackage): boolean {
  const tier = currentPackageExecutionTier(review);
  return isLegacyV1Package(review) && tier !== EXECUTION_TIER_UNSPECIFIED &&
    (review.status === "approved" || review.status !== "ready");
}

export function isPackageExecutionTierChanged(review: PluginPackage, draftTier?: ExecutionTier): boolean {
  if (review.status !== "approved" || !isLegacyV1Package(review)) return false;
  const current = review.approvedExecutionTier;
  const next = draftTier ?? currentPackageExecutionTier(review);
  return next !== EXECUTION_TIER_UNSPECIFIED && next !== current;
}

export function pluginPackageTargets(review: PluginPackage, activation?: Omit<PluginPackageActivation, "$typeName">) {
  const targets = [review.plugin?.shortName ?? "", review.digest, review.plugin?.version ?? "",
    review.permissionsHash, review.currentDigest];
  if (activation) {
    targets.push(String(activation.enable));
    const access = activation.legacyDataAccess;
    if (access) targets.push(String(access.revision), String(access.privateMonitoring), String(access.publicAddresses));
    if (activation.executionTier) targets.push(String(activation.executionTier));
    if (activation.enableAllReadyTargets) targets.push("all-ready");
  }
  return targets;
}

export function pluginPackageSource(source: string): { kind: "existing" | "direct" | "chunked" | "catalog"; detail: string } {
  if (source === "Existing installation snapshot") return { kind: "existing", detail: "" };
  if (source === "Direct upload") return { kind: "direct", detail: "" };
  if (source.startsWith("Chunked upload: ")) return { kind: "chunked", detail: source.slice("Chunked upload: ".length) };
  return { kind: "catalog", detail: source };
}

export function pluginPermissionChanges(current?: PluginPermissions, candidate?: PluginPermissions) {
  const fields = [
    ["node", "Node compatibility"], ["allowSystemRpc", "System RPC"],
    ["allowRoutes", "HTTP routes"], ["allowHooks", "Request/response hooks"],
    ["allowHtmlInject", "Same-origin HTML/JavaScript injection"],
    ["allowExec", "Child process execution"], ["allowListen", "Listen on local ports"],
    ["allowAllFileAccess", "Files outside the plugin directory"],
    ["maxHttpBodyBytes", "HTTP body limit (bytes)"],
    ["maxChildOutputBytes", "Child output limit (bytes)"], ["timeoutSeconds", "Turn timeout (seconds)"],
  ] as const;
  const value = (permissions: PluginPermissions | undefined, field: typeof fields[number][0]) => String(permissions?.[field] ?? (field.startsWith("allow") || field === "node" ? false : 0));
  return fields.map(([field, label]) => ({ field, label, before: value(current, field), after: value(candidate, field), changed: value(current, field) !== value(candidate, field) }));
}
