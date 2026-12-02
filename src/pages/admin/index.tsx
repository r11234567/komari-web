import { NodeTable } from "./NodeTable";
import { useState } from "react";
import { agentInstallCommand, agentInstallEndpoint, pinnedAgentQgaAvailable, type InstallPlatform } from "@/utils/agentInstallCommand";
import {
    NodeDetailsProvider,
    useNodeDetails
} from "@/contexts/NodeDetailsContext";
import {
    Flex,
    TextField,
    Button, Text,
    Dialog, SegmentedControl,
    Callout
} from "@radix-ui/themes";
import {
    Copy,
    CornerRightUp,
    Info, Plus, UserPlus
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import Loading from "@/components/loading";
import { useSettings } from "@/lib/api";


const NodeDetailsPage = () => {
  return (
    <NodeDetailsProvider>
      <Layout />
    </NodeDetailsProvider>
  );
};

const Layout = () => {
  const { nodeDetail, isLoading, error } = useNodeDetails();
  const { settings, loading: settingsLoading } = useSettings();
  const [searchTerm, setSearchTerm] = useState("");
  const [selectedNodes, setSelectedNodes] = useState<string[]>([]);
  const filteredNodes = Array.isArray(nodeDetail)
    ? nodeDetail
        .filter((node) =>
          node.name.toLowerCase().includes(searchTerm.toLowerCase())
        )
        .sort((a, b) => a.weight - b.weight)
    : [];

  if (isLoading && (!nodeDetail || nodeDetail.length === 0)) return <Loading text="" />;
  if (error && (!nodeDetail || nodeDetail.length === 0)) return <div>{error}</div>;

  const isEmpty = Array.isArray(nodeDetail) && nodeDetail.length === 0;

  return (
    <Flex direction="column" gap="4" p="4" className="km-page-admin-index">
      <Header
        searchTerm={searchTerm}
        setSearchTerm={setSearchTerm}
        selectedNodes={selectedNodes}
        settings={settings}
        settingsLoading={settingsLoading}
      />

      {isEmpty ? (
        <EmptyNodesGuide />
      ) : (
        <NodeTable
          nodes={filteredNodes}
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
            "点击右上角的“添加节点”获取安装命令并接入服务器。"
          )}
        </Text>
      </Flex>
    </Flex>
  );
};

const AgentInstallScripts = ({ settings }: { settings: any }) => {
  const { t } = useTranslation();
  const [platform, setPlatform] = useState<InstallPlatform>("linux");
  const [prepareQga, setPrepareQga] = useState(false);
  const origin = typeof window === "undefined" ? "" : window.location.origin;
  const endpoint = agentInstallEndpoint(String(settings?.script_domain || ""), origin);
  const command = endpoint ? agentInstallCommand(platform, endpoint, prepareQga) : null;

  const copyToClipboard = async () => {
    if (!command) return;
    try {
      await navigator.clipboard.writeText(command);
      toast.success(t("copy_success", "已复制到剪贴板"));
    } catch {
      toast.error("复制失败，请手动选择复制");
    }
  };

  return (
    <Flex direction="column" gap="3" mt="2">
      <Text size="2" color="gray">
        在目标服务器上运行对应的安装命令，探针将自动配置连接并以最小特权账号运行。
      </Text>

      <SegmentedControl.Root
        value={platform}
        onValueChange={(val) => setPlatform(val as InstallPlatform)}
      >
        <SegmentedControl.Item value="linux">Linux</SegmentedControl.Item>
        <SegmentedControl.Item value="macos">macOS</SegmentedControl.Item>
        <SegmentedControl.Item value="windows">Windows</SegmentedControl.Item>
      </SegmentedControl.Root>
      {platform === "linux" && pinnedAgentQgaAvailable && <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={prepareQga} onChange={e => setPrepareQga(e.target.checked)} />
        {t("forensicArchives.installOption")} · Dev
      </label>}

      <Flex direction="column" gap="1">
        <Text size="1" weight="medium" color="gray">
          {platform === "windows" ? "管理员 PowerShell 一键安装命令" : "一键安全安装命令"}
        </Text>
        <div
          style={{
            fontFamily: "monospace",
            fontSize: "12px",
            background: "var(--gray-a3)",
            padding: "10px 12px",
            borderRadius: "6px",
            wordBreak: "break-all",
            whiteSpace: "pre-wrap",
            lineHeight: 1.5,
          }}
        >
          {command ?? t("settings.site.install_address_invalid")}
        </div>
      </Flex>

      <Button variant="solid" disabled={!command} onClick={() => void copyToClipboard()}>
        <Copy size={16} />
        {t("common.copy", "复制安装命令")}
      </Button>

      <Callout.Root color="blue" size="1">
        <Callout.Icon>
          <Info size={14} />
        </Callout.Icon>
        <Callout.Text>
          安装完成后，探针输出的一次性验证链接可在下方「添加机器向导」中进行授权绑定。
        </Callout.Text>
      </Callout.Root>
    </Flex>
  );
};

const Header = ({
  searchTerm,
  setSearchTerm,
  selectedNodes,
  settings,
}: {
  searchTerm: string;
  setSearchTerm: (term: string) => void;
  selectedNodes: string[];
  settings: any;
  settingsLoading: boolean;
}) => {
  const { t } = useTranslation();
  const [dialogOpen, setDialogOpen] = useState(false);
  return (
    <Flex justify="between" align="center" gap="4" wrap="wrap">
      <Flex gap="2" align="center">
        <Text size="5" weight="bold">
          {t("admin.nodeTable.nodeList")}
        </Text>
        {selectedNodes.length > 0 && (
          <Text size="2">({selectedNodes.length} selected)</Text>
        )}
      </Flex>
      <Flex gap="2">
        <TextField.Root
          placeholder={t("admin.nodeTable.searchByName")}
          value={searchTerm}
          onChange={(e) => setSearchTerm(e.target.value)}
        />
        <Dialog.Root open={dialogOpen} onOpenChange={setDialogOpen}>
          <Dialog.Trigger>
            <Button onClick={() => setDialogOpen(true)}>
              <Plus size={16} />
              {t("admin.nodeTable.addNode", "添加节点")}
            </Button>
          </Dialog.Trigger>
          <Dialog.Content style={{ maxWidth: "560px" }}>
            <Dialog.Title>{t("admin.nodeTable.addNode", "添加节点")}</Dialog.Title>
            <AgentInstallScripts settings={settings} />
            <Flex
              mt="4"
              pt="3"
              style={{ borderTop: "1px solid var(--gray-a5)" }}
              justify="between"
              align="center"
              wrap="wrap"
              gap="2"
            >
              <Flex direction="column" gap="1">
                <Text size="2" weight="medium">零信任设备授权入网</Text>
                <Text size="1" color="gray">
                  已在机器生成 8 位验证码？前往向导完成绑定。
                </Text>
              </Flex>
              <Button
                variant="soft"
                size="2"
                onClick={() => {
                  window.open("/bind", "_blank", "noopener,noreferrer");
                  setDialogOpen(false);
                }}
              >
                <UserPlus size={14} />
                添加机器向导
              </Button>
            </Flex>
          </Dialog.Content>
        </Dialog.Root>
      </Flex>
    </Flex>
  );
};


export default NodeDetailsPage;
