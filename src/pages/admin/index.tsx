import { NodeTable } from "./NodeTable";
import * as React from "react";
import { useState } from "react";
import { Link } from "react-router-dom";
import { useNodeDetails } from "@/contexts/NodeDetailsContext";
import {
    Flex,
    TextField,
    Button,
    Text,
    Dialog,
    Select,
    Callout,
} from "@radix-ui/themes";
import {
    Copy,
    CornerRightUp,
    Plus,
    UserPlus,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { AdminPageLoading } from "@/components/admin/AdminLoading";
import { BatchAgentUpgradeDialog } from "@/components/admin/AgentUpgradeDialog";
import type { NodeDetail } from "@/contexts/NodeDetailsContext";
import { connectClients, connectUnary } from "@/api/connect/client";
import { writeClipboardText } from "@/utils/clipboard";
import {
    agentInstallEndpoint,
    genericAgentInstallCommand,
    type InstallPlatform,
} from "@/utils/agentInstallCommand";


const NodeDetailsPage = () => {
  return <Layout />;
};

const Layout = () => {
  const { t } = useTranslation();
  const { nodeDetail, isLoading, error, refreshedAt, refresh, saveOrder } = useNodeDetails();
  const [searchTerm, setSearchTerm] = useState("");
  const [selectedNodes, setSelectedNodes] = useState<string[]>([]);
  const filteredNodes = Array.isArray(nodeDetail)
    ? nodeDetail
        .filter((node) =>
          node.name.toLowerCase().includes(searchTerm.toLowerCase())
        )
        .sort((a, b) => a.weight - b.weight)
    : [];
  const selectedNodeDetails = React.useMemo(
    () => (Array.isArray(nodeDetail) ? nodeDetail.filter((node) => selectedNodes.includes(node.uuid)) : []),
    [nodeDetail, selectedNodes],
  );

  const visible = new Set(filteredNodes.map((node) => node.uuid));
  const hiddenCount = selectedNodeDetails.filter((node) => !visible.has(node.uuid)).length;
  if (isLoading && (!nodeDetail || nodeDetail.length === 0)) return <AdminPageLoading variant="table" />;

  const isEmpty = Array.isArray(nodeDetail) && nodeDetail.length === 0;

  return (
    <Flex direction="column" gap="4" p="4" className="km-page-admin-index">
      <Header
        searchTerm={searchTerm}
        setSearchTerm={setSearchTerm}
        selectedNodeDetails={selectedNodeDetails}
      />

      <Flex gap="2" align="center" wrap="wrap">
        {refreshedAt && <Text size="1" color="gray">{t("snapshot.updated", { time: new Date(refreshedAt).toLocaleString() })}</Text>}
        {error && <Text role="alert" color="red">{t("snapshot.refreshFailed")}</Text>}
        <Button variant="ghost" onClick={refresh}>{t("common.refresh")}</Button>
        {searchTerm && <Text size="1" color="gray">{t("snapshot.sortFiltered")}</Text>}
      </Flex>
      {hiddenCount > 0 && (
        <Callout.Root color="amber">
          <Callout.Text>{t("snapshot.hidden", { count: hiddenCount })}{" "}
            <Button variant="soft" size="1" onClick={() => setSelectedNodes(selectedNodes.filter(id => visible.has(id)))}>
              {t("snapshot.clearHidden")}
            </Button>
          </Callout.Text>
        </Callout.Root>
      )}
      {isEmpty && error ? null : isEmpty ? (
        <EmptyNodesGuide />
      ) : (
        <NodeTable
          nodes={filteredNodes}
          saveOrder={saveOrder}
          disableSort={Boolean(searchTerm || error)}
          selectedNodes={selectedNodes}
          setSelectedNodes={setSelectedNodes}
        />
      )}
    </Flex>
  );
};

const EmptyNodesGuide = () => {
  const { t } = useTranslation();
  return (
    <Flex
      direction="column"
      align="end"
      justify="start"
      style={{ minHeight: "60vh" }}
      pr="2"
      pt="1"
    >
      {/* 回转箭头指向右上角的“添加节点”按钮 */}
      <CornerRightUp
        size={72}
        strokeWidth={1.25}
        className="text-[var(--accent-9)] animate-bounce"
        style={{ marginRight: "1.5rem" }}
      />
      <Flex direction="column" align="end" gap="1" mt="2" mr="2">
        <Text size="4" weight="bold">
          {t("admin.nodeTable.emptyGuide.title", "还没有任何服务器")}
        </Text>
        <Text size="2" color="gray" align="right" style={{ maxWidth: "20rem" }}>
          {t(
            "admin.nodeTable.emptyGuide.description",
            "Click \"Add\" in the top right for the generic install command, or open the bind wizard to generate a 15-minute pre-authorized command for one-step bulk onboarding."
          )}
        </Text>
      </Flex>
    </Flex>
  );
};

const Header = ({
  searchTerm,
  setSearchTerm,
  selectedNodeDetails,
}: {
  searchTerm: string;
  setSearchTerm: (term: string) => void;
  selectedNodeDetails: NodeDetail[];
}) => {
  const { t } = useTranslation();
  const [dialogOpen, setDialogOpen] = useState(false);
  const [platform, setPlatform] = useState<InstallPlatform>("linux");
  const [installOrigin, setInstallOrigin] = useState<string>("");
  const [originError, setOriginError] = useState("");

  React.useEffect(() => {
    if (!dialogOpen) return;
    const controller = new AbortController();
    setOriginError("");
    void connectUnary({ signal: controller.signal }, (signal, timeoutMs) =>
      connectClients.enrollment.getTrustBundle({}, {
        signal,
        timeoutMs,
        onHeader: (headers) => {
          if (controller.signal.aborted) return;
          const raw = headers.get("X-Komari-Agent-Origin") ?? "";
          const resolved = agentInstallEndpoint(raw, window.location.origin);
          if (resolved) setInstallOrigin(resolved);
        },
      }),
    ).then(
      () => {
        if (!controller.signal.aborted) {
          setInstallOrigin((prev) => prev || agentInstallEndpoint("", window.location.origin) || "");
        }
      },
      () => {
        if (controller.signal.aborted) return;
        const fallback = agentInstallEndpoint("", window.location.origin);
        if (fallback) {
          setInstallOrigin(fallback);
        } else {
          setOriginError(t("admin.nodeTable.addDialog.originError"));
        }
      },
    );
    return () => controller.abort();
  }, [dialogOpen, t]);

  const command = installOrigin ? genericAgentInstallCommand(platform, installOrigin) : "";

  const copyCommand = async () => {
    if (!command) return;
    try {
      const result = await writeClipboardText(command);
      if (result.confirmed) toast.success(t("admin.nodeTable.addDialog.copySuccess"));
      else toast.info(t("admin.nodeTable.addDialog.copyUnconfirmed"));
    } catch {
      toast.error(t("admin.nodeTable.addDialog.copyError"));
    }
  };

  return (
    <Flex justify="between" align="center" gap="4" wrap="wrap">
      <Flex gap="2" align="center">
        <Text size="5" weight="bold">
          {t("admin.nodeTable.nodeList")}
        </Text>
        {selectedNodeDetails.length > 0 && (
          <Text size="2">{t("snapshot.selected", { count: selectedNodeDetails.length })}</Text>
        )}
      </Flex>
      <Flex gap="2" align="center" wrap="wrap">
        {selectedNodeDetails.length > 0 && (
          <BatchAgentUpgradeDialog nodes={selectedNodeDetails} />
        )}
        <TextField.Root
          placeholder={t("admin.nodeTable.searchByName")}
          value={searchTerm}
          onChange={(e) => setSearchTerm(e.target.value)}
        />
        <Dialog.Root open={dialogOpen} onOpenChange={setDialogOpen}>
          <Dialog.Trigger>
            <Button onClick={() => setDialogOpen(true)}>
              <Plus size={16} />
              {t("admin.nodeTable.addNode", "Add")}
            </Button>
          </Dialog.Trigger>
          <Dialog.Content style={{ maxWidth: "600px" }}>
            <Dialog.Title>{t("admin.nodeTable.addNode", "Add")}</Dialog.Title>
            <Dialog.Description size="2" color="gray">
              {t("admin.nodeTable.addDialog.description")}
            </Dialog.Description>
            <Flex direction="column" gap="3" mt="4">
              {originError && (
                <Callout.Root color="amber" size="1">
                  <Callout.Text>{originError}</Callout.Text>
                </Callout.Root>
              )}
              <Flex gap="2" wrap="wrap" align="center">
                <Select.Root value={platform} onValueChange={(value) => setPlatform(value as InstallPlatform)}>
                  <Select.Trigger aria-label={t("admin.nodeTable.addDialog.osLabel")} />
                  <Select.Content>
                    <Select.Item value="linux">Linux</Select.Item>
                    <Select.Item value="macos">macOS</Select.Item>
                    <Select.Item value="windows">Windows</Select.Item>
                  </Select.Content>
                </Select.Root>
                <Button disabled={!command} onClick={() => void copyCommand()}>
                  <Copy size={14} /> {t("admin.nodeTable.addDialog.copyButton")}
                </Button>
              </Flex>
              {command && (
                <details>
                  <summary className="cursor-pointer text-sm text-muted-foreground">{t("admin.nodeTable.addDialog.viewCommand")}</summary>
                  <pre className="mt-2 rounded bg-[var(--gray-a3)] p-3 text-xs whitespace-pre-wrap break-all">{command}</pre>
                </details>
              )}
              <Text size="2" color="gray">
                {t("admin.nodeTable.addDialog.preauthHint")}
              </Text>
            </Flex>
            <Flex justify="end" gap="2" mt="4" wrap="wrap">
              <Dialog.Close>
                <Button variant="soft" color="gray">{t("common.cancel", "Cancel")}</Button>
              </Dialog.Close>
              <Button asChild>
                <Link to="/bind"><UserPlus size={14} /> {t("admin.nodeTable.addDialog.openWizard")}</Link>
              </Button>
            </Flex>
          </Dialog.Content>
        </Dialog.Root>
      </Flex>
    </Flex>
  );
};


export default NodeDetailsPage;
