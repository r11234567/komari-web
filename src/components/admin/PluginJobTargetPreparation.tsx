import { useEffect, useState } from "react";
import { Button, Code, Flex, Select, Text, TextField } from "@radix-ui/themes";
import { Availability, type SandboxDiagnostic, type TaskDiagnostic, type PluginJobTarget } from "@komari/proto/komari/pluginjob/v1/pluginjob_pb";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { connectClients } from "@/api/connect/client";
import { quotePosixPath } from "@/utils/deploymentObservation";
import {
  buildPreparationCommands,
  describeTaskStatus,
  hasPreparationCommands,
  needsIPQA,
  needsMedia,
  needsSandbox,
  selectDiagnosticDetail,
} from "@/utils/pluginJobPreparation";

const unavailableTasks = (target: PluginJobTarget) => target.tasks.filter(task =>
  task.availability !== Availability.READY || !task.locallyApproved);

function TaskReason({ availability, diagnostic, sandboxDiagnostic, diagnosticDetail, sandboxDiagnosticDetail, missingExports }: {
  availability: Availability;
  diagnostic?: TaskDiagnostic;
  sandboxDiagnostic?: SandboxDiagnostic;
  diagnosticDetail?: string;
  sandboxDiagnosticDetail?: string;
  missingExports?: string[];
}) {
  const { t } = useTranslation();
  const { key, fallback } = describeTaskStatus(availability, diagnostic, sandboxDiagnostic);
  const label = key === "plugin.agent_targets.export_required"
    ? t(key, fallback, { names: missingExports?.join(", ") })
    : t(key, fallback);
  const detail = selectDiagnosticDetail(availability, diagnostic, diagnosticDetail, sandboxDiagnosticDetail);
  return <>{label}{detail ? ` (${detail})` : ""}</>;
}

export function PluginJobTargetStatus({ target }: { target: PluginJobTarget }) {
  const task = unavailableTasks(target)[0];
  return <TaskReason
    availability={task?.availability ?? target.availability}
    diagnostic={task?.diagnostic}
    sandboxDiagnostic={task?.sandboxDiagnostic || target.sandboxDiagnostic}
    diagnosticDetail={task?.diagnosticDetail}
    sandboxDiagnosticDetail={task?.sandboxDiagnosticDetail || target.sandboxDiagnosticDetail}
    missingExports={task?.missingExports}
  />;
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
  const hostSetup = tasks.some(task =>
    task.availability === Availability.HOST_SETUP_REQUIRED && needsSandbox(task, target.sandboxDiagnostic));
  const sandboxBlocked = tasks.some(task =>
    task.availability === Availability.SANDBOX_UNAVAILABLE && needsSandbox(task, target.sandboxDiagnostic));
  const media = tasks.some(needsMedia);
  const ipqa = tasks.some(needsIPQA);
  const commands = buildPreparationCommands(target, path, short, digest);

  return <>
    {manifest === undefined && <Text size="2" color="gray">{t("plugin.agent_targets.loading_installation", "Loading Agent installation details…")}</Text>}
    {manifest === null && <label>
      <Text size="2">{t("plugin.agent_targets.service_name", "Agent systemd service name")}</Text>
      <TextField.Root value={service} onChange={event => setService(event.target.value)} placeholder="komari-agent" />
    </label>}
    {hostSetup && <Text size="2">{t("plugin.agent_targets.setup_help")}</Text>}
    {sandboxBlocked && <Text size="2">{t("plugin.agent_targets.sandbox_help")}</Text>}
    {media && <Text size="2">{t("plugin.agent_targets.media_unlock_setup")}</Text>}
    {ipqa && <Text size="2">{t("plugin.agent_targets.ipqa_setup_help")}</Text>}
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
  const commandTargets = unavailable.filter(hasPreparationCommands);
  const target = commandTargets.find(node => node.agentId === commandAgent) ?? commandTargets[0];
  return <Flex direction="column" gap="3" mt="2">
    {unavailable.map(node => <Flex key={node.agentId} direction="column" gap="1">
      <Text size="2" weight="medium">
        {node.name || node.agentId}{node.selected ? ` (${t("plugin.agent_targets.paused", "Paused")})` : ""}
      </Text>
      {unavailableTasks(node).map(task => <Text size="1" color="gray" key={`${task.task}@${task.version}`}>
        {task.task} · <TaskReason
          availability={task.availability}
          diagnostic={task.diagnostic}
          sandboxDiagnostic={task.sandboxDiagnostic || node.sandboxDiagnostic}
          diagnosticDetail={task.diagnosticDetail}
          sandboxDiagnosticDetail={task.sandboxDiagnosticDetail || node.sandboxDiagnosticDetail}
          missingExports={task.missingExports}
        />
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
