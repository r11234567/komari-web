import { FileEditorTabs } from "./FileEditorTabs";
import { FileEditorOutline } from "./FileEditorOutline";
import { buildOutline, buildOutlineTree, type OutlineItem } from "./fileEditorOutlineModel";
import { FileMonacoEditor } from "./FileMonacoEditor";
import { DropdownMenu } from "@radix-ui/themes";
import {
    PointerSensor, useSensor,
    useSensors
} from "@dnd-kit/core";
import {
    Code2, ListTree,
    Maximize2,
    Minimize2,
    PanelLeftClose,
    PanelLeftOpen,
    PanelRightClose,
    PanelRightOpen,
    Redo2,
    RotateCcw,
    Save,
    SaveAll, Undo2,
    X
} from "lucide-react";
import {
    useCallback,
    useEffect,
    useMemo,
    useRef,
    useState
} from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { useRemoteFileService } from "./useRemoteFileService";
import FileRangeViewer from "./FileRangeViewer";
import { DEFAULT_TERMINAL_FONT_FAMILY } from "./terminalDefaults";
import EditorResourceMonitor from "./EditorResourceMonitor";
import EditorTerminalPanel from "./EditorTerminalPanel";
import TerminalDialog from "./TerminalDialog";
import {
    FileContextMenu,
    useContextMenu
} from "./FileContextMenu";
import RemoteFileTree from "./RemoteFileTree";
import ConfirmDialog from "./ConfirmDialog";
import {
    formatFileSize, remoteBasename,
    REMOTE_TEXT_ENCODINGS, type RemoteFileInfo
} from "./fileManagerApi";
import { FileEditorPreview } from "./FileEditorPreview";

import { useFileEditorDocuments } from "./useFileEditorDocuments";

import { useFileEditorCommands } from "./useFileEditorCommands";

interface FileEditorDialogProps {
  open: boolean;
  uuid: string;
  initialFile: RemoteFileInfo | null;
  initialLine?: number;
  refreshToken?: number;
  fontFamily?: string;
  onOpenChange: (open: boolean) => void;
  onSaved?: () => void;
  onChanged?: () => void;
}

interface PendingTreeDelete {
  files: RemoteFileInfo[];
}

const editorIconButton =
  "inline-flex h-7 w-7 shrink-0 items-center justify-center border-0 bg-transparent text-[#bdbdbd] transition-colors hover:bg-[#3a3d41] hover:text-white disabled:opacity-40";

const MIN_DOCK_WIDTH = 180;
const MAX_DOCK_WIDTH = 560;
const MIN_EDITOR_WIDTH = 420;

type DockSide = "left" | "right";

const FileEditorDialog = ({
  open,
  uuid,
  initialFile,
  initialLine = 1,
  refreshToken = 0,
  fontFamily = DEFAULT_TERMINAL_FONT_FAMILY,
  onOpenChange,
  onSaved,
  onChanged,
}: FileEditorDialogProps) => {
  const { t } = useTranslation();
  const fileService = useRemoteFileService(uuid);
  const [pendingTreeDelete, setPendingTreeDelete] = useState<PendingTreeDelete | null>(null);
  const [fullscreen, setFullscreen] = useState(false);
  const [showExplorer, setShowExplorer] = useState(true);
  const [showOutline, setShowOutline] = useState(true);
  const [outlineCollapsed, setOutlineCollapsed] = useState<Set<string>>(new Set());
  const [showMinimap, setShowMinimap] = useState(true);
  const [wordWrap, setWordWrap] = useState(false);
  const [tabContextPath, setTabContextPath] = useState<string | null>(null);
  const [terminalOpen, setTerminalOpen] = useState(false);
  const [explorerWidth, setExplorerWidth] = useState(230);
  const [outlineWidth, setOutlineWidth] = useState(220);
  const dockRowRef = useRef<HTMLDivElement | null>(null);
  const tabStripRef = useRef<HTMLDivElement | null>(null);
  const dockResizeRef = useRef<{
    side: DockSide;
    pointerId: number;
    startX: number;
    startWidth: number;
    maxWidth: number;
  } | null>(null);
  const { contextMenuPosition, contextMenuOpen, openContextMenu, closeContextMenu } = useContextMenu();
  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: {
        distance: 5,
      },
    }),
  );

  const resetTabMenu = useCallback(() => {
    setTabContextPath(null);
    closeContextMenu();
  }, [closeContextMenu]);
  const resetDialogView = useCallback(() => {
    setFullscreen(false);
    setTerminalOpen(false);
  }, []);
  const editorDocuments = useFileEditorDocuments({
    fileService, open, uuid, initialFile, initialLine, onOpenChange, onSaved, resetTabMenu, resetDialogView,
  });
  const {
    documents, setDocuments, activePath, setActivePath, documentsRef,
    activeDocument, dirtyDocuments, pendingClose, setPendingClose, savingPaths,
    rangePath, setRangePath, reloadEditPath, setReloadEditPath, reloadConflictedFile,
    editorRef, openFile, saveActive, saveAll, handleFileRenamed,
    handleFilesRemoved, requestCloseDocument, requestCloseDialog,
    confirmSaveAndClose, confirmDiscardAndClose,
  } = editorDocuments;
  const {
    tabSize, cursor, textContextMenu, setTextContextMenu, statusMenuKind, setStatusMenuKind,
    pendingEncodingReopen, setPendingEncodingReopen, confirmReopenWithEncoding,
    quickOpenOpen, setQuickOpenOpen, quickOpenQuery, setQuickOpenQuery, quickOpenSuggestions,
    positionOpen, setPositionOpen, positionLine, setPositionLine, positionColumn, setPositionColumn,
    handleDocumentDragEnd, handleEditorMount,
    buildTabContextMenuItems, buildTextContextMenuItems, buildStatusContextMenuItems,
    openStatusMenu, openQuickPath, openPositionDialog, submitPosition,
    programmaticEditorValueRef,
  } = useFileEditorCommands({ fileService, open, uuid, editorDocuments, openContextMenu, setTerminalOpen });

  const outline = useMemo(
    () =>
      activeDocument?.kind === "text"
        ? buildOutline(activeDocument.content, activeDocument.language)
        : [],
    [activeDocument],
  );
  const outlineTree = useMemo(() => buildOutlineTree(outline), [outline]);
  useEffect(() => {
    setOutlineCollapsed(new Set());
  }, [activePath]);

  useEffect(() => {
    if (!open || typeof window === "undefined") return;
    const root = window.document.documentElement;
    root.style.setProperty("--km-editor-font-family", fontFamily);
    return () => {
      root.style.removeProperty("--km-editor-font-family");
    };
  }, [open, fontFamily]);

  const revealOutlineItem = useCallback((item: OutlineItem) => {
    editorRef.current?.revealLineInCenter(item.line);
    editorRef.current?.setPosition({ lineNumber: item.line, column: 1 });
    editorRef.current?.focus();
  }, [editorRef]);

  const toggleOutlineNode = useCallback((key: string) => {
    setOutlineCollapsed((current) => {
      const next = new Set(current);
      if (next.has(key)) {
        next.delete(key);
      } else {
        next.add(key);
      }
      return next;
    });
  }, []);

  const triggerEditorAction = (action: "undo" | "redo") => {
    editorRef.current?.trigger("toolbar", action, null);
    editorRef.current?.focus();
  };

  const getDockMaxWidth = useCallback((side: DockSide) => {
    const rowWidth = dockRowRef.current?.getBoundingClientRect().width ?? window.innerWidth;
    const otherWidth =
      side === "left"
        ? Math.min(MAX_DOCK_WIDTH, outlineWidth)
        : Math.min(MAX_DOCK_WIDTH, explorerWidth);
    return Math.max(
      MIN_DOCK_WIDTH,
      Math.min(MAX_DOCK_WIDTH, rowWidth - otherWidth - MIN_EDITOR_WIDTH),
    );
  }, [explorerWidth, outlineWidth]);

  const handleDockResizeStart = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>, side: DockSide) => {
      if (event.button !== 0) return;
      event.preventDefault();
      event.stopPropagation();
      dockResizeRef.current = {
        side,
        pointerId: event.pointerId,
        startX: event.clientX,
        startWidth: side === "left" ? explorerWidth : outlineWidth,
        maxWidth: getDockMaxWidth(side),
      };
      event.currentTarget.setPointerCapture(event.pointerId);
    },
    [explorerWidth, getDockMaxWidth, outlineWidth],
  );

  const handleDockResizeMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const resizeState = dockResizeRef.current;
    if (!resizeState || resizeState.pointerId !== event.pointerId) return;
    const delta = event.clientX - resizeState.startX;
    const nextWidth = Math.round(
      Math.max(
        MIN_DOCK_WIDTH,
        Math.min(
          resizeState.maxWidth,
          resizeState.side === "left"
            ? resizeState.startWidth + delta
            : resizeState.startWidth - delta,
        ),
      ),
    );
    if (resizeState.side === "left") {
      setExplorerWidth(nextWidth);
    } else {
      setOutlineWidth(nextWidth);
    }
  };

  const handleDockResizeEnd = (event: ReactPointerEvent<HTMLDivElement>) => {
    const resizeState = dockResizeRef.current;
    if (!resizeState || resizeState.pointerId !== event.pointerId) return;
    dockResizeRef.current = null;
    if (event.currentTarget.hasPointerCapture(resizeState.pointerId)) {
      event.currentTarget.releasePointerCapture(resizeState.pointerId);
    }
  };

  if (!open) {
    return null;
  }

  return createPortal(
    <div data-workspace-agent={uuid}
      className="km-file-editor !fixed !m-0 !max-w-none overflow-hidden !rounded-[6px] !border !border-[#555] !bg-[#181818] !p-0 !shadow-2xl"
        style={
          fullscreen
            ? {
                inset: 0,
                width: "100vw",
                height: "100vh",
                maxWidth: "none",
                maxHeight: "none",
                transform: "none",
                fontFamily,
              }
            : {
                inset: "3vh 2vw",
                width: "96vw",
                height: "94vh",
                maxWidth: "none",
                maxHeight: "none",
                transform: "none",
                fontFamily,
              }
        }
      role="dialog"
      aria-modal="false"
      aria-label={activeDocument?.path ?? t("file_manager.editor.title", "File editor")}
    >
      <div className="sr-only">
          {t("file_manager.editor.title", "File editor")}
      </div>
      <div className="sr-only">
          {activeDocument?.path ?? t("file_manager.editor.title", "File editor")}
      </div>

        <div className="flex h-full min-h-0 flex-col bg-[#181818] text-[#cccccc]">
          <div className="flex h-9 shrink-0 items-center border-b border-[#2b2b2b] bg-[#202020] pl-3">
            <Code2 size={16} className="mr-2 text-[#55a7e0]" />
            <span className="min-w-0 flex-1 truncate text-xs font-medium text-[#eeeeee]">
              {activeDocument?.path ?? t("file_manager.editor.title", "File editor")}
              {activeDocument && activeDocument.content !== activeDocument.savedContent ? " *" : ""}
            </span>
            <button
              type="button"
              className={editorIconButton}
              onClick={() => setFullscreen((value) => !value)}
              title={fullscreen ? t("file_manager.editor.restore", "Restore") : t("file_manager.editor.maximize", "Maximize")}
            >
              {fullscreen ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
            </button>
            <button
              type="button"
              className={`${editorIconButton} hover:bg-[#c42b1c]`}
              onClick={requestCloseDialog}
              title={t("common.close", "Close")}
            >
              <X size={16} />
            </button>
          </div>

          <div className="flex h-8 shrink-0 items-center gap-0.5 border-b border-[#2b2b2b] bg-[#181818] px-1">
            <DropdownMenu.Root>
              <DropdownMenu.Trigger>
                <button className="h-7 px-2 text-xs text-[#cccccc] hover:bg-[#333333]">
                  {t("file_manager.editor.menu.file", "File")}
                </button>
              </DropdownMenu.Trigger>
              <DropdownMenu.Content size="1" color="gray" highContrast>
                <DropdownMenu.Item onSelect={() => void saveActive()} shortcut="Ctrl+S">
                  <Save size={14} /> {t("file_manager.editor.save", "Save")}
                </DropdownMenu.Item>
                <DropdownMenu.Item onSelect={() => void saveAll()} shortcut="Ctrl+Shift+S">
                  <SaveAll size={14} /> {t("file_manager.editor.save_all", "Save All")}
                </DropdownMenu.Item>
                <DropdownMenu.Separator />
                <DropdownMenu.Item onSelect={() => activePath && requestCloseDocument(activePath)}>
                  {t("file_manager.editor.close_file", "Close File")}
                </DropdownMenu.Item>
                <DropdownMenu.Item onSelect={() => {
                  setQuickOpenQuery(activePath ?? "");
                  setQuickOpenOpen(true);
                }}>
                  {t("file_manager.editor.go_to", "Go to File")}
                </DropdownMenu.Item>
              </DropdownMenu.Content>
            </DropdownMenu.Root>
            <DropdownMenu.Root>
              <DropdownMenu.Trigger>
                <button className="h-7 px-2 text-xs text-[#cccccc] hover:bg-[#333333]">
                  {t("file_manager.editor.menu.edit", "Edit")}
                </button>
              </DropdownMenu.Trigger>
              <DropdownMenu.Content size="1" color="gray" highContrast>
                <DropdownMenu.Item onSelect={() => triggerEditorAction("undo")} shortcut="Ctrl+Z">
                  <Undo2 size={14} /> {t("file_manager.editor.undo", "Undo")}
                </DropdownMenu.Item>
                <DropdownMenu.Item onSelect={() => triggerEditorAction("redo")} shortcut="Ctrl+Y">
                  <Redo2 size={14} /> {t("file_manager.editor.redo", "Redo")}
                </DropdownMenu.Item>
              </DropdownMenu.Content>
            </DropdownMenu.Root>
            <DropdownMenu.Root>
              <DropdownMenu.Trigger>
                <button className="h-7 px-2 text-xs text-[#cccccc] hover:bg-[#333333]">
                  {t("file_manager.editor.menu.view", "View")}
                </button>
              </DropdownMenu.Trigger>
              <DropdownMenu.Content size="1" color="gray" highContrast>
                <DropdownMenu.CheckboxItem checked={showExplorer} onCheckedChange={setShowExplorer}>
                  {t("file_manager.editor.explorer", "Explorer")}
                </DropdownMenu.CheckboxItem>
                <DropdownMenu.CheckboxItem checked={showOutline} onCheckedChange={setShowOutline}>
                  {t("file_manager.editor.outline", "Outline")}
                </DropdownMenu.CheckboxItem>
                <DropdownMenu.CheckboxItem checked={showMinimap} onCheckedChange={setShowMinimap}>
                  {t("file_manager.editor.minimap", "Minimap")}
                </DropdownMenu.CheckboxItem>
                <DropdownMenu.CheckboxItem
                  checked={terminalOpen}
                  onCheckedChange={(checked) => setTerminalOpen(checked === true)}
                >
                  {t("terminal.title", "Terminal")}
                </DropdownMenu.CheckboxItem>
                <DropdownMenu.CheckboxItem checked={wordWrap} onCheckedChange={setWordWrap}>
                  {t("file_manager.editor.word_wrap", "Word Wrap")}
                </DropdownMenu.CheckboxItem>
              </DropdownMenu.Content>
            </DropdownMenu.Root>
            <div className="mx-1 h-4 w-px bg-[#3a3a3a]" />
            <button
              className={editorIconButton}
              disabled={!activeDocument || activeDocument.kind !== "text" || activeDocument.conflict || activeDocument.content === activeDocument.savedContent || savingPaths.has(activeDocument.path)}
              onClick={() => void saveActive()}
              title={t("file_manager.editor.save", "Save")}
            >
              <Save size={15} />
            </button>
            <button className={editorIconButton} onClick={() => triggerEditorAction("undo")} title={t("file_manager.editor.undo", "Undo")}>
              <Undo2 size={15} />
            </button>
            <button className={editorIconButton} onClick={() => triggerEditorAction("redo")} title={t("file_manager.editor.redo", "Redo")}>
              <Redo2 size={15} />
            </button>
            {activeDocument?.kind === "text" && !activeDocument.loading && (
              <button type="button" className="px-2 text-xs text-[#ccc] hover:bg-[#333]"
                onClick={() => setRangePath(rangePath === activeDocument.path ? undefined : activeDocument.path)}>
                {t(rangePath === activeDocument.path ? "file_manager.editor.range_back" : "file_manager.editor.range_open")}
              </button>
            )}
            <div className="ml-auto flex items-center">
              <button className={editorIconButton} onClick={() => setShowExplorer((value) => !value)} title={t("file_manager.editor.explorer", "Explorer")}>
                {showExplorer ? <PanelLeftClose size={15} /> : <PanelLeftOpen size={15} />}
              </button>
              <button className={editorIconButton} onClick={() => setShowOutline((value) => !value)} title={t("file_manager.editor.outline", "Outline")}>
                {showOutline ? <PanelRightClose size={15} /> : <PanelRightOpen size={15} />}
              </button>
            </div>
          </div>

          <div ref={dockRowRef} className="relative flex min-h-0 flex-1">
            {showExplorer && (
              <aside
                className="relative z-20 flex shrink-0 flex-col border-r border-[#2b2b2b] bg-[#181818] shadow-2xl md:static md:z-auto md:shadow-none max-md:absolute max-md:inset-y-0 max-md:left-0"
                style={{ width: explorerWidth }}
              >
                <div className="flex h-8 items-center px-3 text-[11px] font-semibold uppercase text-[#bbbbbb]">
                  {t("file_manager.editor.explorer", "Explorer")}
                </div>
                <div className="min-h-0 flex-1">
                  <RemoteFileTree
                    uuid={uuid}
                    rootPath="/"
                    activePath={activePath ?? undefined}
                    refreshToken={refreshToken}
                    revealPath={activePath ?? initialFile?.path ?? null}
                    onOpenFile={(file) => void openFile(file)}
                    onDeleteFiles={(files) => setPendingTreeDelete({ files })}
                    onFileRenamed={handleFileRenamed}
                    onChanged={onChanged}
                  />
                </div>
              </aside>
            )}

            {showExplorer && (
              <div
                role="separator"
                aria-orientation="vertical"
                aria-label={t("file_manager.editor.explorer", "Explorer")}
                className="hidden h-full w-1 shrink-0 cursor-col-resize bg-[#2b2b2b] transition-colors hover:bg-[#55a7e0] focus-visible:bg-[#55a7e0] focus-visible:outline-none md:block"
                onPointerDown={(event) => handleDockResizeStart(event, "left")}
                onPointerMove={handleDockResizeMove}
                onPointerUp={handleDockResizeEnd}
                onPointerCancel={handleDockResizeEnd}
              />
            )}

            <main className="flex min-w-0 flex-1 flex-col bg-[#1e1e1e]">
              <FileEditorTabs
                documents={documents}
                activePath={activePath}
                setActivePath={setActivePath}
                requestCloseDocument={requestCloseDocument}
                onContextMenu={(event, path) => {
                  setTabContextPath(path);
                  openContextMenu(event);
                }}
                sensors={sensors}
                handleDocumentDragEnd={handleDocumentDragEnd}
                tabStripRef={tabStripRef}
              />

        <FileContextMenu
                open={contextMenuOpen}
                position={contextMenuPosition}
                items={buildTabContextMenuItems(tabContextPath)}
                onOpenChange={(open) => {
                  if (!open) {
                    closeContextMenu();
                    setTabContextPath(null);
                  }
                }}
              />

              <FileContextMenu
                open={textContextMenu !== null}
                position={textContextMenu}
                items={buildTextContextMenuItems()}
                onOpenChange={(open) => {
                  if (!open) setTextContextMenu(null);
                }}
              />

              <FileContextMenu
                open={statusMenuKind !== null}
                position={contextMenuOpen ? contextMenuPosition : null}
                items={buildStatusContextMenuItems()}
                onOpenChange={(open) => {
                  if (!open) {
                    closeContextMenu();
                    setStatusMenuKind(null);
                  }
                }}
              />

              <TerminalDialog
                open={quickOpenOpen}
                title={t("file_manager.editor.go_to", "Go to File")}
                fields={[{
                  key: "path",
                  placeholder: t("file_manager.editor.go_to_placeholder", "Enter a file path"),
                  value: quickOpenQuery,
                  suggestions: quickOpenSuggestions,
                  onChange: setQuickOpenQuery,
                  onSelectSuggestion: (value) => {
                    if (value.endsWith("/")) {
                      setQuickOpenQuery(value);
                    } else {
                      void openQuickPath(value);
                      setQuickOpenOpen(false);
                    }
                  },
                }]}
                autoHighlight
                onSubmit={() => {
                  const value = quickOpenQuery.trim();
                  if (!value || value.endsWith("/")) return;
                  void openQuickPath(value);
                  setQuickOpenOpen(false);
                }}
                onCancel={() => setQuickOpenOpen(false)}
              />

              <TerminalDialog
                open={positionOpen}
                title={t("file_manager.editor.go_to_position", "Go to Line/Column")}
                fields={[
                  {
                    key: "line",
                    label: t("file_manager.editor.line", "Line"),
                    value: positionLine,
                    onChange: setPositionLine,
                  },
                  {
                    key: "column",
                    label: t("file_manager.editor.column", "Column"),
                    value: positionColumn,
                    onChange: setPositionColumn,
                  },
                ]}
                confirmLabel={t("common.confirm", "Confirm")}
                onSubmit={submitPosition}
                onCancel={() => setPositionOpen(false)}
              />

              <div className="relative min-h-0 flex-1">
                {activeDocument?.loading && (
                  <div className="absolute inset-0 z-10 flex items-center justify-center bg-[#1e1e1e]/90 text-xs text-[#bbbbbb]">
                    <RotateCcw size={16} className="mr-2 animate-spin" />
                    {t("file_manager.editor.loading_agent", "Fetching file from agent...")}
                  </div>
                )}
                {!activeDocument && (
                  <div className="flex h-full flex-col items-center justify-center gap-3 text-[#737373]">
                    <Code2 size={52} strokeWidth={1} />
                    <span className="text-sm">{t("file_manager.editor.empty", "Open a file from Explorer")}</span>
                  </div>
                )}
                {activeDocument?.kind === "text" && activeDocument.conflict && (
                  <div role="alert" className="flex items-center gap-2 border-b border-[#555] px-3 py-2 text-xs text-amber-300">
                    <span>{t("file_manager.editor.edit_conflict")}</span>
                    <button type="button" className="underline" onClick={() => setReloadEditPath(activeDocument.path)}>
                      {t("file_manager.editor.range_reload")}
                    </button>
                  </div>
                )}
                {activeDocument && activeDocument.kind === "text" && rangePath === activeDocument.path && (
                  <FileRangeViewer key={`${uuid}:${activeDocument.path}`} uuid={uuid} path={activeDocument.path} />
                )}
                {activeDocument && !activeDocument.loading && activeDocument.kind === "text" && rangePath !== activeDocument.path && (
                  <FileMonacoEditor activeDocument={activeDocument} uuid={uuid}
                    handleEditorMount={handleEditorMount} fontFamily={fontFamily}
                    showMinimap={showMinimap} tabSize={tabSize} wordWrap={wordWrap}
                    onChange={(value) => {
                      const path = activeDocument.path;
                      if (programmaticEditorValueRef.current === (value ?? "")) {
                        programmaticEditorValueRef.current = null;
                        return;
                      }
                      setDocuments((current) =>
                        current.map((document) =>
                          document.path === path ? { ...document, content: value ?? "" } : document,
                        ),
                      );
                    }}
                  />
                )}
                <FileEditorPreview open={open} uuid={uuid} activeDocument={activeDocument} />
              </div>

              <div className="flex h-6 shrink-0 items-center bg-[#007acc] px-2 text-[11px] text-white">
                <button
                  type="button"
                  className="mr-2 h-6 border-0 bg-transparent px-1 text-[11px] text-white hover:bg-black/25"
                  onClick={openPositionDialog}
                  title={t("file_manager.editor.go_to_position", "Go to Line/Column")}
                >
                  Ln {cursor.line}, Col {cursor.column}
                </button>
                <button
                  type="button"
                  className="h-6 border-0 bg-transparent px-2 text-[11px] text-white hover:bg-black/25"
                  onClick={(event) => openStatusMenu("spaces", event)}
                >
                  Spaces: {tabSize}
                </button>
                <button
                  type="button"
                  className="h-6 px-2 text-[11px] text-white hover:bg-black/20"
                  onClick={(event) => openStatusMenu("encoding", event)}
                  title={t("file_manager.editor.encoding_hint", "Text encoding")}
                >
                  {REMOTE_TEXT_ENCODINGS.find((encoding) => encoding.value === activeDocument?.encoding)?.label ?? "UTF-8"}
                </button>
                <span className="px-2">{activeDocument?.content.includes("\r\n") ? "CRLF" : "LF"}</span>
                <button
                  className="h-6 px-2 text-[11px] text-white hover:bg-black/20"
                  onClick={(event) => openStatusMenu("language", event)}
                >
                  {activeDocument?.language ?? "plaintext"}
                </button>
                <span className="ml-auto px-2">
                  {activeDocument ? formatFileSize(activeDocument.size) : ""}
                </span>
              </div>
            </main>

            {showOutline && (
              <aside
                className="hidden shrink-0 flex-col border-l border-[#2b2b2b] bg-[#181818] lg:flex"
                style={{ width: outlineWidth }}
              >
                <div className="flex h-8 items-center gap-2 px-3 text-[11px] font-semibold uppercase text-[#bbbbbb]">
                  <ListTree size={14} />
                  {t("file_manager.editor.outline", "Outline")}
                </div>
                <FileEditorOutline tree={outlineTree} collapsed={outlineCollapsed}
                  onToggle={toggleOutlineNode} onReveal={revealOutlineItem} />
                <EditorResourceMonitor uuid={uuid} />
              </aside>
            )}
            {showOutline && (
              <div
                role="separator"
                aria-orientation="vertical"
                aria-label={t("file_manager.editor.outline", "Outline")}
                className="hidden h-full w-1 shrink-0 cursor-col-resize bg-[#2b2b2b] transition-colors hover:bg-[#55a7e0] focus-visible:bg-[#55a7e0] focus-visible:outline-none lg:block"
                onPointerDown={(event) => handleDockResizeStart(event, "right")}
                onPointerMove={handleDockResizeMove}
                onPointerUp={handleDockResizeEnd}
                onPointerCancel={handleDockResizeEnd}
              />
            )}
          </div>
          {terminalOpen && (
            <EditorTerminalPanel
              uuid={uuid}
              onClose={() => setTerminalOpen(false)}
            />
          )}
        </div>

        <ConfirmDialog
          open={pendingClose !== null}
          title={t("file_manager.editor.unsaved_title", "Save changes?")}
          description={pendingClose?.kind === "tab"
            ? t("file_manager.editor.unsaved_file", {
                name: remoteBasename(pendingClose.path),
                defaultValue: `Save changes to ${remoteBasename(pendingClose.path)}?`,
              })
            : pendingClose?.kind === "tabs"
              ? t("file_manager.editor.unsaved_all", {
                  count: pendingClose.paths.filter((path) =>
                    documentsRef.current.some(
                      (document) =>
                        document.path === path &&
                        document.content !== document.savedContent,
                    ),
                  ).length,
                  defaultValue: `${pendingClose.paths.length} files have unsaved changes.`,
                })
              : pendingClose
                ? t("file_manager.editor.unsaved_all", {
                    count: dirtyDocuments.length,
                    defaultValue: `${dirtyDocuments.length} files have unsaved changes.`,
                  })
                : undefined}
          secondaryLabel={pendingClose
            ? t("file_manager.editor.dont_save", "Don't Save")
            : undefined}
          confirmLabel={pendingClose?.kind === "dialog" || pendingClose?.kind === "tabs"
            ? t("file_manager.editor.save_all", "Save All")
            : t("file_manager.editor.save", "Save")}
          cancelLabel={t("common.cancel", "Cancel")}
          submitting={savingPaths.size > 0}
          onSecondary={confirmDiscardAndClose}
          onConfirm={() => void confirmSaveAndClose()}
          onCancel={() => setPendingClose(null)}
        />

        <ConfirmDialog
          open={reloadEditPath !== undefined}
          title={t("file_manager.editor.range_reload")}
          description={t("file_manager.editor.edit_reload_confirm")}
          confirmLabel={t("file_manager.editor.range_reload")}
          cancelLabel={t("common.cancel", "Cancel")}
          onConfirm={() => {
            if (reloadEditPath) void reloadConflictedFile(reloadEditPath);
          }}
          onCancel={() => setReloadEditPath(undefined)}
        />
        <ConfirmDialog
          open={pendingEncodingReopen !== null}
          title={t("file_manager.editor.reopen_with_encoding_title", "Reopen with Encoding?")}
          description={pendingEncodingReopen
            ? t("file_manager.editor.reopen_with_encoding_description", {
                name: remoteBasename(pendingEncodingReopen.path),
                encoding: REMOTE_TEXT_ENCODINGS.find((item) => item.value === pendingEncodingReopen.encoding)?.label
                  ?? pendingEncodingReopen.encoding,
                defaultValue: `Reopen "${remoteBasename(pendingEncodingReopen.path)}" as ${REMOTE_TEXT_ENCODINGS.find((item) => item.value === pendingEncodingReopen.encoding)?.label ?? pendingEncodingReopen.encoding}? Unsaved changes will be discarded.`,
              })
            : undefined}
          confirmLabel={t("file_manager.editor.reopen", "Reopen")}
          cancelLabel={t("common.cancel", "Cancel")}
          destructive
          onConfirm={confirmReopenWithEncoding}
          onCancel={() => setPendingEncodingReopen(null)}
        />

        <ConfirmDialog
          open={pendingTreeDelete !== null}
          title={t("file_manager.delete", "Delete")}
          description={pendingTreeDelete && pendingTreeDelete.files.length > 1
            ? t("file_manager.confirm_delete_multiple", {
                count: pendingTreeDelete.files.length,
                defaultValue: `Delete ${pendingTreeDelete.files.length} items?`,
              })
            : t("file_manager.confirm_delete", {
                name: pendingTreeDelete?.files[0]?.name ?? "",
                defaultValue: `Delete ${pendingTreeDelete?.files[0]?.name ?? "this item"}?`,
              })}
          confirmLabel={t("common.delete", "Delete")}
          cancelLabel={t("common.cancel", "Cancel")}
          destructive
          onConfirm={() => {
            if (!pendingTreeDelete) return;
            const files = pendingTreeDelete.files;
            setPendingTreeDelete(null);
            void (async () => {
              try {
                await Promise.all(files.map((file) => fileService.remove(file.path)));
                handleFilesRemoved(files.map((file) => file.path));
                onChanged?.();
                toast.success(t("file_manager.action_success", "File operation completed"));
              } catch (error) {
                toast.error(error instanceof Error ? error.message : t("file_manager.action_failed", "File operation failed"));
                onChanged?.();
              }
            })();
          }}
          onCancel={() => setPendingTreeDelete(null)}
        />
    </div>,
    document.body,
  );
};

export default FileEditorDialog;
