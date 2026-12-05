import { useEffect, useState } from "react";
import { Badge, Button, Checkbox, Code, Dialog, Flex, ScrollArea, Select, Text, TextField } from "@radix-ui/themes";
import { Availability, type GetPluginJobTargetsResponse } from "@komari/proto/komari/pluginjob/v1/pluginjob_pb";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { connectClients } from "@/api/connect/client";
import SensitiveActionDialog, { type SensitiveAction } from "@/components/SensitiveActionDialog";
import { quotePosixPath } from "@/utils/deploymentObservation";

const needsSandboxSetup = (availability: Availability) =>
  availability === Availability.HOST_SETUP_REQUIRED || availability === Availability.SANDBOX_UNAVAILABLE;

const needsMediaUnlockSetup = (task: { task: string; availability: Availability }) =>
  task.task === "mediaUnlock.probe" && task.availability === Availability.TASK_UNSUPPORTED;

export function PluginJobTargets({ short }: { short: string }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [snapshot, setSnapshot] = useState<GetPluginJobTargetsResponse | null>(null);
  const [draft, setDraft] = useState<{ digest: string; agentIds: string[] }>();
  const [selected, setSelected] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [commandAgent, setCommandAgent] = useState("");
  const [manualServices, setManualServices] = useState<Record<string, string>>({});
  const [reportedManifest, setReportedManifest] = useState<{ agentId: string; path?: string }>();
  const [approval, setApproval] = useState<SensitiveAction | null>(null);

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    setLoading(true);
    setError("");
    void connectClients.pluginJob.getPluginJobTargets({ pluginId: short }, { signal: controller.signal })
      .then((response) => {
        if (controller.signal.aborted) return;
        setSnapshot(response);
        setSelected(response.targets.filter((target) => target.selected).map((target) => target.agentId));
      })
      .catch((cause: unknown) => {
        if (controller.signal.aborted) return;
        setSnapshot(null);
        setError(cause instanceof Error ? cause.message : String(cause));
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [open, short, refresh]);

  const digest = snapshot?.packageSha256;
  useEffect(() => {
    if (!open || !digest) return;
    const controller = new AbortController();
    void fetch(`/api/admin/plugin-target-draft/${encodeURIComponent(short)}?digest=${encodeURIComponent(digest)}`, {
      signal: controller.signal, cache: "no-store", redirect: "error",
    }).then(async response => {
      if (!response.ok) return;
      const { agentIds } = await response.json() as { agentIds?: string[] };
      if (!controller.signal.aborted) setDraft({ digest, agentIds: agentIds ?? [] });
    }).catch(() => {});
    return () => controller.abort();
  }, [open, short, digest, refresh]);

  const previous = snapshot?.targets.filter((target) => target.selected).map((target) => target.agentId) ?? [];
  const previousVersionTargets = draft?.digest === digest
    ? snapshot?.targets.filter(target => draft?.agentIds.includes(target.agentId)).map(target => target.agentId) ?? []
    : [];
  const changed = selected.length !== previous.length || selected.some((id) => !previous.includes(id));
  const commandTargets = snapshot?.targets.filter(target => selected.includes(target.agentId) &&
    (needsSandboxSetup(target.availability) || target.tasks.some(task =>
      needsSandboxSetup(task.availability) || needsMediaUnlockSetup(task) ||
      task.availability === Availability.READY && !task.locallyApproved))) ?? [];
  const target = commandTargets.find(target => target.agentId === commandAgent) ?? commandTargets[0];
  const targetId = target?.agentId;
  useEffect(() => {
    if (!open || !targetId) return;
    const controller = new AbortController();
    void connectClients.deployment.getDeployment({ agentId: targetId }, { signal: controller.signal, timeoutMs: 8_000 })
      .then(({ installation }) => {
        if (controller.signal.aborted) return;
        const path = installation?.initSystem === "systemd" ? installation.serviceManifest : undefined;
        const validPath = path && path.startsWith("/") && !path.startsWith("//") &&
          path.length <= 512 && !path.split("/").some(part => part === "." || part === "..");
        setReportedManifest({ agentId: targetId, path: validPath ? quotePosixPath(path) : undefined });
      })
      .catch(() => {
        if (!controller.signal.aborted) setReportedManifest({ agentId: targetId });
      });
    return () => controller.abort();
  }, [open, targetId]);
  const observed = reportedManifest?.agentId === targetId ? reportedManifest : undefined;
  const service = targetId ? manualServices[targetId] ?? "" : "";
  const validService = /^(?!-)[A-Za-z0-9_.-]{1,128}$/.test(service) && service !== "." && service !== "..";
  const manifest = observed?.path ?? (validService ? `/etc/komari/services/${service}.json` : undefined);
  const needsSetup = target && (needsSandboxSetup(target.availability) ||
    target.tasks.some(task => needsSandboxSetup(task.availability)));
  const needsMediaSetup = target?.tasks.some(needsMediaUnlockSetup);
  const setupCommands = !manifest ? [] : [
    ...(needsSetup ? [{ task: "setup-plugin-sandbox", command: `sudo komari-host setup-plugin-sandbox --manifest ${manifest}` }] : []),
    ...(needsMediaSetup ? [{ task: "install-media-unlock", command: `sudo komari-host install-media-unlock --manifest ${manifest}` }] : []),
  ];
  const commands = snapshot && target && manifest && /^[a-f0-9]{64}$/.test(snapshot.packageSha256) && /^[A-Za-z0-9_-]{1,64}$/.test(short)
    ? target.tasks.filter(task => task.availability === Availability.READY && !task.locallyApproved &&
      /^[A-Za-z0-9_.-]{1,96}$/.test(task.task) && task.version > 0).map(task => ({
      task: `${task.task}@${task.version}`,
      command: `sudo komari-host authorize-plugin-job --manifest ${manifest} --plugin ${short} --sha256 ${snapshot.packageSha256} --task ${task.task} --version ${task.version}`,
    }))
    : [];
  const batchCommand = commands.length > 1 && snapshot && manifest
    ? `sudo komari-host authorize-plugin-job --manifest ${manifest} --plugin ${short} --sha256 ${snapshot.packageSha256} ${commands.map(({ task }) => `--task-ref ${task}`).join(" ")}`
    : undefined;

  const taskStatus = (availability: Availability, approved: boolean) => {
    switch (availability) {
      case Availability.READY:
        return approved
          ? t("plugin.agent_targets.approved", "Locally approved")
          : t("plugin.agent_targets.approval_required", "Local approval required");
      case Availability.ROOT_REQUIRED:
        return t("plugin.agent_targets.root_required", "Linux root required");
      case Availability.HOST_SETUP_REQUIRED:
        return t("plugin.agent_targets.host_setup_required", "Host setup required");
      case Availability.SANDBOX_UNAVAILABLE:
        return t("plugin.agent_targets.sandbox_unavailable", "Sandbox unavailable");
      case Availability.TASK_UNSUPPORTED:
        return t("plugin.agent_targets.task_unsupported", "Task unsupported by this Agent");
      default:
        return t("plugin.agent_targets.offline", "Offline or unsupported");
    }
  };

  const save = async () => {
    if (!snapshot || !changed) return;
    const agentIds = [...selected].sort();
    const execute = async (signal: AbortSignal, authorizationToken?: string) => {
      await connectClients.pluginJob.setPluginJobTargets({
        pluginId: short,
        packageSha256: snapshot.packageSha256,
        agentIds,
        expectedRevision: snapshot.revision,
        twoFactor: authorizationToken ? { authorizationToken } : undefined,
      }, { signal });
      setRefresh((current) => current + 1);
    };
    if (agentIds.some((id) => !previous.includes(id))) {
      setApproval({
        action: "plugin-job:set-targets",
        targets: [short, snapshot.packageSha256, String(snapshot.revision), ...agentIds],
        title: t("plugin.agent_targets.title", "Plugin Agent targets"),
        execute: (token, signal) => execute(signal, token),
      });
      return;
    }
    setLoading(true);
    setError("");
    try {
      await execute(AbortSignal.timeout(15000));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
      setLoading(false);
    }
  };

  return <>
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Trigger>
        <Button variant="soft">{t("plugin.agent_targets.button", "Agent targets")}</Button>
      </Dialog.Trigger>
      <Dialog.Content maxWidth="600px">
        <Dialog.Title>{t("plugin.agent_targets.title", "Plugin Agent targets")}</Dialog.Title>
        <Dialog.Description size="2">
          {t("plugin.agent_targets.description", "Select each Agent this plugin may use. Each Agent also requires local approval for this package and an active sandbox.")}
        </Dialog.Description>
        <Flex direction="column" gap="3" mt="4">
          {error && <Text color="red" size="2" role="alert">{error}</Text>}
          {snapshot && <>
            <Text size="1" color="gray" style={{ overflowWrap: "anywhere" }}>
              SHA-256 {snapshot.packageSha256}
            </Text>
            {previous.length === 0 && previousVersionTargets.length > 0 && <Button size="1" variant="soft"
              disabled={loading || !!approval}
              onClick={() => setSelected(previousVersionTargets)}>
              {t("plugin.agent_targets.reuse_previous_selection", "Reuse the previous package’s node selection")}
            </Button>}
            <ScrollArea type="auto" style={{ maxHeight: "min(48vh, 380px)" }}>
              <Flex direction="column" gap="2" py="1" pr="3">
                {snapshot.targets.map((target) => {
                  const checked = selected.includes(target.agentId);
                  return <Flex asChild key={target.agentId} justify="between" align="start" gap="2">
                    <label>
                      <Flex gap="2" align="start">
                        <Checkbox checked={checked} disabled={loading || !!approval || (!checked && selected.length >= 128)}
                          onCheckedChange={(value) => setSelected((current) => value === true
                            ? [...current, target.agentId]
                            : current.filter((id) => id !== target.agentId))} />
                        <Flex direction="column" gap="1">
                          <Text size="2" weight="medium">{target.name || target.agentId}</Text>
                          {target.name && <Text size="1" color="gray">{target.agentId}</Text>}
                        </Flex>
                      </Flex>
                      <Flex direction="column" gap="1" align="end">
                        {target.tasks.length > 0 ? target.tasks.map((task) => (
                          <Flex key={`${task.task}@${task.version}`} align="center" gap="1" wrap="wrap" justify="end">
                            <Text size="1" color="gray">{task.task} · v{task.version}</Text>
                            <Badge variant="soft" color={task.locallyApproved ? "green" : "gray"}>
                              {taskStatus(task.availability, task.locallyApproved)}
                            </Badge>
                          </Flex>
                        )) : (
                          <Badge variant="soft" color={target.locallyApproved ? "green" : "gray"}>
                            {taskStatus(target.availability, target.locallyApproved)}
                          </Badge>
                        )}
                      </Flex>
                    </label>
                  </Flex>;
                })}
                {snapshot.targets.length === 0 && <Text size="2" color="gray">{t("plugin.agent_targets.empty", "No Agents are registered.")}</Text>}
              </Flex>
            </ScrollArea>
            {target && <Flex direction="column" gap="2">
              <Text size="2">{t("plugin.agent_targets.command_help")}</Text>
              <Select.Root value={target.agentId} onValueChange={setCommandAgent}>
                <Select.Trigger aria-label={t("plugin.agent_targets.command_agent", "Agent for these commands")} />
                <Select.Content>
                  {commandTargets.map(node => <Select.Item key={node.agentId} value={node.agentId}>
                    {node.name ? `${node.name} · ${node.agentId}` : node.agentId}
                  </Select.Item>)}
                </Select.Content>
              </Select.Root>
              {!observed && <Text size="2" color="gray">{t("plugin.agent_targets.loading_installation", "Loading Agent installation details…")}</Text>}
              {observed && !observed.path && <label>
                <Text size="2">{t("plugin.agent_targets.service_name", "Agent systemd service name")}</Text>
                <TextField.Root value={service} onChange={event => setManualServices(current => ({
                  ...current, [target.agentId]: event.target.value,
                }))} placeholder="komari-agent" />
              </label>}
              {needsSetup && <Text size="2">{t("plugin.agent_targets.setup_help", "Verify the Rescue helper installation on the node, then run the sandbox setup command over SSH.")}</Text>}
              {needsMediaSetup && <Text size="2">{t("plugin.agent_targets.media_unlock_setup", "Use an updated Agent and komari-host. Install the verified probe and check that Bubblewrap supports --ro-bind-fd. Add --preset ai to initialize a missing AI destination policy. On 32-bit ARM, add --arm 5, 6 or 7 for the node CPU.")}</Text>}
              {batchCommand && <details>
                <summary>{t("plugin.agent_targets.batch_command", "Authorize these tasks in one SSH session with the updated komari-host")}</summary>
                <Code size="1" style={{ overflowWrap: "anywhere", userSelect: "all" }}>{batchCommand}</Code>
                <Button size="1" variant="soft" onClick={() => void navigator.clipboard.writeText(batchCommand)
                  .then(() => toast.success(t("rescue.copied")))
                  .catch(() => toast.error(t("plugin.agent_targets.copy_failed")))}>{t("common.copy")}</Button>
              </details>}
              {[...setupCommands, ...commands].map(({ task, command }) => <Flex direction="column" align="start" gap="1" key={task}>
                <Code size="1" style={{ overflowWrap: "anywhere", userSelect: "all" }}>{command}</Code>
                <Button size="1" variant="soft" aria-label={`${t("common.copy")} ${task}`} onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(command);
                    toast.success(t("rescue.copied"));
                  } catch {
                    toast.error(t("plugin.agent_targets.copy_failed"));
                  }
                }}>{t("common.copy")}</Button>
              </Flex>)}
            </Flex>}
          </>}
          <Flex justify="between" gap="2" wrap="wrap">
            <Button variant="ghost" disabled={loading || !!approval} onClick={() => setRefresh((current) => current + 1)}>{t("common.refresh")}</Button>
            <Flex gap="2">
              <Dialog.Close><Button variant="soft" color="gray">{t("common.cancel")}</Button></Dialog.Close>
              <Button loading={loading} disabled={!snapshot || !changed || !!approval} onClick={() => void save()}>{t("common.save")}</Button>
            </Flex>
          </Flex>
        </Flex>
      </Dialog.Content>
    </Dialog.Root>
    <SensitiveActionDialog request={approval} onClose={() => setApproval(null)} />
  </>;
}
