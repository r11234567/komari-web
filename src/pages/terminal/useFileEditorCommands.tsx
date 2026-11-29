import { type OnMount } from "@monaco-editor/react";
import {
    type DragEndEvent
} from "@dnd-kit/core";
import {
    Copy,
    Clipboard,
    Download,
    FileText, Redo2,
    RotateCcw,
    Save, Scissors,
    SquareStack,
    Check,
    Undo2,
    X
} from "lucide-react";
import {
    useCallback,
    useEffect, useRef,
    useState
} from "react";
import type { MouseEvent as ReactMouseEvent } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { useRemoteFileService } from "./useRemoteFileService";
import {
    useContextMenu,
    type ContextMenuItemConfig
} from "./FileContextMenu";
import { normalizeRemotePath } from "./fileManagerApi";
import type { ContextMenuPosition } from "./terminalTypes";
import {
    decodeRemoteTextBytes, copyTextToClipboard,
    fileDownloadUrl,
    formatClipboardPath, remoteDirname,
    remoteBasename,
    REMOTE_TEXT_ENCODINGS, type RemoteTextEncoding
} from "./fileManagerApi";
import { monaco } from "./monacoSetup";

import { useFileEditorDocuments } from "./useFileEditorDocuments";

import type { Dispatch, SetStateAction } from "react";

interface PendingEncodingReopen {
  path: string;
  encoding: RemoteTextEncoding;
}

const supportedLanguages = [
  "plaintext",
  "shell",
  "powershell",
  "javascript",
  "typescript",
  "json",
  "html",
  "css",
  "markdown",
  "go",
  "python",
  "java",
  "c",
  "cpp",
  "csharp",
  "php",
  "ruby",
  "rust",
  "sql",
  "yaml",
  "xml",
];

type CommandOptions = {
  fileService: ReturnType<typeof useRemoteFileService>;
  open: boolean;
  uuid: string;
  editorDocuments: ReturnType<typeof useFileEditorDocuments>;
  openContextMenu: ReturnType<typeof useContextMenu>["openContextMenu"];
  setTerminalOpen: Dispatch<SetStateAction<boolean>>;
};

export function useFileEditorCommands({
  fileService, open, uuid, editorDocuments, openContextMenu, setTerminalOpen,
}: CommandOptions) {
  const { t } = useTranslation();
  const {
    documentsRef, activePathRef, setDocuments, setActivePath, editorRef, saveDocument,
    activeDocument, saveActive, saveAll, openFile, requestCloseDocument, requestCloseDocuments,
  } = editorDocuments;
  const [pendingEncodingReopen, setPendingEncodingReopen] = useState<PendingEncodingReopen | null>(null);
  const [tabSize, setTabSize] = useState(2);
  const [textContextMenu, setTextContextMenu] = useState<ContextMenuPosition | null>(null);
  const [statusMenuKind, setStatusMenuKind] = useState<"spaces" | "language" | "encoding" | null>(null);
  const [quickOpenOpen, setQuickOpenOpen] = useState(false);
  const [quickOpenQuery, setQuickOpenQuery] = useState("");
  const [quickOpenSuggestions, setQuickOpenSuggestions] = useState<string[]>([]);
  const [positionOpen, setPositionOpen] = useState(false);
  const [positionLine, setPositionLine] = useState("1");
  const [positionColumn, setPositionColumn] = useState("1");
  const quickOpenTokenRef = useRef(0);
  const [cursor, setCursor] = useState({ line: 1, column: 1 });
  const programmaticEditorValueRef = useRef<string | null>(null);
  const saveActiveRef = useRef<() => void>(() => {});
  const saveAllRef = useRef<() => void>(() => {});

  useEffect(() => {
    if (!open || !quickOpenOpen) {
      setQuickOpenSuggestions([]);
      return;
    }
    const normalized = normalizeRemotePath(quickOpenQuery || "/");
    const directory = normalized.endsWith("/")
      ? normalized
      : remoteDirname(normalized);
    const token = ++quickOpenTokenRef.current;
    const timer = window.setTimeout(async () => {
      try {
        const items = await fileService.list(directory);
        if (token !== quickOpenTokenRef.current) return;
        const fragment = normalized.endsWith("/")
          ? ""
          : remoteBasename(normalized).toLowerCase();
        const filtered = items
          .filter((item) => !fragment || item.name.toLowerCase().includes(fragment))
          .sort((left, right) => Number(right.is_dir) - Number(left.is_dir) || left.name.localeCompare(right.name));
        const directories = filtered.filter((item) => item.is_dir);
        const files = filtered.filter((item) => !item.is_dir);
        const candidates = fragment
          ? [...files, ...directories].slice(0, 24)
          : [...directories.slice(0, 16), ...files.slice(0, 8)].slice(0, 24);
        setQuickOpenSuggestions(candidates.map((item) => (item.is_dir ? `${item.path}/` : item.path)));
      } catch {
        if (token === quickOpenTokenRef.current) {
          setQuickOpenSuggestions([]);
        }
      }
    }, 120);
    return () => window.clearTimeout(timer);
  }, [fileService, open, quickOpenOpen, quickOpenQuery, uuid]);

  const downloadDocument = useCallback(
    (path: string) => {
      const editorDocument = documentsRef.current.find((item) => item.path === path);
      if (!editorDocument) return;
      const anchor = window.document.createElement("a");
      anchor.href = fileDownloadUrl(uuid, path);
      anchor.download = editorDocument.name;
      window.document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
    },
    [documentsRef, uuid],
  );

  const closeModePaths = useCallback((path: string, mode: "current" | "others" | "left" | "right") => {
    const current = documentsRef.current;
    const index = current.findIndex((document) => document.path === path);
    if (index < 0) return [];
    if (mode === "current") return [path];
    if (mode === "others") {
      return current.filter((_, itemIndex) => itemIndex !== index).map((document) => document.path);
    }
    if (mode === "left") {
      return current.slice(0, index).map((document) => document.path);
    }
    return current.slice(index + 1).map((document) => document.path);
  }, [documentsRef]);

  const requestCloseMode = useCallback(
    (path: string, mode: "current" | "others" | "left" | "right") => {
      requestCloseDocuments(closeModePaths(path, mode));
    },
    [closeModePaths, requestCloseDocuments],
  );

  const handleDocumentDragEnd = useCallback((event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    setDocuments((current) => {
      const from = current.findIndex((document) => document.path === active.id);
      const to = current.findIndex((document) => document.path === over.id);
      if (from < 0 || to < 0) return current;
      const next = [...current];
      const [moved] = next.splice(from, 1);
      next.splice(to, 0, moved);
      return next;
    });
  }, [setDocuments]);

  const copyDocumentPath = useCallback(async (path: string) => {
    const copied = await copyTextToClipboard(formatClipboardPath(path));
    if (copied) {
      toast.success(t("file_manager.copy_path_success", "Path copied"));
    } else {
      toast.error(t("file_manager.copy_path_failed", "Could not copy path"));
    }
  }, [t]);

  const buildTabContextMenuItems = useCallback(
    (path: string | null): ContextMenuItemConfig[] => {
      if (!path) return [];
      const current = documentsRef.current;
      const document = current.find((item) => item.path === path);
      const index = current.findIndex((item) => item.path === path);
      if (!document || index < 0) return [];
      const dirty = document.content !== document.savedContent;
      return [
        {
          key: "save",
          label: t("file_manager.editor.save", "Save"),
          icon: <Save size={14} />,
          disabled: document.kind !== "text" || !dirty,
          onSelect: () => void saveDocument(path),
        },
        {
          key: "download",
          label: t("file_manager.download", "Download"),
          icon: <Download size={14} />,
          onSelect: () => downloadDocument(path),
        },
        {
          key: "copy-path",
          label: t("file_manager.copy_path", "Copy path"),
          icon: <Copy size={14} />,
          onSelect: () => void copyDocumentPath(path),
        },
        {
          key: "close-others",
          label: t("file_manager.editor.close_others", "Close Others"),
          separatorBefore: true,
          disabled: current.length <= 1,
          submenu: [
            {
              key: "close-others",
              label: t("file_manager.editor.close_others", "Close Others"),
              disabled: current.length <= 1,
              onSelect: () => requestCloseMode(path, "others"),
            },
            {
              key: "close-left",
              label: t("file_manager.editor.close_left", "Close Left"),
              disabled: index === 0,
              onSelect: () => requestCloseMode(path, "left"),
            },
            {
              key: "close-right",
              label: t("file_manager.editor.close_right", "Close Right"),
              disabled: index === current.length - 1,
              onSelect: () => requestCloseMode(path, "right"),
            },
          ],
        },
        {
          key: "close-current",
          label: t("file_manager.editor.close_tab", "Close Tab"),
          icon: <X size={14} />,
          destructive: true,
          onSelect: () => requestCloseDocument(path),
        },
      ];
    },
    [copyDocumentPath, documentsRef, downloadDocument, requestCloseDocument, requestCloseMode, saveDocument, t],
  );

  const switchDocument = useCallback((direction: number) => {
    const current = documentsRef.current;
    if (current.length < 2) return;
    const index = current.findIndex((document) => document.path === activePathRef.current);
    const next = (Math.max(index, 0) + direction + current.length) % current.length;
    setActivePath(current[next].path);
  }, [activePathRef, documentsRef, setActivePath]);

  const switchDocumentRef = useRef<(direction: number) => void>(() => {});
  const editorStateRef = useRef({ hasSelection: false, canUndo: false, canRedo: false });
  saveActiveRef.current = () => void saveActive();
  saveAllRef.current = () => void saveAll();
  switchDocumentRef.current = switchDocument;

  const updateEditorState = useCallback(() => {
    const editor = editorRef.current;
    if (!editor) return;
    const model = editor.getModel();
    editorStateRef.current = {
      hasSelection: !editor.getSelection()?.isEmpty(),
      canUndo: typeof model?.canUndo === "function" ? model.canUndo() : false,
      canRedo: typeof model?.canRedo === "function" ? model.canRedo() : false,
    };
  }, [editorRef]);

  const handleEditorMount = useCallback<OnMount>((editor) => {
    editorRef.current = editor;
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => saveActiveRef.current());
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyMod.Shift | monaco.KeyCode.KeyS, () => saveAllRef.current());
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Tab, () => switchDocumentRef.current(1));
    editor.onDidChangeCursorPosition((event) => {
      setCursor({ line: event.position.lineNumber, column: event.position.column });
    });
    editor.onDidChangeCursorSelection(updateEditorState);
    editor.onDidChangeModelContent(updateEditorState);
    updateEditorState();
    const editorDom = editor.getDomNode();
    const handleContextMenu = (event: MouseEvent) => {
      event.preventDefault();
      event.stopPropagation();
      updateEditorState();
      setTextContextMenu({ x: event.clientX, y: event.clientY });
    };
    editorDom?.addEventListener("contextmenu", handleContextMenu);
    editor.onDidDispose(() => {
      editorDom?.removeEventListener("contextmenu", handleContextMenu);
    });
  }, [editorRef, updateEditorState]);

  const runEditorCommand = useCallback((commandId: string) => {
    const editor = editorRef.current;
    if (!editor) return;
    editor.focus();
    editor.trigger("context-menu", commandId, null);
    setTextContextMenu(null);
  }, [editorRef]);

  const openQuickPath = useCallback(async (path: string) => {
    const normalized = normalizeRemotePath(path.trim());
    if (!normalized || normalized === "/") return;
    try {
      const file = await fileService.stat(normalized);
      await openFile(file);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("file_manager.load_failed", "Failed to load file"));
    }
  }, [fileService, openFile, t]);

  const openPositionDialog = useCallback(() => {
    setPositionLine(String(cursor.line));
    setPositionColumn(String(cursor.column));
    setPositionOpen(true);
  }, [cursor.column, cursor.line]);

  const submitPosition = useCallback(() => {
    const editor = editorRef.current;
    const model = editor?.getModel();
    if (!editor || !model) return;
    const requestedLine = Number.parseInt(positionLine, 10);
    const requestedColumn = Number.parseInt(positionColumn, 10);
    if (!Number.isFinite(requestedLine) || !Number.isFinite(requestedColumn)) return;
    const lineNumber = Math.min(Math.max(1, requestedLine), model.getLineCount());
    const column = Math.min(Math.max(1, requestedColumn), model.getLineMaxColumn(lineNumber));
    editor.setPosition({ lineNumber, column });
    editor.revealPositionInCenter({ lineNumber, column });
    editor.focus();
    setCursor({ line: lineNumber, column });
    setPositionOpen(false);
  }, [editorRef, positionColumn, positionLine]);

  const buildTextContextMenuItems = useCallback((): ContextMenuItemConfig[] => {
    const { hasSelection, canUndo, canRedo } = editorStateRef.current;
    return [
      {
        key: "cut",
        label: t("file_manager.editor.cut", "Cut"),
        icon: <Scissors size={14} />,
        disabled: !hasSelection,
        onSelect: () => runEditorCommand("editor.action.clipboardCutAction"),
      },
      {
        key: "copy",
        label: t("file_manager.editor.copy", "Copy"),
        icon: <Clipboard size={14} />,
        disabled: !hasSelection,
        onSelect: () => runEditorCommand("editor.action.clipboardCopyAction"),
      },
      {
        key: "paste",
        label: t("file_manager.editor.paste", "Paste"),
        icon: <SquareStack size={14} />,
        onSelect: () => runEditorCommand("editor.action.clipboardPasteAction"),
      },
      {
        key: "undo",
        label: t("file_manager.editor.undo", "Undo"),
        icon: <Undo2 size={14} />,
        disabled: !canUndo,
        separatorBefore: true,
        onSelect: () => runEditorCommand("undo"),
      },
      {
        key: "redo",
        label: t("file_manager.editor.redo", "Redo"),
        icon: <Redo2 size={14} />,
        disabled: !canRedo,
        onSelect: () => runEditorCommand("redo"),
      },
      {
        key: "select-all",
        label: t("file_manager.editor.select_all", "Select All"),
        icon: <FileText size={14} />,
        separatorBefore: true,
        onSelect: () => runEditorCommand("editor.action.selectAll"),
      },
    ];
  }, [runEditorCommand, t]);

  const openStatusMenu = useCallback((kind: "spaces" | "language" | "encoding", event: ReactMouseEvent<HTMLButtonElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    openContextMenu({
      clientX: rect.left,
      clientY: rect.bottom + 2,
      preventDefault: () => {},
    });
    setStatusMenuKind(kind);
  }, [openContextMenu]);

  const setActiveLanguage = useCallback((language: string) => {
    const path = activePathRef.current;
    if (!path) return;
    setDocuments((current) =>
      current.map((document) => (document.path === path ? { ...document, language } : document)),
    );
    const model = editorRef.current?.getModel();
    if (model) monaco.editor.setModelLanguage(model, language);
  }, [activePathRef, editorRef, setDocuments]);

  const reopenDocumentWithEncoding = useCallback((path: string, encoding: RemoteTextEncoding) => {
    const document = documentsRef.current.find((item) => item.path === path);
    if (!document || document.kind !== "text" || !document.sourceBytes) return;
    try {
      const content = decodeRemoteTextBytes(document.sourceBytes, encoding);
      setDocuments((current) =>
        current.map((item) =>
          item.path === path
            ? { ...item, content, savedContent: content, encoding }
            : item,
        ),
      );
      if (activePathRef.current === path) {
        programmaticEditorValueRef.current = content;
        editorRef.current?.getModel()?.setValue(content);
        window.queueMicrotask(() => {
          if (programmaticEditorValueRef.current === content) {
            programmaticEditorValueRef.current = null;
          }
        });
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("file_manager.editor.encoding_failed", "Unable to decode with this encoding"));
    }
  }, [activePathRef, documentsRef, editorRef, setDocuments, t]);

  const requestReopenWithEncoding = useCallback((encoding: RemoteTextEncoding) => {
    const path = activePathRef.current;
    if (!path) return;
    const document = documentsRef.current.find((item) => item.path === path);
    if (!document || document.kind !== "text") return;
    if (document.content !== document.savedContent) {
      setPendingEncodingReopen({ path, encoding });
      return;
    }
    reopenDocumentWithEncoding(path, encoding);
  }, [activePathRef, documentsRef, reopenDocumentWithEncoding]);

  const saveWithEncoding = useCallback(async (encoding: RemoteTextEncoding) => {
    const path = activePathRef.current;
    if (!path) return;
    await saveDocument(path, encoding);
  }, [activePathRef, saveDocument]);

  const confirmReopenWithEncoding = useCallback(() => {
    const pending = pendingEncodingReopen;
    if (!pending) return;
    setPendingEncodingReopen(null);
    reopenDocumentWithEncoding(pending.path, pending.encoding);
  }, [pendingEncodingReopen, reopenDocumentWithEncoding]);

  const buildStatusContextMenuItems = useCallback((): ContextMenuItemConfig[] => {
    if (statusMenuKind === "spaces") {
      return [2, 4, 8].map((size) => ({
        key: `spaces-${size}`,
        label: `${size} spaces`,
        icon: tabSize === size ? <Check size={14} /> : <span className="inline-block w-[14px]" />,
        onSelect: () => setTabSize(size),
      }));
    }
    if (statusMenuKind === "language") {
      return supportedLanguages.map((language) => ({
        key: language,
        label: language,
        icon: activeDocument?.language === language
          ? <Check size={14} />
          : <span className="inline-block w-[14px]" />,
        onSelect: () => setActiveLanguage(language),
      }));
    }
    if (statusMenuKind === "encoding") {
      const encodingChoices = (action: "reopen" | "save"): ContextMenuItemConfig[] =>
        REMOTE_TEXT_ENCODINGS.map((encoding) => ({
          key: `${action}-${encoding.value}`,
          label: encoding.label,
          icon: activeDocument?.encoding === encoding.value
            ? <Check size={14} />
            : <span className="inline-block w-[14px]" />,
          onSelect: () => {
            if (action === "reopen") {
              requestReopenWithEncoding(encoding.value);
            } else {
              void saveWithEncoding(encoding.value);
            }
          },
        }));
      const encodingDisabled = !activeDocument || activeDocument.kind !== "text";
      return [
        {
          key: "encoding-reopen",
          label: t("file_manager.editor.reopen_with_encoding", "Reopen with Encoding"),
          icon: <RotateCcw size={14} />,
          disabled: encodingDisabled,
          submenu: encodingChoices("reopen"),
        },
        {
          key: "encoding-save",
          label: t("file_manager.editor.save_with_encoding", "Save with Encoding"),
          icon: <Save size={14} />,
          disabled: encodingDisabled,
          separatorBefore: true,
          submenu: encodingChoices("save"),
        },
      ];
    }
    return [];
  }, [activeDocument, requestReopenWithEncoding, saveWithEncoding, statusMenuKind, setActiveLanguage, tabSize, t]);

  useEffect(() => {
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      if (documentsRef.current.some((document) => document.content !== document.savedContent)) {
        event.preventDefault();
        event.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [documentsRef]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key === "`") {
        event.preventDefault();
        setTerminalOpen((value) => !value);
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "p") {
        event.preventDefault();
        setQuickOpenQuery(activePathRef.current ?? "");
        setQuickOpenOpen(true);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [activePathRef, setTerminalOpen]);


  return {
    tabSize, cursor, textContextMenu, setTextContextMenu, statusMenuKind, setStatusMenuKind,
    pendingEncodingReopen, setPendingEncodingReopen, confirmReopenWithEncoding,
    quickOpenOpen, setQuickOpenOpen, quickOpenQuery, setQuickOpenQuery, quickOpenSuggestions,
    positionOpen, setPositionOpen, positionLine, setPositionLine, positionColumn, setPositionColumn,
    handleDocumentDragEnd, handleEditorMount,
    buildTabContextMenuItems, buildTextContextMenuItems, buildStatusContextMenuItems,
    openStatusMenu, openQuickPath, openPositionDialog, submitPosition,
    programmaticEditorValueRef,
  };
}
