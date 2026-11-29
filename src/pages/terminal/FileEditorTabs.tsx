import { DndContext, closestCenter, type DragEndEvent, type useSensors } from "@dnd-kit/core";
import { SortableContext, horizontalListSortingStrategy, useSortable } from "@dnd-kit/sortable";
import { restrictToHorizontalAxis } from "@dnd-kit/modifiers";
import { CSS } from "@dnd-kit/utilities";
import { Braces, FileText, RotateCcw, X } from "lucide-react";
import type { RefObject, MouseEvent as ReactMouseEvent } from "react";
import { useTranslation } from "react-i18next";
import type { FilePreviewKind, RemoteTextEncoding } from "./fileManagerApi";

type DocumentKind = FilePreviewKind | "too-large" | "error";

export interface EditorDocument {
  path: string;
  name: string;
  content: string;
  savedContent: string;
  language: string;
  contentType: string;
  encoding: RemoteTextEncoding;
  sourceBytes?: Uint8Array;
  kind: DocumentKind;
  size: number;
  loading?: boolean;
  conflict?: boolean;
  errorMessage?: string;
}

interface EditorTabItemProps {
  document: EditorDocument;
  active: boolean;
  onActivate: (path: string) => void;
  onRequestClose: (path: string) => void;
  onContextMenu: (event: ReactMouseEvent<HTMLDivElement>, path: string) => void;
}

const EditorTabItem = ({
  document,
  active,
  onActivate,
  onRequestClose,
  onContextMenu,
}: EditorTabItemProps) => {
  const { t } = useTranslation();
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({
    id: document.path,
  });
  const dirty = document.content !== document.savedContent;
  const loading = document.loading === true;
  const style = {
    transform: CSS.Translate.toString(transform),
    transition,
    opacity: isDragging ? 0.4 : 1,
    zIndex: isDragging ? 20 : active ? 3 : 1,
  };

  return (
    <div
      ref={setNodeRef}
      style={style}
      className={`group flex h-9 min-w-[120px] max-w-[240px] shrink-0 cursor-pointer items-center gap-2 border-r border-[#2b2b2b] px-3 text-xs ${
        active
          ? "border-t border-t-[#55a7e0] bg-[#1e1e1e] text-white"
          : "bg-[#181818] text-[#969696] hover:bg-[#202020]"
      }`}
      {...attributes}
      {...listeners}
      onClick={() => onActivate(document.path)}
      onContextMenu={(event) => {
        event.preventDefault();
        onContextMenu(event, document.path);
      }}
      title={document.path}
    >
      {loading ? (
        <RotateCcw size={14} className="shrink-0 animate-spin text-[#8da9c4]" />
      ) : document.kind === "error" ? (
        <Braces size={14} className="shrink-0 text-[#f48771]" />
      ) : document.kind === "too-large" ? (
        <Braces size={14} className="shrink-0 text-[#d19a66]" />
      ) : (
        <FileText size={14} className="shrink-0 text-[#8da9c4]" />
      )}
      <span className="min-w-0 flex-1 truncate">{document.name}</span>
      <button
        type="button"
        className="flex h-5 w-5 shrink-0 items-center justify-center hover:bg-[#3a3d41]"
        onPointerDown={(event) => event.stopPropagation()}
        onClick={(event) => {
          event.stopPropagation();
          onRequestClose(document.path);
        }}
        title={t("file_manager.editor.close_file", "Close File")}
      >
        {dirty ? <span className="h-2 w-2 rounded-full bg-[#d7d7d7]" /> : <X size={13} />}
      </button>
    </div>
  );
};

export function FileEditorTabs({
  documents, activePath, setActivePath, requestCloseDocument, onContextMenu, sensors, handleDocumentDragEnd, tabStripRef,
}: {
  documents: EditorDocument[];
  activePath: string | null;
  setActivePath: (path: string) => void;
  requestCloseDocument: (path: string) => void;
  onContextMenu: EditorTabItemProps["onContextMenu"];
  sensors: ReturnType<typeof useSensors>;
  handleDocumentDragEnd: (event: DragEndEvent) => void;
  tabStripRef: RefObject<HTMLDivElement | null>;
}) {
  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      modifiers={[restrictToHorizontalAxis]}
      onDragEnd={handleDocumentDragEnd}
    >
      <SortableContext
        items={documents.map((document) => document.path)}
        strategy={horizontalListSortingStrategy}
      >
        <div
          ref={tabStripRef}
          className="flex h-9 shrink-0 overflow-x-auto overflow-y-hidden border-b border-[#2b2b2b] bg-[#181818]"
          onWheel={(event) => {
            if (!event.deltaY) return;
            event.preventDefault();
            tabStripRef.current?.scrollBy({ left: event.deltaY });
          }}
        >
          {documents.map((document) => (
            <EditorTabItem
              key={document.path}
              document={document}
              active={document.path === activePath}
              onActivate={setActivePath}
              onRequestClose={requestCloseDocument}
              onContextMenu={onContextMenu}
            />
          ))}
        </div>
      </SortableContext>
    </DndContext>
  );
}
