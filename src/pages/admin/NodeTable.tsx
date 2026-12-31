import { writeClipboardText } from "@/utils/clipboard";
import { DetailView } from "./NodeDetailView";
import { ActionButtons } from "./NodeActions";
import { useState } from "react";
import TrafficUsageSummary from "@/components/TrafficUsageSummary";
import {
    type NodeDetail
} from "@/contexts/NodeDetailsContext";
import {
    Flex, Checkbox,
    Text, IconButton
} from "@radix-ui/themes";
import {
    Copy, MenuIcon
} from "lucide-react";
import { useTranslation } from "react-i18next";
import {
    DndContext,
    closestCenter,
    useSensor,
    useSensors,
    TouchSensor,
    MouseSensor,
    KeyboardSensor,
} from "@dnd-kit/core";
import {
    SortableContext,
    useSortable,
    verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { toast } from "sonner";
import {
    Table,
    TableBody,
    TableCell,
    TableHead,
    TableHeader,
    TableRow,
} from "@/components/ui/table";
import { useIsMobile } from "@/hooks/use-mobile";
import PriceTags from "@/components/PriceTags";


const SortableRow = ({
  node,
  selectedNodes,
  handleSelectNode,
  disableSort,
}: {
  node: NodeDetail;
  selectedNodes: string[];
  disableSort: boolean;
  handleSelectNode: (uuid: string, checked: boolean) => void;
}) => {
  const { attributes, listeners, setNodeRef, transform, transition } =
    useSortable({ id: node.uuid, disabled: disableSort });
  const { t } = useTranslation();
  const isMobile = useIsMobile();
  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
  };
  async function copy(text: string) {
    try {
      const result = await writeClipboardText(text);
      if (result.confirmed) toast.success(t("copy_success"));
      else toast.info(t("admin.nodeTable.addDialog.copyUnconfirmed"));
    } catch {
      toast.error(t("admin.nodeTable.addDialog.copyError"));
    }
  }
  return (
    <TableRow ref={setNodeRef} style={style} className="hover:bg-accent-a2">
      <TableCell>
        <div
          {...attributes}
          {...listeners}
          className={`${disableSort ? "cursor-default opacity-40" : "cursor-move"} p-2 rounded hover:bg-accent-a3 transition-colors ${
            isMobile ? "touch-manipulation select-none" : ""
          }`}
          style={{
            touchAction: disableSort ? "auto" : "none", // 禁用移动端的默认手势
            WebkitUserSelect: "none",
            userSelect: "none",
          }}
          title={
            isMobile
              ? t("admin.nodeTable.dragToReorder", "长按拖拽重新排序")
              : undefined
          }
        >
          <MenuIcon size={isMobile ? 18 : 16} color={"var(--gray-8)"} />
        </div>
      </TableCell>
      <TableCell>
        <Checkbox
          checked={selectedNodes.includes(node.uuid)}
          onCheckedChange={(checked) => handleSelectNode(node.uuid, !!checked)}
        />
      </TableCell>
      <TableCell>
        <DetailView node={node} />
        <TrafficUsageSummary uuid={node.uuid} />
      </TableCell>
      <TableCell>
        <Flex direction="column">
          {node.ipv4 && (
            <Text size="2" className="flex items-center gap-1">
              {node.ipv4}
              <IconButton variant="ghost" onClick={() => copy(node.ipv4)}>
                <Copy size="16" />
              </IconButton>
            </Text>
          )}
          {node.ipv6 && (
            <Text
              size="2"
              className="flex items-center gap-1"
              title={node.ipv6}
            >
              {node.ipv6.length > 20
                ? (() => {
                    const segments = node.ipv6.split(":");
                    return segments.length > 3
                      ? `${segments.slice(0, 2).join(":")}:...${
                          segments[segments.length - 1]
                        }`
                      : node.ipv6;
                  })()
                : node.ipv6}
              <IconButton variant="ghost" onClick={() => copy(node.ipv6)}>
                <Copy size="16" />
              </IconButton>
            </Text>
          )}
        </Flex>
      </TableCell>
      <TableCell>{node.version}</TableCell>
      <TableCell>
        <Text
          size="2"
          title={node.group}
          style={{
            maxWidth: "150px",
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
          }}
        >
          {node.group && node.group.length > 10
            ? `${node.group.slice(0, 10)}...`
            : node.group}
        </Text>
      </TableCell>
      <TableCell>
        <Text
          size="2"
          title={node.remark}
          style={{
            maxWidth: "150px",
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
          }}
        >
          {node.remark && node.remark.length > 10
            ? `${node.remark.slice(0, 10)}...`
            : node.remark}
        </Text>
      </TableCell>
      <TableCell>
        <PriceTags
          price={node.price}
          billing_cycle={node.billing_cycle}
          expired_at={node.expired_at}
          currency={node.currency}
          tags={node.tags || ""}
        />
      </TableCell>
      <TableCell>
        <ActionButtons node={node} />
      </TableCell>
    </TableRow>
  );
};

export const NodeTable = ({
  nodes,
  selectedNodes,
  setSelectedNodes,
  disableSort,
  saveOrder,
}: {
  nodes: NodeDetail[];
  selectedNodes: string[];
  disableSort: boolean;
  saveOrder: (ordered: NodeDetail[]) => Promise<void>;
  setSelectedNodes: (nodes: string[]) => void;
}) => {
  const { t } = useTranslation();
  const sensors = useSensors(
    useSensor(MouseSensor, {
      // 需要按住 10px 距离才开始拖拽，避免与点击冲突
      activationConstraint: {
        distance: 10,
      },
    }),
    useSensor(TouchSensor, {
      // 移动端需要按住 5px 距离才开始拖拽，并且延迟 200ms，避免与滚动冲突
      activationConstraint: {
        delay: 200,
        tolerance: 5,
      },
    }),
    useSensor(KeyboardSensor, {})
  );
  const [pendingOrder, setPendingOrder] = useState<NodeDetail[] | null>(null);
  const localNodes = disableSort ? nodes : pendingOrder ?? nodes;
  const sortingDisabled = disableSort || pendingOrder !== null;
  const [isDragging, setIsDragging] = useState(false);
  const handleDragStart = () => {
    setIsDragging(true);
    if ("vibrate" in navigator) {
      navigator.vibrate(50);
    }
  };

  const handleDragEnd = async (event: any) => {
    setIsDragging(false);
    const { active, over } = event;
    if (sortingDisabled || !over || active.id === over.id) return;

    const oldIndex = localNodes.findIndex((node) => node.uuid === active.id);
    const newIndex = localNodes.findIndex((node) => node.uuid === over.id);
    if (oldIndex < 0 || newIndex < 0) return;
    const reorderedNodes = Array.from(localNodes);
    const [reorderedItem] = reorderedNodes.splice(oldIndex, 1);
    reorderedNodes.splice(newIndex, 0, reorderedItem);

    setPendingOrder(reorderedNodes);
    try {
      await saveOrder(reorderedNodes);
    } catch {
      toast.error(t("snapshot.orderFailed"));
    } finally {
      setPendingOrder(null);
    }
  };

  const visible = new Set(localNodes.map((node) => node.uuid));
  const selected = new Set(selectedNodes);
  const visibleCount = localNodes.filter((node) => selected.has(node.uuid)).length;
  const handleSelectAll = (checked: boolean | "indeterminate") => {
    setSelectedNodes(checked === true
      ? [...new Set([...selected, ...visible])]
      : selectedNodes.filter((id) => !visible.has(id)));
  };

  const handleSelectNode = (uuid: string, checked: boolean) => {
    setSelectedNodes(
      checked
        ? [...selectedNodes, uuid]
        : selectedNodes.filter((id) => id !== uuid)
    );
  };
  return (
    <div
      className={`rounded-md overflow-hidden ${
        isDragging ? "select-none" : ""
      }`}
    >
      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        onDragStart={handleDragStart}
        onDragCancel={() => setIsDragging(false)}
        onDragEnd={handleDragEnd}
      >
        <Table>
          <TableHeader style={{ backgroundColor: "var(--accent-4)" }}>
            <TableRow>
              <TableHead></TableHead>
              <TableHead>
                <Checkbox
                  checked={visibleCount === 0 ? false : visibleCount === visible.size ? true : "indeterminate"}
                  disabled={visible.size === 0}
                  onCheckedChange={handleSelectAll}
                />
              </TableHead>
              <TableHead>{t("admin.nodeTable.name")}</TableHead>
              <TableHead>{t("admin.nodeDetail.ipAddress")}</TableHead>
              <TableHead>{t("admin.nodeDetail.clientVersion")}</TableHead>
              <TableHead>{t("common.group")}</TableHead>
              <TableHead>{t("admin.nodeEdit.remark")}</TableHead>
              <TableHead>{t("admin.nodeTable.billing")}</TableHead>
              <TableHead></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            <SortableContext
              items={localNodes.map((node) => node.uuid)}
              strategy={verticalListSortingStrategy}
            >
              {localNodes.map((node) => (
                <SortableRow
                  key={node.uuid}
                  node={node}
                  selectedNodes={selectedNodes}
                  disableSort={sortingDisabled}
                  handleSelectNode={handleSelectNode}
                />
              ))}
            </SortableContext>
          </TableBody>
        </Table>
      </DndContext>
    </div>
  );
};
