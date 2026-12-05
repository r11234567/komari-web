import { useEffect, useState } from "react";
import { Button, Code, Flex, Select, Text, TextField } from "@radix-ui/themes";
import { Availability, type PluginJobTarget, type PluginJobTaskStatus } from "@komari/proto/komari/pluginjob/v1/pluginjob_pb";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { connectClients } from "@/api/connect/client";
import { quotePosixPath } from "@/utils/deploymentObservation";

const needsSandbox = (task: PluginJobTaskStatus) =>
  task.availability === Availability.HOST_SETUP_REQUIRED || task.availability === Availability.SANDBOX_UNAVAILABLE;
const needsMedia = (task: PluginJobTaskStatus) =>
  task.task === "mediaUnlock.probe" && task.availability === Availability.TASK_UNSUPPORTED;
const needsApproval = (task: PluginJobTaskStatus) => task.availability === Availability.READY && !task.locallyApproved;
const unavailableTasks = (target: PluginJobTarget) => target.tasks.filter(task =>
  task.availability !== Availability.READY || !task.locallyApproved);

function TaskReason({ availability, missingExports }: { availability: Availability; missingExports?: string[] }) {
  const { t } = useTranslation();
  switch (availability) {
    case Availability.READY: return t("plugin.agent_targets.approval_required", "Local approval required");
    case Availability.ROOT_REQUIRED: return t("plugin.agent_targets.root_required", "Linux root required");
    case Availability.HOST_SETUP_REQUIRED: return t("plugin.agent_targets.host_setup_required", "Host setup required");
    case Availability.SANDBOX_UNAVAILABLE: return t("plugin.agent_targets.sandbox_unavailable", "Sandbox unavailable");
    case Availability.PROBES_DISABLED: return t("plugin.agent_targets.probes_disabled", 'Set "enable_plugin_probes": true in the Linux Agent configuration.');
    case Availability.PANEL_KEY_REQUIRED: return t("plugin.agent_targets.panel_key_required", "Use the normal Agent enrollment flow to pin the panel’s ML-DSA-65 key.");
    case Availability.EXPORT_REQUIRED: return t("plugin.agent_targets.export_required", 'Check these names in "plugin_exports" and ensure Agent can read the directories: {{names}}.', { names: missingExports?.join(", ") });
    case Availability.TASK_UNSUPPORTED: return t("plugin.agent_targets.task_unsupported", "Task unsupported by this Agent");
    default: return t("plugin.agent_targets.offline", "Offline or unsupported");
  }
}

export function PluginJobTargetStatus({ target }: { target: PluginJobTarget }) {
  const task = unavailableTasks(target)[0];
  return <TaskReason availability={task?.availability ?? target.availability} missingExports={task?.missingExports} />;
}

function PreparationCommands({ target, short, digest }: { target: PluginJobTarget; short: string; digest: string }) {
  const { t } = useTranslation();
  const [manifest, setManifest] = useState<string | null>();
  const [service, setService] = useState("");
  const { agentId, tasks } = target;
  useEffect(() => {
    const controller = new AbortController();
    void connectClients.deployment.getDeployment({ agentId }, { signal: controller.signal, timeoutMs: 8000 })
      .then(({ installation }) => {
        if (controller.signal.aborted) return;
        const path = installation?.initSystem === "systemd" ? installation.serviceManifest : "";
        const validPath = path?.startsWith("/") && !path.startsWith("//") && path.length <= 512 &&
          !path.split("/").some(part => part === "." || part === "..") && !/[\r\n\0]/.test(path);
        setManifest(validPath ? quotePosixPath(path) : null);
      })
      .catch(() => { if (!controller.signal.aborted) setManifest(null); });
    return () => controller.abort();
  }, [agentId]);

  const validService = /^(?!-)[A-Za-z0-9_.-]{1,128}$/.test(service) && service !== "." && service !== "..";
  const path = manifest ?? (validService ? `/etc/komari/services/${service}.json` : undefined);
  const setup = tasks.some(needsSandbox);
  const media = tasks.some(needsMedia);
  const taskRefs = tasks.filter(task => needsApproval(task) && /^[A-Za-z0-9_.-]{1,96}$/.test(task.task) && task.version > 0);
  const commands: { key: string; command: string }[] = [];
  if (path) {
    if (setup) commands.push({ key: "setup-plugin-sandbox", command: `sudo komari-host setup-plugin-sandbox --manifest ${path}` });
    if (media) commands.push({ key: "install-media-unlock", command: `sudo komari-host install-media-unlock --manifest ${path}` });
    if (taskRefs.length > 0 && /^[a-f0-9]{64}$/.test(digest) && /^[A-Za-z0-9_-]{1,64}$/.test(short)) {
      const base = `sudo komari-host authorize-plugin-job --manifest ${path} --plugin ${short} --sha256 ${digest}`;
      const scopes = taskRefs.length === 1
        ? `--task ${taskRefs[0].task} --version ${taskRefs[0].version}`
        : taskRefs.map(task => `--task-ref ${task.task}@${task.version}`).join(" ");
      commands.push({ key: "authorize-plugin-job", command: `${base} ${scopes}` });
    }
  }

  return <>
    {manifest === undefined && <Text size="2" color="gray">{t("plugin.agent_targets.loading_installation", "Loading Agent installation details…")}</Text>}
    {manifest === null && <label>
      <Text size="2">{t("plugin.agent_targets.service_name", "Agent systemd service name")}</Text>
      <TextField.Root value={service} onChange={event => setService(event.target.value)} placeholder="komari-agent" />
    </label>}
    {setup && <Text size="2">{t("plugin.agent_targets.setup_help")}</Text>}
    {media && <Text size="2">{t("plugin.agent_targets.media_unlock_setup")}</Text>}
    {commands.map(({ key, command }) => <Flex direction="column" align="start" gap="1" key={key}>
      <Code size="1" style={{ overflowWrap: "anywhere", userSelect: "all" }}>{command}</Code>
      <Button size="1" variant="soft" aria-label={`${t("common.copy")} ${key}`} onClick={async () => {
        try {
          await navigator.clipboard.writeText(command);
          toast.success(t("rescue.copied"));
        } catch {
          toast.error(t("plugin.agent_targets.copy_failed"));
        }
      }}>{t("common.copy")}</Button>
    </Flex>)}
  </>;
}

export default function PluginJobTargetPreparation({ unavailable, short, digest }: {
  unavailable: PluginJobTarget[]; short: string; digest: string;
}) {
  const { t } = useTranslation();
  const [commandAgent, setCommandAgent] = useState("");
  const commandTargets = unavailable.filter(node => node.tasks.some(task => needsSandbox(task) || needsMedia(task) || needsApproval(task)));
  const target = commandTargets.find(node => node.agentId === commandAgent) ?? commandTargets[0];
  return <Flex direction="column" gap="3" mt="2">
    {unavailable.map(node => <Flex key={node.agentId} direction="column" gap="1">
      <Text size="2" weight="medium">{node.name || node.agentId}</Text>
      {unavailableTasks(node).map(task => <Text size="1" color="gray" key={`${task.task}@${task.version}`}>
        {task.task} · <TaskReason availability={task.availability} missingExports={task.missingExports} />
      </Text>)}
      {node.tasks.length === 0 && <Text size="1" color="gray"><PluginJobTargetStatus target={node} /></Text>}
    </Flex>)}
    {target && <>
      <Text size="2">{t("plugin.agent_targets.command_help")}</Text>
      <Select.Root value={target.agentId} onValueChange={setCommandAgent}>
        <Select.Trigger aria-label={t("plugin.agent_targets.command_agent", "Agent for these commands")} />
        <Select.Content>
          {commandTargets.map(node => <Select.Item key={node.agentId} value={node.agentId}>{node.name || node.agentId}</Select.Item>)}
        </Select.Content>
      </Select.Root>
      <PreparationCommands key={target.agentId} target={target} short={short} digest={digest} />
    </>}
  </Flex>;
}
