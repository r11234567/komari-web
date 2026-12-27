import { type EditorDocument } from "./FileEditorTabs";
import { type OnMount } from "@monaco-editor/react";
import {
    useCallback,
    useEffect,
    useMemo,
    useRef,
    useState
} from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { FileEditConflict, useRemoteFileService } from "./useRemoteFileService";
import {
    decodeRemoteTextBytes,
    detectRemoteTextEncoding,
    encodeRemoteTextBytes, languageFromPath,
    maxPreviewSizeForFile,
    previewKindForFile, remoteBasename, resolveSymlinkTargetPath, type RemoteFileInfo,
    type RemoteTextEncoding
} from "./fileManagerApi";
import {
  InFlightPathTracker,
  matchesRemovedRemotePath,
  prunePendingCloseOnRemove,
  remapPendingCloseOnRename,
  remapRenamedRemotePath,
  type EditorPendingClose,
} from "./fileEditorRenameState";
import { monaco } from "./monacoSetup";


type PendingClose = EditorPendingClose;


export function useFileEditorDocuments({
  fileService, open, uuid, initialFile, initialLine, onOpenChange, onSaved, resetTabMenu, resetDialogView,
}: {
  fileService: ReturnType<typeof useRemoteFileService>;
  open: boolean;
  uuid: string;
  initialFile: RemoteFileInfo | null;
  initialLine: number;
  onOpenChange: (open: boolean) => void;
  onSaved?: () => void;
  resetTabMenu: () => void;
  resetDialogView: () => void;
}) {
  const { t } = useTranslation();
  const [documents, setDocuments] = useState<EditorDocument[]>([]);
  const [rangePath, setRangePath] = useState<string>();
  const [reloadEditPath, setReloadEditPath] = useState<string>();
  const [activePath, setActivePath] = useState<string | null>(null);
  const [pendingClose, setPendingClose] = useState<PendingClose>(null);
  const [savingPaths, setSavingPaths] = useState<Set<string>>(new Set());
  const editorRef = useRef<Parameters<OnMount>[0] | null>(null);
  const documentsRef = useRef<EditorDocument[]>([]);
  const activePathRef = useRef<string | null>(null);
  const openingPathsRef = useRef<Set<string>>(new Set());
  const activeReadsRef = useRef(new InFlightPathTracker());
  const activeSavesRef = useRef(new InFlightPathTracker());
  const savingPathsRef = useRef<Set<string>>(new Set());
  const openedInitialRef = useRef("");
  const openChangeRef = useRef(onOpenChange);
  documentsRef.current = documents;
  activePathRef.current = activePath;
  openChangeRef.current = onOpenChange;

  const activeDocument = useMemo(
    () => documents.find((document) => document.path === activePath) ?? null,
    [activePath, documents],
  );
  const dirtyDocuments = useMemo(
    () => documents.filter((document) => document.content !== document.savedContent),
    [documents],
  );
  const openFile = useCallback(
    async (file: RemoteFileInfo, line = 1, depth = 0) => {
      if (file.is_dir) return;
      if (file.is_symlink && file.target) {
        const targetPath = resolveSymlinkTargetPath(file);
        if (!targetPath || openingPathsRef.current.has(targetPath)) return;
        if (depth > 4) return;
        try {
          const target = await fileService.stat(targetPath);
          await openFile(target, line, depth + 1);
        } catch (error) {
          toast.error(error instanceof Error ? error.message : t("file_manager.load_failed", "Failed to load file"));
        }
        return;
      }
      if (openingPathsRef.current.has(file.path)) return;
      const existing = documentsRef.current.find((document) => document.path === file.path);
      if (existing) {
        setActivePath(file.path);
        window.setTimeout(() => {
          editorRef.current?.revealLineInCenter(line);
          editorRef.current?.setPosition({ lineNumber: line, column: 1 });
        }, 0);
        return;
      }
      const maxPreviewSize = maxPreviewSizeForFile(file.path);
      if (file.size > maxPreviewSize) {
        const document: EditorDocument = {
          path: file.path,
          name: file.name || remoteBasename(file.path),
          content: "",
          savedContent: "",
          language: "plaintext",
          contentType: "",
          encoding: "utf-8",
          kind: "too-large",
          size: file.size,
        };
        setDocuments((current) => [...current, document]);
        setActivePath(document.path);
        return;
      }

      openingPathsRef.current.add(file.path);
      const readToken = activeReadsRef.current.track(file.path);
      try {
        const extensionKind = previewKindForFile(file.path);
        if (extensionKind !== "text") {
          const document: EditorDocument = {
            path: file.path,
            name: file.name || remoteBasename(file.path),
            content: "",
            savedContent: "",
            language: "plaintext",
            contentType: "",
            encoding: "utf-8",
            kind: extensionKind,
            size: file.size,
          };
          setDocuments((current) => [...current, document]);
          setActivePath(document.path);
          return;
        }

        const placeholder: EditorDocument = {
          path: file.path,
          name: file.name || remoteBasename(file.path),
          content: "",
          savedContent: "",
          language: languageFromPath(file.path),
          contentType: "",
          encoding: "utf-8",
          kind: "text",
          size: file.size,
          loading: true,
        };
        setDocuments((current) => [...current, placeholder]);
        setActivePath(placeholder.path);

        const result = await fileService.read(file.path);
        const sourceBytes = result.bytes;
        const encoding = detectRemoteTextEncoding(sourceBytes);
        const content = decodeRemoteTextBytes(sourceBytes, encoding);
        const currentPath = activeReadsRef.current.resolve(readToken, file.path);
        setDocuments((current) =>
          current.map((item) =>
            item.path === currentPath
              ? {
                  ...item,
                  content,
                  savedContent: content,
                  contentType: result.content_type,
                  encoding,
                  sourceBytes,
                  kind: "text",
                  size: result.size,
                  loading: false,
                }
              : item,
          ),
        );
        window.setTimeout(() => {
          editorRef.current?.revealLineInCenter(line);
          editorRef.current?.setPosition({ lineNumber: line, column: 1 });
        }, 60);
      } catch (error) {
        const currentPath = activeReadsRef.current.resolve(readToken, file.path);
        const message = error instanceof Error ? error.message : t("file_manager.load_failed", "Failed to load file");
        const sizeLimitError = /exceeds.*limit|too large|too_big/i.test(message);
        setDocuments((current) =>
          current.map((item) =>
            item.path === currentPath
              ? {
                  ...item,
                  kind: sizeLimitError ? "too-large" : "error",
                  loading: false,
                  errorMessage: message,
                }
              : item,
          ),
        );
        toast.error(message);
      } finally {
        const currentPath = activeReadsRef.current.resolve(readToken, file.path);
        activeReadsRef.current.release(readToken);
        openingPathsRef.current.delete(file.path);
        openingPathsRef.current.delete(currentPath);
      }
    },
    [fileService, t],
  );

  useEffect(() => {
    if (!open || !initialFile) return;
    const key = `${uuid}:${initialFile.path}:${initialLine}`;
    if (openedInitialRef.current === key) return;
    openedInitialRef.current = key;
    void openFile(initialFile, initialLine);
  }, [initialFile, initialLine, open, openFile, uuid]);

  useEffect(() => {
    if (!open) {
      openedInitialRef.current = "";
    }
  }, [open]);

  const saveDocument = useCallback(
    async (path: string, encodingOverride?: RemoteTextEncoding) => {
      const document = documentsRef.current.find((item) => item.path === path);
      if (!document || document.kind !== "text") {
        return true;
      }
      const targetEncoding = encodingOverride ?? document.encoding;
      const dirty = document.content !== document.savedContent;
      if (!dirty && encodingOverride === undefined) return true;
      if (savingPathsRef.current.has(path)) {
        return false;
      }
      const contentToSave = document.content;
      if (!document.sourceBytes || document.conflict) return false;
      const saveToken = activeSavesRef.current.track(path);
      savingPathsRef.current = activeSavesRef.current.values();
      setSavingPaths(new Set(savingPathsRef.current));
      try {
        const encodedBytes = await encodeRemoteTextBytes(contentToSave, targetEncoding);
        await fileService.saveEdit(path, document.sourceBytes, encodedBytes);
        const currentPath = activeSavesRef.current.resolve(saveToken, path);
        setDocuments((current) =>
          current.map((item) =>
            item.path === currentPath
              ? {
                  ...item,
                  encoding: targetEncoding,
                  sourceBytes: encodedBytes,
                  size: encodedBytes.byteLength,
                  savedContent: contentToSave,
                }
              : item,
          ),
        );
        onSaved?.();
        toast.success(t("file_manager.editor.saved", "File saved"));
        return true;
      } catch (error) {
        const currentPath = activeSavesRef.current.resolve(saveToken, path);
        if (error instanceof FileEditConflict) {
          setDocuments((current) => current.map((item) => item.path === currentPath ? { ...item, conflict: true } : item));
          toast.error(t("file_manager.editor.edit_conflict"));
          return false;
        }
        toast.error(error instanceof Error ? error.message : t("file_manager.save_failed", "Failed to save file"));
        return false;
      } finally {
        activeSavesRef.current.release(saveToken);
        savingPathsRef.current = activeSavesRef.current.values();
        setSavingPaths(new Set(savingPathsRef.current));
      }
    },
    [fileService, onSaved, t],
  );

  const reloadConflictedFile = useCallback(async (path: string) => {
    setReloadEditPath(undefined);
    const reloadToken = activeReadsRef.current.track(path);
    try {
      const result = await fileService.read(path);
      const encoding = detectRemoteTextEncoding(result.bytes);
      const content = decodeRemoteTextBytes(result.bytes, encoding);
      const currentPath = activeReadsRef.current.resolve(reloadToken, path);
      setDocuments((current) => current.map((item) => item.path === currentPath && item.conflict ? {
        ...item, sourceBytes: result.bytes, content, savedContent: content, encoding,
        size: result.size, contentType: result.content_type, conflict: false,
      } : item));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("file_manager.load_failed"));
    } finally {
      activeReadsRef.current.release(reloadToken);
    }
  }, [fileService, t]);

  const saveActive = useCallback(async () => {
    if (activePathRef.current) {
      await saveDocument(activePathRef.current);
    }
  }, [saveDocument]);

  const saveAll = useCallback(async () => {
    for (const document of documentsRef.current) {
      if (document.content !== document.savedContent) {
        const saved = await saveDocument(document.path);
        if (!saved) return false;
      }
    }
    return true;
  }, [saveDocument]);

  const disposeDocumentModels = useCallback(
    (paths: string[]) => {
      for (const path of paths) {
        const model = monaco.editor.getModel(monaco.Uri.parse(`${uuid}:${path}`));
        model?.dispose();
      }
    },
    [uuid],
  );

  const closeDocumentsNow = useCallback((paths: string[]) => {
    const pathSet = new Set(paths);
    const current = documentsRef.current;
    const next = current.filter((document) => !pathSet.has(document.path));
    setDocuments(next);
    const active = activePathRef.current;
    if (next.length > 0 && active && pathSet.has(active)) {
      const index = current.findIndex((document) => document.path === active);
      setActivePath(next[Math.min(index, next.length - 1)]?.path ?? null);
    } else if (next.length === 0) {
      setActivePath(null);
      setPendingClose(null);
      resetTabMenu();
    }
    window.setTimeout(() => disposeDocumentModels(paths), 0);
  }, [resetTabMenu, disposeDocumentModels]);

  const closeDocumentNow = useCallback(
    (path: string) => closeDocumentsNow([path]),
    [closeDocumentsNow],
  );

  const handleFileRenamed = useCallback((source: string, destination: string) => {
    const affectedPaths = documentsRef.current
      .filter((document) => remapRenamedRemotePath(document.path, source, destination) !== document.path)
      .map((document) => document.path);
    const savesChanged = activeSavesRef.current.remapAll(source, destination);
    activeReadsRef.current.remapAll(source, destination);
    if (openingPathsRef.current.size > 0) {
      const remappedOpening = new Set<string>();
      for (const openingPath of openingPathsRef.current) {
        remappedOpening.add(remapRenamedRemotePath(openingPath, source, destination));
      }
      openingPathsRef.current = remappedOpening;
    }
    if (savesChanged) {
      savingPathsRef.current = activeSavesRef.current.values();
      setSavingPaths(new Set(savingPathsRef.current));
    }
    setDocuments((current) =>
      current.map((document) => {
        const nextPath = remapRenamedRemotePath(document.path, source, destination);
        if (nextPath !== document.path) {
          return { ...document, path: nextPath, name: remoteBasename(nextPath) };
        }
        return document;
      }),
    );
    const active = activePathRef.current;
    if (active) {
      const nextActive = remapRenamedRemotePath(active, source, destination);
      if (nextActive !== active) {
        setActivePath(nextActive);
      }
    }
    setPendingClose((current) => remapPendingCloseOnRename(current, source, destination));
    setRangePath((current) => current ? remapRenamedRemotePath(current, source, destination) : current);
    setReloadEditPath((current) => current ? remapRenamedRemotePath(current, source, destination) : current);
    if (affectedPaths.length > 0) {
      window.setTimeout(() => disposeDocumentModels(affectedPaths), 0);
    }
  }, [disposeDocumentModels]);

  const handleFilesRemoved = useCallback((paths: string[]) => {
    const current = documentsRef.current;
    const next = current.filter((document) => !matchesRemovedRemotePath(document.path, paths));
    setDocuments(next);
    const active = activePathRef.current;
    if (active && !next.some((document) => document.path === active)) {
      const removedIndex = current.findIndex((document) => document.path === active);
      setActivePath(next[Math.min(Math.max(removedIndex, 0), next.length - 1)]?.path ?? null);
    }
    setPendingClose((currentPending) => prunePendingCloseOnRemove(currentPending, paths));
    setRangePath((currentRange) =>
      currentRange && matchesRemovedRemotePath(currentRange, paths) ? undefined : currentRange,
    );
    setReloadEditPath((currentReload) =>
      currentReload && matchesRemovedRemotePath(currentReload, paths) ? undefined : currentReload,
    );
    window.setTimeout(() => disposeDocumentModels(paths), 0);
  }, [disposeDocumentModels]);

  const requestCloseDocument = useCallback((path: string) => {
    const document = documentsRef.current.find((item) => item.path === path);
    if (document && document.content !== document.savedContent) {
      setPendingClose({ kind: "tab", path });
      return;
    }
    closeDocumentNow(path);
  }, [closeDocumentNow]);

  const requestCloseDocuments = useCallback(
    (paths: string[]) => {
      const targets = paths.filter((path) =>
        documentsRef.current.some((document) => document.path === path),
      );
      if (targets.length === 0) return;
      const dirty = targets.some((path) => {
        const document = documentsRef.current.find((item) => item.path === path);
        return document ? document.content !== document.savedContent : false;
      });
      if (dirty) {
        setPendingClose({ kind: "tabs", paths: targets });
        return;
      }
      closeDocumentsNow(targets);
    },
    [closeDocumentsNow],
  );

  const closeDialogNow = useCallback(() => {
    const paths = documentsRef.current.map((document) => document.path);
    setDocuments([]);
    setActivePath(null);
    setPendingClose(null);
    resetDialogView();
    resetTabMenu();
    window.setTimeout(() => disposeDocumentModels(paths), 0);
    openChangeRef.current(false);
  }, [resetDialogView, resetTabMenu, disposeDocumentModels]);

  const requestCloseDialog = useCallback(() => {
    if (documentsRef.current.some((document) => document.content !== document.savedContent)) {
      setPendingClose({ kind: "dialog" });
      return;
    }
    closeDialogNow();
  }, [closeDialogNow]);

  const confirmSaveAndClose = useCallback(async () => {
    if (!pendingClose) return;
    if (pendingClose.kind === "tab") {
      if (await saveDocument(pendingClose.path)) {
        closeDocumentNow(pendingClose.path);
        setPendingClose(null);
      }
      return;
    }
    if (pendingClose.kind === "tabs") {
      for (const path of pendingClose.paths) {
        if (!(await saveDocument(path))) return;
      }
      closeDocumentsNow(pendingClose.paths);
      setPendingClose(null);
      return;
    }
    if (await saveAll()) {
      closeDialogNow();
    }
  }, [closeDialogNow, closeDocumentNow, closeDocumentsNow, pendingClose, saveAll, saveDocument]);

  const confirmDiscardAndClose = useCallback(() => {
    if (!pendingClose) return;
    if (pendingClose.kind === "tab") {
      closeDocumentNow(pendingClose.path);
      setPendingClose(null);
      return;
    }
    if (pendingClose.kind === "tabs") {
      closeDocumentsNow(pendingClose.paths);
      setPendingClose(null);
      return;
    }
    closeDialogNow();
  }, [closeDialogNow, closeDocumentNow, closeDocumentsNow, pendingClose]);

  return {
    documents, setDocuments, activePath, setActivePath, documentsRef, activePathRef,
    activeDocument, dirtyDocuments, pendingClose, setPendingClose, savingPaths,
    rangePath, setRangePath, reloadEditPath, setReloadEditPath, reloadConflictedFile,
    editorRef, openFile, saveDocument, saveActive, saveAll, handleFileRenamed,
    handleFilesRemoved, requestCloseDocument, requestCloseDocuments, requestCloseDialog,
    confirmSaveAndClose, confirmDiscardAndClose,
  };
}
