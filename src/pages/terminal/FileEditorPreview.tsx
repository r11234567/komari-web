import { Braces, RotateCcw } from "lucide-react";
import { lazy, Suspense, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { fileDownloadUrl, fetchOfficePreviewUrl, formatFileSize, previewKindForFile } from "./fileManagerApi";
import type { EditorDocument } from "./FileEditorTabs";
import FileRangeViewer from "./FileRangeViewer";

const PDFPreview = lazy(() => import("./PDFPreview"));

export function FileEditorPreview({ open, uuid, activeDocument }: {
  open: boolean;
  uuid: string;
  activeDocument: EditorDocument | null;
}) {
  const { t } = useTranslation();
  const [officeConsent, setOfficeConsent] = useState<string | null>(null);
  const [officePreviewSrc, setOfficePreviewSrc] = useState<string | null>(null);
  const [officePreviewError, setOfficePreviewError] = useState<string | null>(null);

  const mediaUrl = activeDocument
    ? fileDownloadUrl(uuid, activeDocument.path, true)
    : "";

  useEffect(() => {
    if (!open || activeDocument?.kind !== "office" || officeConsent !== `${uuid}:${activeDocument.path}`) {
      setOfficePreviewSrc(null);
      setOfficePreviewError(null);
      return;
    }
    let cancelled = false;
    setOfficePreviewSrc(null);
    setOfficePreviewError(null);
    void fetchOfficePreviewUrl(uuid, activeDocument.path)
      .then((url) => {
        if (!cancelled) setOfficePreviewSrc(url);
      })
      .catch((error) => {
        if (!cancelled) {
          setOfficePreviewSrc(null);
          setOfficePreviewError(error instanceof Error ? error.message : "Failed to create Office preview");
        }
      });
    return () => {
      cancelled = true;
    };
  }, [activeDocument?.kind, activeDocument?.path, officeConsent, open, uuid]);

  useEffect(() => {
    setOfficeConsent(null);
  }, [open, uuid]);

  return (
    <>
    {activeDocument?.kind === "image" && (
      <div className="flex h-full items-center justify-center overflow-auto bg-[#1e1e1e] p-6">
        <img
          key={activeDocument.path}
          src={mediaUrl}
          alt={activeDocument.name}
          className="max-h-full max-w-full object-contain"
        />
      </div>
    )}
    {activeDocument?.kind === "audio" && (
      <div className="flex h-full items-center justify-center bg-[#1e1e1e] p-6">
        <audio key={activeDocument.path} controls src={mediaUrl} className="w-full max-w-2xl" />
      </div>
    )}
    {activeDocument?.kind === "video" && (
      <div className="flex h-full items-center justify-center bg-black p-4">
        <video key={activeDocument.path} controls src={mediaUrl} className="max-h-full max-w-full" />
      </div>
    )}
    {activeDocument?.kind === "pdf" && (
      <Suspense fallback={<div role="status" className="p-4">{t("loading")}</div>}>
        <PDFPreview key={mediaUrl} name={activeDocument.name} url={mediaUrl} />
      </Suspense>
    )}
    {activeDocument?.kind === "office" && (
      officeConsent !== `${uuid}:${activeDocument.path}` ? (
        <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-xs text-[#bbbbbb]">
          <p>{t("file_manager.editor.office_consent", "Online preview gives Microsoft temporary access to this file. Continue only if you agree to share it.")}</p>
          <button type="button" onClick={() => setOfficeConsent(`${uuid}:${activeDocument.path}`)} className="text-[#75beff] hover:underline">
            {t("file_manager.editor.office_allow", "Allow Microsoft preview for this file")}
          </button>
          <a href={fileDownloadUrl(uuid, activeDocument.path)} className="text-[#75beff] hover:underline">{t("file_manager.download", "Download")}</a>
        </div>
      ) : officePreviewError ? (
        <div className="flex h-full flex-col items-center justify-center gap-3 bg-[#1e1e1e] text-xs text-[#a7a7a7]">
          <Braces size={36} strokeWidth={1.25} />
          <span>{t("file_manager.editor.preview_failed", "Unable to preview this file")}</span>
          <a href={fileDownloadUrl(uuid, activeDocument.path)} className="text-xs text-[#75beff] hover:underline">
            {t("file_manager.download", "Download")}
          </a>
        </div>
      ) : officePreviewSrc ? (
        <iframe
          key={activeDocument.path}
          title={activeDocument.name}
          src={officePreviewSrc}
          sandbox="allow-scripts allow-same-origin allow-forms"
          referrerPolicy="no-referrer"
          className="h-full w-full border-0 bg-white"
        />
      ) : (
        <div className="flex h-full items-center justify-center bg-[#1e1e1e] text-xs text-[#bbbbbb]">
          <RotateCcw size={16} className="mr-2 animate-spin" />
          {t("file_manager.loading", "Loading...")}
        </div>
      )
    )}
    {activeDocument?.kind === "too-large" && previewKindForFile(activeDocument.path) === "text" && (
      <FileRangeViewer key={activeDocument.path} uuid={uuid} path={activeDocument.path} />
    )}
    {activeDocument?.kind === "too-large" && previewKindForFile(activeDocument.path) !== "text" && (
      <div className="flex h-full flex-col items-center justify-center gap-3 text-[#a7a7a7]">
        <Braces size={40} strokeWidth={1.25} />
        <span className="text-sm">{t("file_manager.editor.too_large_preview", "File is too large to preview")}</span>
        <span className="text-xs text-[#777]">{formatFileSize(activeDocument.size)}</span>
        <a href={fileDownloadUrl(uuid, activeDocument.path)} className="text-xs text-[#75beff] hover:underline">
          {t("file_manager.download", "Download")}
        </a>
      </div>
    )}
    {activeDocument?.kind === "error" && (
      <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center text-[#a7a7a7]">
        <Braces size={40} strokeWidth={1.25} />
        <span className="text-sm">{t("file_manager.editor.preview_failed", "Unable to preview this file")}</span>
        {activeDocument.errorMessage && (
          <span className="max-w-full truncate text-xs text-[#777]" title={activeDocument.errorMessage}>
            {activeDocument.errorMessage}
          </span>
        )}
        <a href={fileDownloadUrl(uuid, activeDocument.path)} className="text-xs text-[#75beff] hover:underline">
          {t("file_manager.download", "Download")}
        </a>
      </div>
    )}
    </>
  );
}
