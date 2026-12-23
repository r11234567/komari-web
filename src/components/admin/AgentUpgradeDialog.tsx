import React from "react";
import { Badge, Button, Callout, Dialog, Flex, IconButton, Text, TextField } from "@radix-ui/themes";
import { ArrowUpCircle } from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import SensitiveActionDialog, { type SensitiveAction } from "@/components/SensitiveActionDialog";
import {
  classifyAgentUpgradeSupport,
  classifyAgentUpgradeTarget,
  type UpgradeTargetWarningReason,
  type UpgradeUnsupportedReason,
} from "@/utils/agentUpgradeSupport";
import { credentialHeader } from "@/utils/credentialHeader";
import { restCredentialResource } from "@/utils/credentialAction";

type UpgradeIntent = {
  agent_id: string;
  target_version: string;
  nonce?: string;
  issued_at: string;
  expires_at: string;
  algorithm?: string;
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
  latest_source?: "github" | "cache" | "fallback" | "unavailable";
  fallback_version?: string;
  latest_checked_at?: string;
};

export type UpgradeCandidateNode = {
  uuid: string;
  name?: string;
  version?: string;
  os?: string;
  virtualization?: string;
};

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

function useUpgradePanelState(open: boolean) {
  const [loading, setLoading] = React.useState(false);
  const [data, setData] = React.useState<UpgradeListResponse | null>(null);

  const load = React.useCallback(async (silent = false) => {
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
      setData(payload.data ?? { intents: [] });
    } catch (error) {
      if (!silent) {
        toast.error(error instanceof Error ? error.message : String(error));
      }
    } finally {
      if (!silent) {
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

  return { loading, data, load };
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
  const [busy, setBusy] = React.useState(false);
  const [targetVersion, setTargetVersion] = React.useState("");
  const [action, setAction] = React.useState<SensitiveAction | null>(null);
  const { loading, data, load } = useUpgradePanelState(open);

  const support = React.useMemo(
    () => classifyAgentUpgradeSupport({ os, version: currentVersion, virtualization }),
    [os, currentVersion, virtualization],
  );
  const pending = data?.intents?.find((item) => item.agent_id === agentId) ?? null;
  const status = matchingUpgradeStatus(pending, data?.statuses?.[agentId] ?? null);
  const latestVersion = data?.latest_version ?? "";
  const latestSource = data?.latest_source ?? "";
  const fallbackVersion = data?.fallback_version ?? "";
  const targetCheck = React.useMemo(
    () => classifyAgentUpgradeTarget(currentVersion, targetVersion),
    [currentVersion, targetVersion],
  );

  React.useEffect(() => {
    if (!open || !data) return;
    setTargetVersion((current) => current || pending?.target_version || latestVersion || fallbackVersion);
  }, [open, data, pending?.target_version, latestVersion, fallbackVersion]);

  const schedule = () => {
    const version = targetVersion.trim();
    if (!version || !support.supported || !targetCheck.ok) return;
    setAction({
      action: "agent:upgrade",
      targets: [agentId, version],
      resource: restCredentialResource("POST", "/api/admin/agent-upgrades"),
      title: t("agent_upgrade.confirm_title"),
      execute: async (token, signal) => {
        setBusy(true);
        try {
          const response = await fetch("/api/admin/agent-upgrades", {
            method: "POST",
            credentials: "same-origin",
            signal,
            headers: {
              "Content-Type": "application/json",
              ...(token ? { [credentialHeader]: token } : {}),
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
          await load(true);
        } finally {
          setBusy(false);
        }
      },
    });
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
    <>
      <Dialog.Root open={open} onOpenChange={setOpen}>
        <Dialog.Trigger>
          <IconButton variant="ghost" title={t("agent_upgrade.title")}>
            <ArrowUpCircle size="18" />
          </IconButton>
        </Dialog.Trigger>
        <Dialog.Content maxWidth="520px">
          <Dialog.Title>{t("agent_upgrade.title")} · {agentName}</Dialog.Title>
          <Dialog.Description>
            {t("agent_upgrade.description")}
          </Dialog.Description>
          <Flex direction="column" gap="3" mt="4">
            <Flex align="center" gap="2" wrap="wrap">
              <Text size="2" color="gray">{t("agent_upgrade.current_version")}:</Text>
              <Badge variant="soft">{currentVersion || "unknown"}</Badge>
              {latestVersion && (
                <>
                  <Text size="2" color="gray">{t("agent_upgrade.latest_version")}:</Text>
                  <Badge color="green" variant="soft">{latestVersion}</Badge>
                </>
              )}
            </Flex>
            {!support.supported && (
              <Callout.Root color="red" size="1">
                <Callout.Text>{unsupportedLabel(support.reason, t)}</Callout.Text>
              </Callout.Root>
            )}
            {(latestSource === "fallback" || latestSource === "unavailable") && (
              <Callout.Root color="amber" size="1">
                <Callout.Text>
                  {t("agent_upgrade.github_unavailable")}
                  {fallbackVersion ? (
                    <Button
                      size="1"
                      variant="soft"
                      className="ml-2"
                      onClick={() => setTargetVersion(fallbackVersion)}
                    >
                      {t("agent_upgrade.use_fallback", { version: fallbackVersion })}
                    </Button>
                  ) : null}
                </Callout.Text>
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
            {support.supported && targetVersion.trim() && targetCheck.ok && targetCheck.note === "snapshot_to_snapshot" && (
              <Callout.Root color="blue" size="1">
                <Callout.Text>{t("agent_upgrade.target_snapshot_note")}</Callout.Text>
              </Callout.Root>
            )}
            <label className="block space-y-1">
              <Text as="span" size="2" weight="medium">{t("agent_upgrade.target_version")}</Text>
              <TextField.Root
                value={targetVersion}
                placeholder={latestVersion || fallbackVersion || "1.2.101"}
                disabled={loading || busy || !support.supported}
                onChange={(event) => setTargetVersion(event.target.value)}
              />
            </label>
            <Callout.Root size="1" color="gray">
              <Callout.Text>
                {t("agent_upgrade.manual_hint")}
                <code className="block mt-1 text-xs break-all">
                  sudo komari-host sync-panel-upgrade --manifest /etc/komari/services/&lt;service&gt;.json
                </code>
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
              <Button disabled={busy || loading || !support.supported || !targetVersion.trim() || !targetCheck.ok} onClick={schedule}>
                {t("agent_upgrade.schedule")}
              </Button>
            </Flex>
          </Flex>
        </Dialog.Content>
      </Dialog.Root>
      <SensitiveActionDialog request={action} onClose={() => setAction(null)} />
    </>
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
  const [busy, setBusy] = React.useState(false);
  const [targetVersion, setTargetVersion] = React.useState("");
  const [action, setAction] = React.useState<SensitiveAction | null>(null);
  const { loading, data, load } = useUpgradePanelState(open);

  const classified = React.useMemo(
    () => nodes.map((node) => ({ node, support: classifyAgentUpgradeSupport(node) })),
    [nodes],
  );
  const eligible = classified.filter((entry) => entry.support.supported).map((entry) => entry.node);
  const skipped = classified.filter(
    (entry): entry is { node: UpgradeCandidateNode; support: { supported: false; reason: UpgradeUnsupportedReason } } =>
      !entry.support.supported,
  );
  const targetChecks = React.useMemo(
    () =>
      eligible.map((node) => ({
        node,
        check: classifyAgentUpgradeTarget(node.version, targetVersion),
      })),
    [eligible, targetVersion],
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
      eligible
        .map((node) => {
          const pending = data?.intents?.find((item) => item.agent_id === node.uuid) ?? null;
          const status = matchingUpgradeStatus(pending, data?.statuses?.[node.uuid] ?? null);
          return pending || status ? { node, pending, status } : null;
        })
        .filter((entry): entry is { node: UpgradeCandidateNode; pending: UpgradeIntent | null; status: UpgradeStatus | null } => entry !== null),
    [eligible, data],
  );
  const latestVersion = data?.latest_version ?? "";
  const latestSource = data?.latest_source ?? "";
  const fallbackVersion = data?.fallback_version ?? "";

  React.useEffect(() => {
    if (!open || !data) return;
    setTargetVersion((current) => current || latestVersion || fallbackVersion);
  }, [open, data, latestVersion, fallbackVersion]);

  const scheduleBatch = () => {
    const version = targetVersion.trim();
    if (!version || compatible.length === 0) return;
    const ids = compatible.map((node) => node.uuid);
    setAction({
      action: "agent:upgrade",
      targets: [...ids, version],
      resource: restCredentialResource("POST", "/api/admin/agent-upgrades"),
      title: t("agent_upgrade.batch_confirm_title", { count: ids.length }),
      execute: async (token, signal) => {
        setBusy(true);
        try {
          const response = await fetch("/api/admin/agent-upgrades", {
            method: "POST",
            credentials: "same-origin",
            signal,
            headers: {
              "Content-Type": "application/json",
              ...(token ? { [credentialHeader]: token } : {}),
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
          await load(true);
          onCompleted?.();
        } finally {
          setBusy(false);
        }
      },
    });
  };

  return (
    <>
      <Dialog.Root open={open} onOpenChange={setOpen}>
        <Dialog.Trigger>
          <Button variant="soft" disabled={nodes.length === 0}>
            <ArrowUpCircle size="16" />
            {t("agent_upgrade.batch_button", { count: nodes.length })}
          </Button>
        </Dialog.Trigger>
        <Dialog.Content maxWidth="540px">
          <Dialog.Title>{t("agent_upgrade.batch_title", { count: nodes.length })}</Dialog.Title>
          <Dialog.Description>
            {t("agent_upgrade.description")}
          </Dialog.Description>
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
              {latestVersion && (
                <>
                  <Text size="2" color="gray">{t("agent_upgrade.latest_version")}:</Text>
                  <Badge color="green" variant="soft">{latestVersion}</Badge>
                </>
              )}
            </Flex>
            {(latestSource === "fallback" || latestSource === "unavailable") && (
              <Callout.Root color="amber" size="1">
                <Callout.Text>
                  {t("agent_upgrade.github_unavailable")}
                  {fallbackVersion ? (
                    <Button
                      size="1"
                      variant="soft"
                      className="ml-2"
                      onClick={() => setTargetVersion(fallbackVersion)}
                    >
                      {t("agent_upgrade.use_fallback", { version: fallbackVersion })}
                    </Button>
                  ) : null}
                </Callout.Text>
              </Callout.Root>
            )}
            {skipped.length > 0 && (
              <Callout.Root color="amber" size="1">
                <Callout.Text>
                  <div className="space-y-1 text-xs">
                    {skipped.map(({ node, support }) => (
                      <div key={node.uuid}>
                        <strong>{node.name || node.uuid}</strong>: {unsupportedLabel(support.reason, t)}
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
                        ) : (
                          <Badge color="blue" variant="soft">
                            {t("agent_upgrade.phase_waiting")}
                          </Badge>
                        )}
                        <Text size="1" color="gray">
                          {status ? status.message || status.target_version : t("agent_upgrade.waiting_short")}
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
              <Text as="span" size="2" weight="medium">{t("agent_upgrade.target_version")}</Text>
              <TextField.Root
                value={targetVersion}
                placeholder={latestVersion || fallbackVersion || "1.2.101"}
                disabled={loading || busy || eligible.length === 0}
                onChange={(event) => setTargetVersion(event.target.value)}
              />
            </label>
            <Flex justify="end" gap="2" wrap="wrap">
              <Dialog.Close>
                <Button variant="soft" color="gray">{t("common.cancel")}</Button>
              </Dialog.Close>
              <Button disabled={busy || loading || compatible.length === 0 || !targetVersion.trim()} onClick={scheduleBatch}>
                {t("agent_upgrade.batch_submit", { count: compatible.length })}
              </Button>
            </Flex>
          </Flex>
        </Dialog.Content>
      </Dialog.Root>
      <SensitiveActionDialog request={action} onClose={() => setAction(null)} />
    </>
  );
}
