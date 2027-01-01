import { useEffect, useState } from "react";
import { Badge, Button, Callout, Card, Code, Flex, Text, TextField } from "@radix-ui/themes";
import { Availability, type SandboxDiagnostic, type TaskDiagnostic, type PluginJobTarget } from "@komari/proto/komari/pluginjob/v1/pluginjob_pb";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { writeClipboardText } from "@/utils/clipboard";
import { connectClients } from "@/api/connect/client";
import { quotePosixPath } from "@/utils/deploymentObservation";
import {
  buildOneShotPrepareCommand,
  buildPreparationCommands,
  describeTaskStatus,
  hasPreparationCommands,
  needsEgressApproval,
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

function CopyableCommand({ label, command }: { label: string; command: string }) {
  const { t } = useTranslation();
  return <Flex direction="column" align="start" gap="1">
    <Code size="1" style={{ overflowWrap: "anywhere", userSelect: "all" }}>{command}</Code>
    <Button size="1" variant="soft" aria-label={`${t("common.copy")} ${label}`} onClick={async () => {
      try {
        const result = await writeClipboardText(command);
        if (result.confirmed) toast.success(t("rescue.copied"));
        else toast.info(t("admin.nodeTable.addDialog.copyUnconfirmed"));
      } catch {
        toast.error(t("plugin.agent_targets.copy_failed"));
      }
    }}>{t("common.copy")}</Button>
  </Flex>;
}

function NodePreparationCommands({ target, short, digest }: { target: PluginJobTarget; short: string; digest: string }) {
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
  const egress = tasks.some(task => needsEgressApproval(task, target.sandboxEgressDenied));
  const hostExec = tasks.some(task => task.task === "host.exec" && !task.locallyApproved);
  const oneShot = buildOneShotPrepareCommand(target, path, short, digest);
  const commands = buildPreparationCommands(target, path, short, digest);

  return <Flex direction="column" gap="2" mt="2">
    {manifest === undefined && <Text size="1" color="gray">{t("plugin.agent_targets.loading_installation", "Loading Agent installation details…")}</Text>}
    {manifest === null && <label>
      <Text size="1">{t("plugin.agent_targets.service_name", "Agent systemd service name")}</Text>
      <TextField.Root size="1" value={service} onChange={event => setService(event.target.value)} placeholder="komari-agent" />
    </label>}
    {hostSetup && <Text size="1">{t("plugin.agent_targets.setup_help")}</Text>}
    {sandboxBlocked && <Text size="1">{t("plugin.agent_targets.sandbox_help")}</Text>}
    {egress && <Text size="1">{t("plugin.agent_targets.egress_setup_help", "Run this once per node over SSH to allow sandboxed outbound requests across all Tier 1 plugins and upgrades.")}</Text>}
    {hostExec && <Callout.Root color="red" size="1">
      <Callout.Text>{t("plugin.agent_targets.host_exec_warning", "HIGH RISK: host.exec executes unsandboxed commands directly on the node and requires exact SHA-256 root authorization.")}</Callout.Text>
    </Callout.Root>}
    {media && <Text size="1">{t("plugin.agent_targets.media_unlock_setup")}</Text>}
    {ipqa && <Text size="1">{t("plugin.agent_targets.ipqa_setup_help")}</Text>}
    {oneShot && <Flex direction="column" gap="1">
      <Text size="1" weight="medium">{t("plugin.agent_targets.one_shot_command", "One-shot setup and authorization command (SSH)")}</Text>
      <CopyableCommand label={`prepare-plugin-${target.agentId}`} command={oneShot} />
    </Flex>}
    {commands.length > 0 && (oneShot ? <details>
      <summary><Text size="1" color="gray">{t("plugin.agent_targets.step_commands", "Or run step-by-step commands")}</Text></summary>
      <Flex direction="column" gap="2" mt="1">
        {commands.map(({ key, command }) => <CopyableCommand key={key} label={key} command={command} />)}
      </Flex>
    </details> : <Flex direction="column" gap="2">
      {commands.map(({ key, command }) => <CopyableCommand key={key} label={key} command={command} />)}
    </Flex>)}
  </Flex>;
}

export default function PluginJobTargetPreparation({ unavailable, short, digest, focusedAgentId }: {
  unavailable: PluginJobTarget[]; short: string; digest: string; focusedAgentId?: string;
}) {
  const { t } = useTranslation();
  const [expandedAgent, setExpandedAgent] = useState<string>(focusedAgentId ?? "");

  useEffect(() => {
    if (focusedAgentId) {
      setExpandedAgent(focusedAgentId);
    }
  }, [focusedAgentId]);

  return <Flex direction="column" gap="2" mt="2">
    {unavailable.map(node => {
      const canPrepare = hasPreparationCommands(node);
      const isExpanded = canPrepare && expandedAgent === node.agentId;
      return <Card key={node.agentId} size="1" variant="surface">
        <Flex direction="column" gap="1">
          <Flex align="center" justify="between" gap="2">
            <Flex align="center" gap="2" wrap="wrap">
              <Text size="2" weight="medium">{node.name || node.agentId}</Text>
              {node.selected && <Badge size="1" color="orange">{t("plugin.agent_targets.paused", "Paused")}</Badge>}
            </Flex>
            {canPrepare && <Button size="1" variant="soft" onClick={() => setExpandedAgent(current => current === node.agentId ? "" : node.agentId)}>
              {isExpanded
                ? t("plugin.agent_targets.hide_commands", "Hide commands")
                : t("plugin.agent_targets.show_commands", "Setup commands")}
            </Button>}
          </Flex>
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
          {isExpanded && <NodePreparationCommands key={node.agentId} target={node} short={short} digest={digest} />}
        </Flex>
      </Card>;
    })}
  </Flex>;
}
