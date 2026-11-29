import Editor, { type OnMount } from "@monaco-editor/react";
import type { EditorDocument } from "./FileEditorTabs";

export function FileMonacoEditor({activeDocument, uuid, handleEditorMount, onChange, fontFamily, showMinimap, tabSize, wordWrap}: {
  activeDocument: EditorDocument;
  uuid: string;
  handleEditorMount: OnMount;
  onChange: (value: string | undefined) => void;
  fontFamily: string;
  showMinimap: boolean;
  tabSize: number;
  wordWrap: boolean;
}) {
  return (
    <Editor
      height={activeDocument.conflict ? "calc(100% - 2rem)" : "100%"}
      theme="vs-dark"
      path={`${uuid}:${activeDocument.path}`}
      language={activeDocument.language}
      value={activeDocument.content}
      keepCurrentModel
      onMount={handleEditorMount}
      onChange={onChange}
      options={{
        automaticLayout: true,
        fontFamily,
        fontSize: 14,
        lineHeight: 21,
        minimap: { enabled: showMinimap, renderCharacters: false, maxColumn: 100 },
        overviewRulerBorder: false,
        padding: { top: 8 },
        renderWhitespace: "selection",
        scrollBeyondLastLine: false,
        smoothScrolling: true,
        tabSize,
        wordWrap: wordWrap ? "on" : "off",
        contextmenu: false,
      }}
    />
  );
}
