import { useEffect, useState } from "react";
import { Code, ConnectError } from "@connectrpc/connect";
import { Badge, Button, Dialog, Flex, ScrollArea, Text } from "@radix-ui/themes";
import { Availability, type GetPluginJobTargetsResponse, type PluginJobTarget } from "@komari/proto/komari/pluginjob/v1/pluginjob_pb";
import { useTranslation } from "react-i18next";
import { connectClients } from "@/api/connect/client";
import SensitiveActionDialog, { type SensitiveAction } from "@/components/SensitiveActionDialog";

const isReady = (target: PluginJobTarget) =>
  target.tasks.length > 0 && target.tasks.every(task => task.availability === Availability.READY && task.locallyApproved);

export function PluginJobTargets({ short }: { short: string }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [snapshot, setSnapshot] = useState<GetPluginJobTargetsResponse | null>(null);
  const [readError, setReadError] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [revision, setRevision] = useState(0);
  const [approval, setApproval] = useState<SensitiveAction | null>(null);

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    const { signal } = controller;
    let timer: number | undefined;
    let fallback = false;
    const accept = (response: GetPluginJobTargetsResponse) => {
      if (signal.aborted) return;
      setSnapshot(response);
      setReadError("");
      setLoading(false);
    };
    const read = async () => {
      let retryMs = 1000;
      try {
        if (fallback) {
          retryMs = 2500;
          accept(await connectClients.pluginJob.getPluginJobTargets({ pluginId: short }, { signal, timeoutMs: 8000 }));
        } else {
          const stream = connectClients.pluginJob.watchPluginJobTargets({ pluginId: short }, { signal, timeoutMs: 125_000 });
          for await (const { snapshot } of stream) {
            if (snapshot) accept(snapshot);
          }
        }
      } catch (cause) {
        if (signal.aborted) return;
        const code = ConnectError.from(cause).code;
        if (!fallback && code === Code.Unimplemented) {
          fallback = true;
          retryMs = 0;
        } else if (fallback || code !== Code.DeadlineExceeded) {
          setSnapshot(null);
          setReadError(cause instanceof Error ? cause.message : String(cause));
          setLoading(false);
        }
      }
      if (!signal.aborted) timer = window.setTimeout(() => void read(), retryMs);
    };
    setLoading(true);
    void read();
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [open, short, revision]);

  const enabled = snapshot?.targets.filter(target => target.selected) ?? [];
  const eligible = snapshot?.targets.filter(target => !target.selected && isReady(target)) ?? [];

  const taskReason = (availability: Availability) => {
    switch (availability) {
      case Availability.READY: return t("plugin.agent_targets.approval_required", "Local approval required");
      case Availability.ROOT_REQUIRED: return t("plugin.agent_targets.root_required", "Linux root required");
      case Availability.HOST_SETUP_REQUIRED: return t("plugin.agent_targets.host_setup_required", "Host setup required");
      case Availability.SANDBOX_UNAVAILABLE: return t("plugin.agent_targets.sandbox_unavailable", "Sandbox unavailable");
      case Availability.TASK_UNSUPPORTED: return t("plugin.agent_targets.task_unsupported", "Task unsupported by this Agent");
      default: return t("plugin.agent_targets.offline", "Offline or unsupported");
    }
  };

  const update = async (node: PluginJobTarget, enable: boolean) => {
    if (!snapshot || saving) return;
    setError("");
    const agentIds = [...enabled.map(target => target.agentId).filter(id => id !== node.agentId)];
    if (enable) agentIds.push(node.agentId);
    agentIds.sort();
    const execute = async (signal: AbortSignal, authorizationToken?: string) => {
      try {
        await connectClients.pluginJob.setPluginJobTargets({
          pluginId: short,
          packageSha256: snapshot.packageSha256,
          agentIds,
          expectedRevision: snapshot.revision,
          twoFactor: authorizationToken ? { authorizationToken } : undefined,
        }, { signal, timeoutMs: 15000 });
      } finally {
        setRevision(current => current + 1);
      }
    };
    if (enable) {
      setApproval({
        action: "plugin-job:set-targets",
        targets: [short, snapshot.packageSha256, String(snapshot.revision), ...agentIds],
        title: t("plugin.agent_targets.enable_node", "Enable node"),
        execute: (token, signal) => execute(signal, token),
      });
      return;
    }
    setSaving(true);
    try {
      await execute(AbortSignal.timeout(15000));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setSaving(false);
    }
  };

  return <>
    <Dialog.Root open={open} onOpenChange={(next) => {
      if (next) {
        setSnapshot(null);
        setLoading(true);
        setError("");
        setReadError("");
      }
      setOpen(next);
    }}>
      <Dialog.Trigger>
        <Button variant="soft">{t("plugin.agent_targets.button", "Agent targets")}</Button>
      </Dialog.Trigger>
      <Dialog.Content maxWidth="600px">
        <Dialog.Title>{t("plugin.agent_targets.title", "Plugin Agent targets")}</Dialog.Title>
        <Dialog.Description size="2">
          {t("plugin.agent_targets.description", "Enable one eligible node at a time. Enabled nodes pause when a required capability is lost.")}
        </Dialog.Description>
        <Flex direction="column" gap="3" mt="4">
          {(error || readError) && <Text color="red" size="2" role="alert">{error || readError}</Text>}
          {snapshot && <ScrollArea type="auto" style={{ maxHeight: "min(48vh, 380px)" }}>
            <Flex direction="column" gap="3" py="1" pr="3">
              <Text as="div" size="2" weight="bold">{t("plugin.agent_targets.eligible_nodes", "Available nodes")}</Text>
              {eligible.length === 0 && <Text size="2" color="gray">{t("plugin.agent_targets.empty", "No eligible nodes to enable.")}</Text>}
              {eligible.map(node => <Flex key={node.agentId} align="center" justify="between" gap="2">
                <Text size="2">{node.name || node.agentId}</Text>
                <Button size="1" variant="soft" disabled={loading || saving || !!approval}
                  onClick={() => void update(node, true)}>{t("plugin.agent_targets.enable_node", "Enable node")}</Button>
              </Flex>)}
              <Text as="div" size="2" weight="bold">{t("plugin.agent_targets.enabled_nodes", "Enabled nodes")}</Text>
              {enabled.length === 0 && <Text size="2" color="gray">{t("plugin.agent_targets.none_enabled", "No nodes enabled.")}</Text>}
              {enabled.map(node => {
                const ready = isReady(node);
                const blocked = node.tasks.find(task => task.availability !== Availability.READY || !task.locallyApproved);
                return <Flex key={node.agentId} align="center" justify="between" gap="2">
                  <Flex direction="column" gap="1">
                    <Text size="2">{node.name || node.agentId}</Text>
                    {ready
                      ? <Badge color="green">{t("plugin.agent_targets.active", "Active")}</Badge>
                      : <Text size="1" color="gray">{t("plugin.agent_targets.paused", "Paused")} · {taskReason(blocked?.availability ?? node.availability)}</Text>}
                  </Flex>
                  <Button size="1" variant="soft" color="gray" disabled={loading || saving || !!approval}
                    onClick={() => void update(node, false)}>{t("plugin.agent_targets.disable_node", "Disable node")}</Button>
                </Flex>;
              })}
            </Flex>
          </ScrollArea>}
          <Flex justify="between" gap="2">
            <Button variant="ghost" loading={loading} disabled={saving || !!approval} onClick={() => {
              setError("");
              setRevision(current => current + 1);
            }}>{t("common.refresh")}</Button>
            <Dialog.Close><Button variant="soft" color="gray">{t("common.close", "Close")}</Button></Dialog.Close>
          </Flex>
        </Flex>
      </Dialog.Content>
    </Dialog.Root>
    <SensitiveActionDialog request={approval} onClose={() => setApproval(null)} />
  </>;
}
