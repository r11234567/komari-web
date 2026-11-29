import { ChevronDown, ChevronRight } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

import type { OutlineItem, OutlineNode } from "./fileEditorOutlineModel";

export function FileEditorOutline({ tree, collapsed: outlineCollapsed, onToggle: toggleOutlineNode, onReveal: revealOutlineItem }: {
  tree: OutlineNode[];
  collapsed: ReadonlySet<string>;
  onToggle: (key: string) => void;
  onReveal: (item: OutlineItem) => void;
}) {
  const { t } = useTranslation();
  const renderOutlineNode = (node: OutlineNode, depth: number): ReactNode => {
    const expanded = !outlineCollapsed.has(node.key);
    return (
      <div key={node.key} style={{ paddingLeft: `${depth * 10}px` }}>
        <div className="flex min-w-0 items-center">
          <button
            type="button"
            className={`mr-0.5 inline-flex h-6 w-4 shrink-0 items-center justify-center border-0 bg-transparent ${
              node.children.length > 0 ? "text-[#969696] hover:text-white" : "opacity-0 pointer-events-none"
            }`}
            onClick={() => toggleOutlineNode(node.key)}
            disabled={node.children.length === 0}
            aria-expanded={node.children.length > 0 ? expanded : undefined}
          >
            {expanded ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
          </button>
          <button
            type="button"
            className="min-w-0 flex-1 truncate border-0 bg-transparent pr-2 py-1 text-left text-xs text-[#c5c5c5] hover:bg-[#2a2d2e]"
            onClick={() => revealOutlineItem(node.item)}
            title={`${node.item.label} - ${node.item.detail}`}
          >
            {node.item.label}
          </button>
          <span className="pr-2 text-[10px] text-[#666]">{node.item.line}</span>
        </div>
        {expanded &&
          node.children.map((child) => renderOutlineNode(child, depth + 1))}
      </div>
    );
  };

  return (
    <div className="min-h-0 flex-1 overflow-auto pb-2">
      {tree.length === 0 ? (
        <div className="px-3 py-4 text-xs text-[#777]">
          {t("file_manager.editor.no_symbols", "No symbols found")}
        </div>
      ) : tree.map((node) => renderOutlineNode(node, 0))}
    </div>
  );
}
