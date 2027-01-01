import React from "react";
import { Badge, Button, Callout, Dialog, Flex, IconButton, Text, TextField } from "@radix-ui/themes";
import { ArrowUpCircle, Copy } from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { writeClipboardText } from "@/utils/clipboard";
import {
  buildManualUpgradeCommand,
  classifyAgentUpgradeSupport,
  classifyAgentUpgradeTarget,
  isLegacyStableHostVersion,
  isSnapshotVersion,
  isReturnToStable,
  upgradeVersionDate,
  type NodeUpgradeReadiness,
  type UpgradeTargetWarningReason,
  type UpgradeUnsupportedReason,
} from "@/utils/agentUpgradeSupport";

type UpgradeIntent = {
  agent_id: string;
  target_version: string;
  nonce?: string;
  issued_at: string;
  expires_at: string;
  algorithm?: string;
  last_polled_at?: string;
  poll_stalled?: boolean;
  poll_stall_reason?: "never_polled" | "polled_no_status" | string;
};

type UpgradeStatus = {
  agent_id: string;
  nonce: string;
  target_version: string;
  phase: string;
  message: string;
  reported_at: string;
};

type UpgradeListResponse = {
  intents: UpgradeIntent[];
  statuses?: Record<string, UpgradeStatus>;
  latest_version?: string;
  latest_snapshot_version?: string;
  latest_source?: "github" | "cache" | "fallback" | "unavailable";
  fallback_version?: string;
  fallback_snapshot_version?: string;
  release_times?: Record<string, string>;
  latest_checked_at?: string;
  readiness?: Record<string, NodeUpgradeReadiness>;
};

export type UpgradeCandidateNode = {
  uuid: string;
  name?: string;
  version?: string;
  os?: string;
  virtualization?: string;
};

type Review = { nodes: UpgradeCandidateNode[]; version: string };

function UpgradeReview({ review, candidates, releaseTimes, busy, close, submit }: {
  review: Review | null;
  candidates: UpgradeCandidateNode[];
  releaseTimes?: Record<string, string>;
  busy: boolean;
  close: () => void;
  submit: () => void;
}) {
  const { t } = useTranslation();
  if (!review) return null;
  const { version, nodes } = review;
  // Polling can change eligibility during review. Never silently substitute targets.
  const current = new Map(candidates.map((node) => [node.uuid, node]));
  const changed = nodes.some((node) => !current.has(node.uuid) ||
    current.get(node.uuid)?.version !== node.version ||
    !classifyAgentUpgradeTarget(node.version, version, releaseTimes).ok);
  const switching = nodes.some((node) => isReturnToStable(node.version, version));
  const date = (tag: string) => upgradeVersionDate(tag, releaseTimes)?.toLocaleString() ?? t("snapshot.unknownDate");
  return (
    <Dialog.Root open onOpenChange={(open) => { if (!open) close(); }}>
      <Dialog.Content maxWidth="520px">
        <Dialog.Title>{t("snapshot.review", { count: nodes.length })}</Dialog.Title>
        <Dialog.Description>{t("agent_upgrade.target_version")} · {version} · {date(version)}</Dialog.Description>
        {switching && <Callout.Root color="amber" mt="3"><Callout.Text>{t("snapshot.rollback")}</Callout.Text></Callout.Root>}
        <ul className="my-4 max-h-[42vh] divide-y overflow-auto text-sm">
          {nodes.map((node) => <li className="py-2 break-all" key={node.uuid}>
            <strong>{node.name}</strong> <code>{node.uuid}</code>
            <div>{node.version || "—"} · {date(node.version ?? "")}</div>
          </li>)}
        </ul>
        {changed && <Text role="alert" color="red">{t("snapshot.changed")}</Text>}
        <Flex justify="end" gap="2" mt="3">
          <Button variant="soft" color="gray" onClick={close}>{t("common.cancel")}</Button>
          <Button disabled={busy || changed} onClick={submit}>{t(switching ? "snapshot.switch" : "agent_upgrade.schedule")}</Button>
        </Flex>
      </Dialog.Content>
    </Dialog.Root>
  );
}

function phaseColor(phase: string): "blue" | "green" | "orange" | "red" | "gray" {
  switch (phase) {
    case "downloading":
    case "verifying":
    case "applying":
    case "checking":
      return "blue";
    case "completed":
      return "green";
    case "rolled_back":
      return "orange";
    case "failed":
      return "red";
    default:
      return "gray";
  }
}

function unsupportedLabel(reason: UpgradeUnsupportedReason, t: (k: string) => string): string {
  switch (reason) {
    case "non_linux":
      return t("agent_upgrade.unsupported_non_linux");
    case "container":
      return t("agent_upgrade.unsupported_container");
    case "legacy_version":
      return t("agent_upgrade.unsupported_legacy");
    case "offline":
      return t("agent_upgrade.unsupported_offline");
    case "missing_manifest":
      return t("agent_upgrade.unsupported_missing_manifest");
    case "missing_host_tool":
      return t("agent_upgrade.unsupported_missing_host_tool");
    case "missing_trust":
      return t("agent_upgrade.unsupported_missing_trust");
    case "missing_timer":
      return t("agent_upgrade.unsupported_missing_timer");
    case "timer_inactive":
      return t("agent_upgrade.unsupported_timer_inactive");
    case "non_systemd":
      return t("agent_upgrade.unsupported_non_systemd");
  }
}

function targetWarningLabel(reason: UpgradeTargetWarningReason, t: (k: string) => string): string {
  switch (reason) {
    case "same_version":
      return t("agent_upgrade.target_same_version");
    case "downgrade":
      return t("agent_upgrade.target_downgrade");
    case "stable_to_snapshot":
      return t("agent_upgrade.target_stable_to_snapshot");
    case "legacy_target":
      return t("agent_upgrade.target_legacy");
    case "invalid_target":
      return t("agent_upgrade.target_invalid");
  }
}

function matchingUpgradeStatus(
  pending: UpgradeIntent | null | undefined,
  status: UpgradeStatus | null | undefined,
): UpgradeStatus | null {
  if (!status) return null;
  if (pending && pending.nonce && status.nonce && status.nonce !== pending.nonce) {
    return null;
  }
  return status;
}

function needsTimerRemediation(reason: UpgradeUnsupportedReason): boolean {
  return reason === "missing_timer" || reason === "timer_inactive";
}

function CopyableCommand({
  command,
  copyLabel,
  copiedMessage,
}: {
  command: string;
  copyLabel: string;
  copiedMessage: string;
}) {
  const { t } = useTranslation();
  const copy = async () => {
    try {
      const result = await writeClipboardText(command);
      if (result.confirmed) toast.success(copiedMessage);
      else toast.info(t("admin.nodeTable.addDialog.copyUnconfirmed"));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    }
  };
  return (
    <Flex align="center" gap="2" mt="1" wrap="wrap">
      <code className="text-xs break-all flex-1">{command}</code>
      <Button size="1" variant="soft" color="gray" onClick={() => void copy()}>
        <Copy size="12" />
        {copyLabel}
      </Button>
    </Flex>
  );
}

function useUpgradePanelState(open: boolean) {
  const [loading, setLoading] = React.useState(false);
  const [data, setData] = React.useState<UpgradeListResponse | null>(null);
  const [stale, setStale] = React.useState(false);
  const latest = React.useRef(0);

  const load = React.useCallback(async (silent = false) => {
    const request = ++latest.current;
    if (!silent) {
      setLoading(true);
    }
    try {
      const response = await fetch("/api/admin/agent-upgrades", {
        credentials: "same-origin",
        cache: "no-store",
      });
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      const payload = (await response.json()) as { data?: UpgradeListResponse };
      if (request !== latest.current) return;
      setStale(false);
      setData(payload.data ?? { intents: [] });
    } catch (error) {
      if (request !== latest.current) return;
      setStale(true);
      if (!silent) {
        toast.error(error instanceof Error ? error.message : String(error));
      }
    } finally {
      if (request === latest.current) {
        setLoading(false);
      }
    }
  }, []);

  React.useEffect(() => {
    if (!open) return;
    void load(false);
    const timer = window.setInterval(() => {
      if (!document.hidden) void load(true);
    }, 5000);
    return () => window.clearInterval(timer);
  }, [open, load]);

  return { loading: loading || stale, fetching: loading, stale, data, load };
}

export function AgentUpgradeDialog({
  agentId,
  agentName,
  currentVersion,
  os,
  virtualization,
}: {
  agentId: string;
  agentName: string;
  currentVersion?: string;
  os?: string;
  virtualization?: string;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = React.useState(false);
  const [review, setReview] = React.useState<Review | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [targetVersion, setTargetVersion] = React.useState("");
  const { loading, fetching, stale, data, load } = useUpgradePanelState(open);

  const readiness = data?.readiness?.[agentId];
  const support = React.useMemo(
    () => classifyAgentUpgradeSupport({ os, version: currentVersion, virtualization }, readiness),
    [os, currentVersion, virtualization, readiness],
  );
  const pending = data?.intents?.find((item) => item.agent_id === agentId) ?? null;
  const status = matchingUpgradeStatus(pending, data?.statuses?.[agentId] ?? null);
  const latestVersion = data?.latest_version ?? "";
  const latestSnapshotVersion = data?.latest_snapshot_version ?? "";
  const latestSource = data?.latest_source ?? "";
  const fallbackVersion = data?.fallback_version ?? "";
  const fallbackSnapshotVersion = data?.fallback_snapshot_version ?? "";
  const displayStable = latestVersion || fallbackVersion;
  const stableIsFallback = !latestVersion && Boolean(fallbackVersion);
  const displaySnapshot = latestSnapshotVersion || fallbackSnapshotVersion;
  const snapshotIsFallback = !latestSnapshotVersion && Boolean(fallbackSnapshotVersion);
  const releaseTimes = data?.release_times;
  const stableCheck = React.useMemo(
    () => (displayStable ? classifyAgentUpgradeTarget(currentVersion, displayStable, releaseTimes) : { ok: false as const, reason: "invalid_target" as const }),
    [currentVersion, displayStable, releaseTimes],
  );
  const snapshotCheck = React.useMemo(
    () => (displaySnapshot ? classifyAgentUpgradeTarget(currentVersion, displaySnapshot, releaseTimes) : { ok: false as const, reason: "invalid_target" as const }),
    [currentVersion, displaySnapshot, releaseTimes],
  );
  const targetCheck = React.useMemo(
    () => classifyAgentUpgradeTarget(currentVersion, targetVersion, releaseTimes),
    [currentVersion, targetVersion, releaseTimes],
  );
  const manualSyncCommand = React.useMemo(
    () => buildManualUpgradeCommand("sync", readiness?.service_manifest, readiness?.service_name),
    [readiness?.service_manifest, readiness?.service_name],
  );
  const manualAllowDowngradeCommand = React.useMemo(
    () => buildManualUpgradeCommand("sync_allow_downgrade", readiness?.service_manifest, readiness?.service_name),
    [readiness?.service_manifest, readiness?.service_name],
  );
  const showLegacyStableToSnapshotHint =
    support.supported &&
    ((snapshotCheck.ok && snapshotCheck.note === "stable_to_snapshot_legacy_host") ||
      (targetVersion.trim() !== "" && targetCheck.ok && targetCheck.note === "stable_to_snapshot_legacy_host") ||
      (pending !== null && isSnapshotVersion(pending.target_version) && isLegacyStableHostVersion(currentVersion)));
  const enableTimerCommand = React.useMemo(
    () => buildManualUpgradeCommand("enable_timer", readiness?.service_manifest, readiness?.service_name),
    [readiness?.service_manifest, readiness?.service_name],
  );

  const handleOpenChange = (nextOpen: boolean) => {
    setOpen(nextOpen);
    if (!nextOpen) {
      setReview(null);
      setTargetVersion("");
    }
  };

  const schedule = async (explicitTarget?: string, reviewed = false) => {
    const version = (explicitTarget ?? targetVersion).trim();
    const check = classifyAgentUpgradeTarget(currentVersion, version, releaseTimes);
    if (!version || !support.supported || !check.ok) return;
    if (!reviewed && isReturnToStable(currentVersion, version)) {
      setReview({ nodes: [{ uuid: agentId, name: agentName, version: currentVersion }], version });
      return;
    }
    setReview(null);
    setBusy(true);
    try {
      const response = await fetch("/api/admin/agent-upgrades", {
        method: "POST",
        credentials: "same-origin",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          agent_ids: [agentId],
          target_version: version,
        }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(payload?.message || `HTTP ${response.status}`);
      }
      toast.success(t("agent_upgrade.scheduled"));
      if (targetVersion.trim() === version) {
        setTargetVersion("");
      }
      await load(true);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  };

  const cancel = async () => {
    setBusy(true);
    try {
      const response = await fetch(`/api/admin/agent-upgrades/${encodeURIComponent(agentId)}`, {
        method: "DELETE",
        credentials: "same-origin",
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(payload?.message || `HTTP ${response.status}`);
      }
      toast.success(t("agent_upgrade.cancelled"));
      await load(true);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog.Root open={open} onOpenChange={handleOpenChange}>
      <Dialog.Trigger>
        <IconButton variant="ghost" title={t("agent_upgrade.title")}>
          <ArrowUpCircle size="18" />
        </IconButton>
      </Dialog.Trigger>
      <Dialog.Content maxWidth="520px">
        <UpgradeReview review={review} releaseTimes={releaseTimes} busy={busy || loading}
          candidates={support.supported ? [{ uuid: agentId, version: currentVersion }] : []}
          close={() => setReview(null)} submit={() => void schedule(review?.version, true)} />
        <Dialog.Title>{t("agent_upgrade.title")} · {agentName}</Dialog.Title>
        <Dialog.Description>
          {t("agent_upgrade.description")}
        </Dialog.Description>
        {stale && (
          <Flex align="center" gap="2" wrap="wrap" mt="2">
            <Text role="alert" color="red" size="2">{t("snapshot.refreshFailed")}</Text>
            <Button size="1" variant="soft" disabled={fetching} onClick={() => void load(false)}>
              {t("common.retry")}
            </Button>
          </Flex>
        )}
        <Flex direction="column" gap="3" mt="4">
          <Flex align="center" gap="2" wrap="wrap">
            <Text size="2" color="gray">{t("agent_upgrade.current_version")}:</Text>
            <Badge variant="soft">{currentVersion || "unknown"}</Badge>
          </Flex>
          <Flex direction="column" gap="2" className="rounded-md border border-[var(--gray-a5)] p-3">
            <Flex align="center" justify="between" gap="2" wrap="wrap">
              <Flex align="center" gap="2" wrap="wrap" className="min-w-0">
                <Text size="2" weight="medium">{t("agent_upgrade.latest_stable_channel")}:</Text>
                {displayStable ? (
                  <>
                    <Badge color="green" variant="soft">{displayStable}</Badge>
                    {stableIsFallback && (
                      <Badge color="amber" variant="outline">{t("agent_upgrade.fallback_tag_label")}</Badge>
                    )}
                  </>
                ) : (
                  <Text size="2" color="gray">{t("agent_upgrade.no_release_available")}</Text>
                )}
              </Flex>
              <Button
                size="1"
                color="green"
                variant="soft"
                disabled={busy || loading || !support.supported || !displayStable || !stableCheck.ok}
                onClick={() => void schedule(displayStable)}
              >
                {isReturnToStable(currentVersion, displayStable) ? t("snapshot.switch") : t("agent_upgrade.update_now")}
              </Button>
            </Flex>
            {displayStable && support.supported && !stableCheck.ok && (
              <Text size="1" color="gray">{targetWarningLabel(stableCheck.reason, t)}</Text>
            )}
            <Flex align="center" justify="between" gap="2" wrap="wrap" className="border-t border-[var(--gray-a4)] pt-2">
              <Flex align="center" gap="2" wrap="wrap" className="min-w-0">
                <Text size="2" weight="medium">{t("agent_upgrade.latest_snapshot_channel")}:</Text>
                {displaySnapshot ? (
                  <>
                    <Badge color="purple" variant="soft">{displaySnapshot}</Badge>
                    {snapshotIsFallback && (
                      <Badge color="amber" variant="outline">{t("agent_upgrade.fallback_tag_label")}</Badge>
                    )}
                  </>
                ) : (
                  <Text size="2" color="gray">{t("agent_upgrade.no_release_available")}</Text>
                )}
              </Flex>
              <Button
                size="1"
                color="purple"
                variant="soft"
                disabled={busy || loading || !support.supported || !displaySnapshot || !snapshotCheck.ok}
                onClick={() => void schedule(displaySnapshot)}
              >
                {t("agent_upgrade.update_now")}
              </Button>
            </Flex>
            {displaySnapshot && support.supported && !snapshotCheck.ok && (
              <Text size="1" color="gray">{targetWarningLabel(snapshotCheck.reason, t)}</Text>
            )}
          </Flex>
          {!support.supported && (
            <Callout.Root color="red" size="1">
              <Callout.Text>
                <div>{unsupportedLabel(support.reason, t)}</div>
                {needsTimerRemediation(support.reason) && (
                  <>
                    <CopyableCommand
                      command={enableTimerCommand}
                      copyLabel={t("agent_upgrade.copy_command")}
                      copiedMessage={t("agent_upgrade.command_copied")}
                    />
                    <Text as="p" size="1" color="gray" className="mt-1">
                      {t("agent_upgrade.remediation_refresh_hint")}
                    </Text>
                  </>
                )}
                {support.reason === "missing_trust" && (
                  <Text as="p" size="1" color="gray" className="mt-1">
                    {t("agent_upgrade.remediation_refresh_hint")}
                  </Text>
                )}
              </Callout.Text>
            </Callout.Root>
          )}
          {readiness && !readiness.observed && support.supported && (
            <Callout.Root color="amber" size="1">
              <Callout.Text>{t("agent_upgrade.readiness_unobserved")}</Callout.Text>
            </Callout.Root>
          )}
          {(latestSource === "fallback" || latestSource === "unavailable") && (
            <Callout.Root color="amber" size="1">
              <Callout.Text>{t("agent_upgrade.github_unavailable")}</Callout.Text>
            </Callout.Root>
          )}
          {pending && (
            <Callout.Root color="amber" size="1">
              <Callout.Text>
                {t("agent_upgrade.pending", {
                  version: pending.target_version,
                  expires: new Date(pending.expires_at).toLocaleString(),
                })}
              </Callout.Text>
            </Callout.Root>
          )}
          {status ? (
            <Callout.Root color={phaseColor(status.phase)} size="1">
              <Callout.Text>
                <Flex align="center" gap="2" wrap="wrap">
                  <Badge color={phaseColor(status.phase)} variant="soft">
                    {t(`agent_upgrade.phase_${status.phase}`, { defaultValue: status.phase })}
                  </Badge>
                  <Text size="2">{status.target_version}</Text>
                  {status.reported_at && (
                    <Text size="1" color="gray">
                      {new Date(status.reported_at).toLocaleString()}
                    </Text>
                  )}
                </Flex>
                {status.message && (
                  <Text as="p" size="1" className="mt-1 break-all">{status.message}</Text>
                )}
              </Callout.Text>
            </Callout.Root>
          ) : pending && pending.poll_stalled ? (
            <Callout.Root color="amber" size="1">
              <Callout.Text>
                <Flex align="center" gap="2" wrap="wrap">
                  <Badge color="amber" variant="soft">
                    {pending.poll_stall_reason === "polled_no_status"
                      ? t("agent_upgrade.stalled_polled_no_status_title")
                      : t("agent_upgrade.stalled_title")}
                  </Badge>
                  <Text size="2">{pending.target_version}</Text>
                  {pending.issued_at && (
                    <Text size="1" color="gray">
                      {new Date(pending.issued_at).toLocaleString()}
                    </Text>
                  )}
                </Flex>
                <Text as="p" size="1" className="mt-1">
                  {pending.poll_stall_reason === "polled_no_status"
                    ? t("agent_upgrade.stalled_polled_no_status_hint", {
                        time: pending.last_polled_at
                          ? new Date(pending.last_polled_at).toLocaleString()
                          : "-",
                      })
                    : t("agent_upgrade.stalled_hint")}
                </Text>
                <CopyableCommand
                  command={manualSyncCommand}
                  copyLabel={t("agent_upgrade.copy_command")}
                  copiedMessage={t("agent_upgrade.command_copied")}
                />
              </Callout.Text>
            </Callout.Root>
          ) : pending ? (
            <Callout.Root color="blue" size="1">
              <Callout.Text>
                <Flex align="center" gap="2" wrap="wrap">
                  <Badge color="blue" variant="soft">
                    {t("agent_upgrade.phase_waiting")}
                  </Badge>
                  <Text size="2">{pending.target_version}</Text>
                  {pending.issued_at && (
                    <Text size="1" color="gray">
                      {new Date(pending.issued_at).toLocaleString()}
                    </Text>
                  )}
                </Flex>
                <Text as="p" size="1" className="mt-1">
                  {t("agent_upgrade.waiting_hint")}
                </Text>
              </Callout.Text>
            </Callout.Root>
          ) : null}
          {support.supported && targetVersion.trim() && !targetCheck.ok && (
            <Callout.Root color="red" size="1">
              <Callout.Text>{targetWarningLabel(targetCheck.reason, t)}</Callout.Text>
            </Callout.Root>
          )}
          {showLegacyStableToSnapshotHint && (
            <Callout.Root color="amber" size="1">
              <Callout.Text>
                <div>{t("agent_upgrade.target_stable_to_snapshot_legacy_host")}</div>
                <CopyableCommand
                  command={manualAllowDowngradeCommand}
                  copyLabel={t("agent_upgrade.copy_command")}
                  copiedMessage={t("agent_upgrade.command_copied")}
                />
              </Callout.Text>
            </Callout.Root>
          )}
          {support.supported && targetVersion.trim() && targetCheck.ok && targetCheck.note === "snapshot_to_snapshot" && (
            <Callout.Root color="blue" size="1">
              <Callout.Text>{t("agent_upgrade.target_snapshot_note")}</Callout.Text>
            </Callout.Root>
          )}
          <label className="block space-y-1">
            <Text as="span" size="2" weight="medium">{t("agent_upgrade.custom_version")}</Text>
            <TextField.Root
              value={targetVersion}
              placeholder={t("agent_upgrade.custom_version_placeholder")}
              disabled={loading || busy || !support.supported}
              onChange={(event) => setTargetVersion(event.target.value)}
            />
          </label>
          <Callout.Root size="1" color="gray">
            <Callout.Text>
              {t("agent_upgrade.manual_hint")}
              <CopyableCommand
                command={manualSyncCommand}
                copyLabel={t("agent_upgrade.copy_command")}
                copiedMessage={t("agent_upgrade.command_copied")}
              />
            </Callout.Text>
          </Callout.Root>
          <Flex justify="end" gap="2" wrap="wrap">
            {pending && (
              <Button variant="soft" color="red" disabled={busy || loading} onClick={() => void cancel()}>
                {t("agent_upgrade.cancel")}
              </Button>
            )}
            <Dialog.Close>
              <Button variant="soft" color="gray">{t("common.cancel")}</Button>
            </Dialog.Close>
            <Button disabled={busy || loading || !support.supported || !targetVersion.trim() || !targetCheck.ok} onClick={() => void schedule()}>
              {t(isReturnToStable(currentVersion, targetVersion) ? "snapshot.switch" : "agent_upgrade.schedule")}
            </Button>
          </Flex>
        </Flex>
      </Dialog.Content>
    </Dialog.Root>
  );
}

export function BatchAgentUpgradeDialog({
  nodes,
  onCompleted,
}: {
  nodes: UpgradeCandidateNode[];
  onCompleted?: () => void;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = React.useState(false);
  const [review, setReview] = React.useState<Review | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [targetVersion, setTargetVersion] = React.useState("");
  const { loading, fetching, stale, data, load } = useUpgradePanelState(open);

  const classified = React.useMemo(
    () =>
      nodes.map((node) => {
        const readiness = data?.readiness?.[node.uuid];
        return { node, readiness, support: classifyAgentUpgradeSupport(node, readiness) };
      }),
    [nodes, data?.readiness],
  );
  const eligible = classified.filter((entry) => entry.support.supported).map((entry) => entry.node);
  const skipped = classified.filter(
    (entry): entry is { node: UpgradeCandidateNode; readiness: NodeUpgradeReadiness | undefined; support: { supported: false; reason: UpgradeUnsupportedReason } } =>
      !entry.support.supported,
  );
  const unobservedCount = classified.filter(
    (entry) => entry.support.supported && entry.readiness && !entry.readiness.observed,
  ).length;
  const releaseTimes = data?.release_times;
  const targetChecks = React.useMemo(
    () =>
      eligible.map((node) => ({
        node,
        check: classifyAgentUpgradeTarget(node.version, targetVersion, releaseTimes),
      })),
    [eligible, targetVersion, releaseTimes],
  );
  const compatible = targetVersion.trim()
    ? targetChecks.filter((entry) => entry.check.ok).map((entry) => entry.node)
    : eligible;
  const incompatible = targetVersion.trim()
    ? targetChecks.filter(
        (entry): entry is { node: UpgradeCandidateNode; check: { ok: false; reason: UpgradeTargetWarningReason } } =>
          !entry.check.ok,
      )
    : [];
  const hasSnapshotToSnapshot =
    targetVersion.trim() !== "" &&
    targetChecks.some((entry) => entry.check.ok && entry.check.note === "snapshot_to_snapshot");
  const nodeStatuses = React.useMemo(
    () =>
      nodes
        .map((node) => {
          const pending = data?.intents?.find((item) => item.agent_id === node.uuid) ?? null;
          const status = matchingUpgradeStatus(pending, data?.statuses?.[node.uuid] ?? null);
          return pending || status ? { node, pending, status } : null;
        })
        .filter((entry): entry is { node: UpgradeCandidateNode; pending: UpgradeIntent | null; status: UpgradeStatus | null } => entry !== null),
    [nodes, data],
  );
  const latestVersion = data?.latest_version ?? "";
  const latestSnapshotVersion = data?.latest_snapshot_version ?? "";
  const latestSource = data?.latest_source ?? "";
  const fallbackVersion = data?.fallback_version ?? "";
  const fallbackSnapshotVersion = data?.fallback_snapshot_version ?? "";
  const displayStable = latestVersion || fallbackVersion;
  const stableIsFallback = !latestVersion && Boolean(fallbackVersion);
  const displaySnapshot = latestSnapshotVersion || fallbackSnapshotVersion;
  const snapshotIsFallback = !latestSnapshotVersion && Boolean(fallbackSnapshotVersion);

  const stableChecks = React.useMemo(
    () =>
      displayStable
        ? eligible.map((node) => ({ node, check: classifyAgentUpgradeTarget(node.version, displayStable, releaseTimes) }))
        : [],
    [eligible, displayStable, releaseTimes],
  );
  const stableCompatible = stableChecks.filter((entry) => entry.check.ok).map((entry) => entry.node);
  const stableFirstError = stableChecks.find((entry): entry is { node: UpgradeCandidateNode; check: { ok: false; reason: UpgradeTargetWarningReason } } => !entry.check.ok);

  const snapshotChecks = React.useMemo(
    () =>
      displaySnapshot
        ? eligible.map((node) => ({ node, check: classifyAgentUpgradeTarget(node.version, displaySnapshot, releaseTimes) }))
        : [],
    [eligible, displaySnapshot, releaseTimes],
  );
  const snapshotCompatible = snapshotChecks.filter((entry) => entry.check.ok).map((entry) => entry.node);
  const snapshotFirstError = snapshotChecks.find((entry): entry is { node: UpgradeCandidateNode; check: { ok: false; reason: UpgradeTargetWarningReason } } => !entry.check.ok);
  const batchHasLegacyStableToSnapshot =
    snapshotChecks.some((entry) => entry.check.ok && entry.check.note === "stable_to_snapshot_legacy_host") ||
    (targetVersion.trim() !== "" && targetChecks.some((entry) => entry.check.ok && entry.check.note === "stable_to_snapshot_legacy_host"));

  const handleOpenChange = (nextOpen: boolean) => {
    setOpen(nextOpen);
    if (!nextOpen) {
      setReview(null);
      setTargetVersion("");
    }
  };

  const scheduleBatch = (explicitTarget?: string) => {
    const version = (explicitTarget ?? targetVersion).trim();
    if (!version) return;
    const targets = eligible.filter((node) => classifyAgentUpgradeTarget(node.version, version, releaseTimes).ok);
    if (targets.length) setReview({ version, nodes: targets });
  };

  const submitBatch = async () => {
    if (!review || busy) return;
    const { version } = review;
    const ids = review.nodes.map((node) => node.uuid);
    setReview(null);
    setBusy(true);
    try {
      const response = await fetch("/api/admin/agent-upgrades", {
        method: "POST",
        credentials: "same-origin",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          agent_ids: ids,
          target_version: version,
        }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(payload?.message || `HTTP ${response.status}`);
      }
      toast.success(t("agent_upgrade.batch_scheduled", { count: ids.length }));
      if (targetVersion.trim() === version) {
        setTargetVersion("");
      }
      await load(true);
      onCompleted?.();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog.Root open={open} onOpenChange={handleOpenChange}>
      <Dialog.Trigger>
        <Button variant="soft" disabled={nodes.length === 0}>
          <ArrowUpCircle size="16" />
          {t("agent_upgrade.batch_button", { count: nodes.length })}
        </Button>
      </Dialog.Trigger>
      <Dialog.Content maxWidth="540px">
        <UpgradeReview review={review} candidates={eligible} releaseTimes={releaseTimes}
          busy={busy || loading} close={() => setReview(null)} submit={() => void submitBatch()} />
        <Dialog.Title>{t("agent_upgrade.batch_title", { count: nodes.length })}</Dialog.Title>
        <Dialog.Description>
          {t("agent_upgrade.description")}
        </Dialog.Description>
        {stale && (
          <Flex align="center" gap="2" wrap="wrap" mt="2">
            <Text role="alert" color="red" size="2">{t("snapshot.refreshFailed")}</Text>
            <Button size="1" variant="soft" disabled={fetching} onClick={() => void load(false)}>
              {t("common.retry")}
            </Button>
          </Flex>
        )}
        <Flex direction="column" gap="3" mt="4">
          <Flex align="center" gap="2" wrap="wrap">
            <Badge color="green" variant="soft">
              {t("agent_upgrade.batch_eligible", { count: eligible.length })}
            </Badge>
            {skipped.length > 0 && (
              <Badge color="amber" variant="soft">
                {t("agent_upgrade.batch_skipped", { count: skipped.length })}
              </Badge>
            )}
          </Flex>
          <Flex direction="column" gap="2" className="rounded-md border border-[var(--gray-a5)] p-3">
            <Flex align="center" justify="between" gap="2" wrap="wrap">
              <Flex align="center" gap="2" wrap="wrap" className="min-w-0">
                <Text size="2" weight="medium">{t("agent_upgrade.latest_stable_channel")}:</Text>
                {displayStable ? (
                  <>
                    <Badge color="green" variant="soft">{displayStable}</Badge>
                    {stableIsFallback && (
                      <Badge color="amber" variant="outline">{t("agent_upgrade.fallback_tag_label")}</Badge>
                    )}
                  </>
                ) : (
                  <Text size="2" color="gray">{t("agent_upgrade.no_release_available")}</Text>
                )}
              </Flex>
              <Button
                size="1"
                color="green"
                variant="soft"
                disabled={busy || loading || !displayStable || stableCompatible.length === 0}
                onClick={() => void scheduleBatch(displayStable)}
              >
                {stableCompatible.some((node) => isReturnToStable(node.version, displayStable))
                  ? t("snapshot.review", { count: stableCompatible.length })
                  : t("agent_upgrade.batch_update_now", { count: stableCompatible.length })}
              </Button>
            </Flex>
            {displayStable && eligible.length > 0 && stableCompatible.length === 0 && stableFirstError && (
              <Text size="1" color="gray">{targetWarningLabel(stableFirstError.check.reason, t)}</Text>
            )}
            <Flex align="center" justify="between" gap="2" wrap="wrap" className="border-t border-[var(--gray-a4)] pt-2">
              <Flex align="center" gap="2" wrap="wrap" className="min-w-0">
                <Text size="2" weight="medium">{t("agent_upgrade.latest_snapshot_channel")}:</Text>
                {displaySnapshot ? (
                  <>
                    <Badge color="purple" variant="soft">{displaySnapshot}</Badge>
                    {snapshotIsFallback && (
                      <Badge color="amber" variant="outline">{t("agent_upgrade.fallback_tag_label")}</Badge>
                    )}
                  </>
                ) : (
                  <Text size="2" color="gray">{t("agent_upgrade.no_release_available")}</Text>
                )}
              </Flex>
              <Button
                size="1"
                color="purple"
                variant="soft"
                disabled={busy || loading || !displaySnapshot || snapshotCompatible.length === 0}
                onClick={() => void scheduleBatch(displaySnapshot)}
              >
                {t("agent_upgrade.batch_update_now", { count: snapshotCompatible.length })}
              </Button>
            </Flex>
            {displaySnapshot && eligible.length > 0 && snapshotCompatible.length === 0 && snapshotFirstError && (
              <Text size="1" color="gray">{targetWarningLabel(snapshotFirstError.check.reason, t)}</Text>
            )}
          </Flex>
          {unobservedCount > 0 && (
            <Callout.Root color="amber" size="1">
              <Callout.Text>{t("agent_upgrade.readiness_unobserved")}</Callout.Text>
            </Callout.Root>
          )}
          {(latestSource === "fallback" || latestSource === "unavailable") && (
            <Callout.Root color="amber" size="1">
              <Callout.Text>{t("agent_upgrade.github_unavailable")}</Callout.Text>
            </Callout.Root>
          )}
          {skipped.length > 0 && (
            <Callout.Root color="amber" size="1">
              <Callout.Text>
                <div className="space-y-1 text-xs">
                  {skipped.map(({ node, readiness, support }) => (
                    <div key={node.uuid}>
                      <strong>{node.name || node.uuid}</strong>: {unsupportedLabel(support.reason, t)}
                      {needsTimerRemediation(support.reason) && (
                        <>
                          <CopyableCommand
                            command={buildManualUpgradeCommand("enable_timer", readiness?.service_manifest, readiness?.service_name)}
                            copyLabel={t("agent_upgrade.copy_command")}
                            copiedMessage={t("agent_upgrade.command_copied")}
                          />
                          <Text as="p" size="1" color="gray" className="mt-0.5">
                            {t("agent_upgrade.remediation_refresh_hint")}
                          </Text>
                        </>
                      )}
                      {support.reason === "missing_trust" && (
                        <Text as="p" size="1" color="gray" className="mt-0.5">
                          {t("agent_upgrade.remediation_refresh_hint")}
                        </Text>
                      )}
                    </div>
                  ))}
                </div>
              </Callout.Text>
            </Callout.Root>
          )}
          {incompatible.length > 0 && (
            <Callout.Root color="red" size="1">
              <Callout.Text>
                <Text as="div" size="1" weight="medium" className="mb-1">
                  {t("agent_upgrade.batch_incompatible", { count: incompatible.length })}
                </Text>
                <div className="space-y-1 text-xs">
                  {incompatible.map(({ node, check }) => (
                    <div key={node.uuid}>
                      <strong>{node.name || node.uuid}</strong>: {targetWarningLabel(check.reason, t)}
                    </div>
                  ))}
                </div>
              </Callout.Text>
            </Callout.Root>
          )}
          {batchHasLegacyStableToSnapshot && (
            <Callout.Root color="amber" size="1">
              <Callout.Text>
                <div>{t("agent_upgrade.target_stable_to_snapshot_legacy_host")}</div>
                <CopyableCommand
                  command={buildManualUpgradeCommand("sync_allow_downgrade")}
                  copyLabel={t("agent_upgrade.copy_command")}
                  copiedMessage={t("agent_upgrade.command_copied")}
                />
              </Callout.Text>
            </Callout.Root>
          )}
          {hasSnapshotToSnapshot && (
            <Callout.Root color="blue" size="1">
              <Callout.Text>{t("agent_upgrade.target_snapshot_note")}</Callout.Text>
            </Callout.Root>
          )}
          {nodeStatuses.length > 0 && (
            <Callout.Root color="gray" size="1">
              <Callout.Text>
                <Text as="div" size="1" weight="medium" className="mb-1">
                  {t("agent_upgrade.batch_status_title")}
                </Text>
                <div className="space-y-1.5 text-xs">
                  {nodeStatuses.map(({ node, pending, status }) => (
                    <Flex key={node.uuid} align="center" gap="2" wrap="wrap">
                      <strong>{node.name || node.uuid}</strong>
                      {status ? (
                        <Badge color={phaseColor(status.phase)} variant="soft">
                          {t(`agent_upgrade.phase_${status.phase}`, { defaultValue: status.phase })}
                        </Badge>
                      ) : pending?.poll_stalled ? (
                        <Badge color="amber" variant="soft">
                          {pending.poll_stall_reason === "polled_no_status"
                            ? t("agent_upgrade.stalled_polled_no_status_title")
                            : t("agent_upgrade.stalled_title")}
                        </Badge>
                      ) : (
                        <Badge color="blue" variant="soft">
                          {t("agent_upgrade.phase_waiting")}
                        </Badge>
                      )}
                      <Text size="1" color="gray">
                        {status
                          ? status.message || status.target_version
                          : pending?.poll_stalled
                            ? pending.poll_stall_reason === "polled_no_status"
                              ? t("agent_upgrade.stalled_polled_no_status_hint", {
                                  time: pending.last_polled_at
                                    ? new Date(pending.last_polled_at).toLocaleString()
                                    : "-",
                                })
                              : t("agent_upgrade.stalled_hint")
                            : t("agent_upgrade.waiting_short")}
                      </Text>
                      {!status && pending ? (
                        <Text size="1" color="gray">({pending.target_version})</Text>
                      ) : null}
                    </Flex>
                  ))}
                </div>
              </Callout.Text>
            </Callout.Root>
          )}
          <label className="block space-y-1">
            <Text as="span" size="2" weight="medium">{t("agent_upgrade.custom_version")}</Text>
            <TextField.Root
              value={targetVersion}
              placeholder={t("agent_upgrade.custom_version_placeholder")}
              disabled={loading || busy || eligible.length === 0}
              onChange={(event) => setTargetVersion(event.target.value)}
            />
          </label>
          <Flex justify="end" gap="2" wrap="wrap">
            <Dialog.Close>
              <Button variant="soft" color="gray">{t("common.cancel")}</Button>
            </Dialog.Close>
            <Button disabled={busy || loading || compatible.length === 0 || !targetVersion.trim()} onClick={() => void scheduleBatch()}>
              {t("snapshot.review", { count: compatible.length })}
            </Button>
          </Flex>
        </Flex>
      </Dialog.Content>
    </Dialog.Root>
  );
}
