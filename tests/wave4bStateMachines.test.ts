import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test, { type TestContext } from "node:test";
import vm from "node:vm";
import ts from "typescript";
import {
  ChunkUploadHttpError,
  CHUNK_SIZE,
  createChunkUploadTask,
  isRetryableChunkUploadError,
} from "../src/lib/chunkUpload.ts";
import {
  isInvalidMoveDestination,
  isWithinRemoteDirectory,
  isWindowsRemotePath,
  MIN_TRANSFER_CHUNK_SIZE,
  nextReducedTransferChunkSize,
  remotePathsEqual,
  resolveFailedTransferChunkSize,
} from "../src/pages/terminal/fileManagerApi.ts";
import {
  matchesRemovedRemotePath,
  prunePendingCloseOnRemove,
  remapPendingCloseOnRename,
  remapRenamedRemotePath,
} from "../src/pages/terminal/fileEditorRenameState.ts";
import { createTerminalEventAcknowledger } from "../src/utils/terminalTransport.ts";
import { isEditableKeyboardTarget } from "../src/utils/keyboardTarget.ts";
import { matchesAccept } from "../src/utils/uploadAccept.ts";

function readSource(relativePath: string) {
  return readFileSync(new URL(relativePath, import.meta.url), "utf8");
}

function loadPrepareChartData() {
  const code = ts.transpileModule(
    readSource("../src/pages/instance/loadChartProjection.ts"),
    { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } },
  ).outputText;
  const exports: Record<string, any> = {};
  vm.runInNewContext(code, {
    exports,
    require(name: string) {
      if (name === "react-i18next") return {};
      if (name === "@/utils/chartWindows") return { chartWindowHours: () => [] };
      if (name === "@/components/ui/chart") return {};
      if (name === "@/utils/metricSeries") {
        return {
          PING_LATENCY_METRIC: "ping.latency_ms",
          comparePingTaskOrder: () => 0,
          formatRemainingTags: () => "",
          isPingMetric: (key: string) => key.startsWith("ping."),
          metricSeriesColor: (i: number) => `color-${i}`,
          metricSeriesDataKey: (k: string) => k,
          metricSeriesKey: (k: string) => k,
          metricTags: () => ({}),
          metricTagsKey: () => "",
          pingTaskId: () => "",
          pingTaskName: (id: string) => id,
          getMetricLabel: (k: string) => k,
        };
      }
      if (name === "@/utils/unitHelper") return { formatBytes: (v: number) => `${v}B` };
      if (name === "@/utils/trafficDisplay") return { formatTraffic: (v: number) => `${v}GB` };
      if (name === "./loadChartCatalog") {
        return { MAX_REALTIME_POINTS: 300, fallbackCatalogMap: new Map() };
      }
      throw new Error(`Unexpected import ${name}`);
    },
  });
  return exports.prepareChartData as typeof import("../src/pages/instance/loadChartProjection.ts").prepareChartData;
}

function loadRemoteWatchSession(options: {
  ackErrors: unknown[];
  maxFailures?: number;
}) {
  const source = readSource("../src/api/connect/remote.ts");
  const code = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const ackCalls: bigint[] = [];
  let streamStarts = 0;
  const Code = { Canceled: 1, DeadlineExceeded: 4, Unavailable: 14, Unknown: 2, InvalidArgument: 3 };
  class ConnectError extends Error {
    code: number;
    rawMessage: string;
    constructor(message: string, code: number) {
      super(message);
      this.code = code;
      this.rawMessage = message;
    }
  }
  const exports: Record<string, any> = {};
  vm.runInNewContext(code, {
    exports,
    AbortController,
    AbortSignal,
    DOMException,
    Date,
    Math,
    TypeError,
    setTimeout,
    clearTimeout,
    require(name: string) {
      if (name === "./workspace") {
        return {
          workspaceAccess: async () => ({ headers: {}, signal: new AbortController().signal }),
          rememberWorkspaceSession: () => {},
          workspaceSessionAccess: (_id: string, signal: AbortSignal) => ({ signal, headers: {} }),
          workspaceSessionValid: () => true,
          forgetWorkspaceSession: () => {},
        };
      }
      if (name === "@bufbuild/protobuf/wkt") return { durationFromMs: (ms: number) => ms };
      if (name === "@connectrpc/connect") return { Code, ConnectError };
      if (name === "./client") {
        return {
          connectClients: {
            execution: { watchExecution: async function* () {} },
            webssh: {
              watchSession: async function* () {
                streamStarts += 1;
                yield { event: { sequence: 1n, event: { case: "output", value: new Uint8Array([65]) } } };
                await new Promise((resolve) => setTimeout(resolve, 60));
                yield { event: { sequence: 2n, event: { case: "closed", value: {} } } };
              },
            },
          },
          connectUnary: async () => {
            const callIndex = ackCalls.length;
            const err = options.ackErrors[callIndex];
            ackCalls.push(BigInt(callIndex + 1));
            if (err) throw err;
            return {};
          },
        };
      }
      if (name === "../../utils/terminalTransport") {
        return {
          createTerminalEventAcknowledger: (opts: Parameters<typeof createTerminalEventAcknowledger>[0]) =>
            createTerminalEventAcknowledger({
              ...opts,
              retryDelayMs: () => 5,
            }),
        };
      }
      if (name === "../../utils/credentialAction") return { resolveExecutionDefaults: (input: any) => input };
      if (name === "./deadline") return { DEFAULT_STREAM_DEADLINE_MS: 5_000 };
      if (name === "../../utils/reconnectBackoff") {
        return {
          RECONNECT_INITIAL_DELAY_MS: 1,
          RECONNECT_MAX_CONSECUTIVE_FAILURES: options.maxFailures ?? 3,
          computeReconnectDelayMs: () => 1,
          waitWithBackoff: async () => {},
        };
      }
      throw new Error(`Unexpected import ${name}`);
    },
  });
  return {
    watchRemoteSession: exports.watchRemoteSession as typeof import("../src/api/connect/remote.ts").watchRemoteSession,
    Code,
    ConnectError,
    ackErrors: options.ackErrors,
    ackCalls,
    getStreamStarts: () => streamStarts,
  };
}

test("M-49: trailing chunk <= 1 MiB downgrades from logical chunk size while small single-chunk files fast-reduce", () => {
  const logical = 25 * MIN_TRANSFER_CHUNK_SIZE;
  const multiChunkFileSize = logical + 512 * 1024;
  // Trailing 512 KiB chunk fails 413 -> use logical 25 MiB instead of 512 KiB.
  const failedTail = resolveFailedTransferChunkSize(logical, 512 * 1024, multiChunkFileSize);
  assert.equal(failedTail, logical);
  const nextTail = nextReducedTransferChunkSize(failedTail, logical);
  assert.equal(nextTail, 13 * MIN_TRANSFER_CHUNK_SIZE);

  // Single-chunk 2 MiB file fails 413 -> fast-reduce from 2 MiB directly to 1 MiB.
  const failedSingle = resolveFailedTransferChunkSize(logical, 2 * MIN_TRANSFER_CHUNK_SIZE, 2 * MIN_TRANSFER_CHUNK_SIZE);
  assert.equal(failedSingle, 2 * MIN_TRANSFER_CHUNK_SIZE);
  assert.equal(nextReducedTransferChunkSize(failedSingle, logical), MIN_TRANSFER_CHUNK_SIZE);

  // File <= 1 MiB cannot be split further.
  const failedTiny = resolveFailedTransferChunkSize(logical, 512 * 1024, 512 * 1024);
  assert.equal(failedTiny, 512 * 1024);
  assert.equal(nextReducedTransferChunkSize(failedTiny, logical), null);

  // Floor at 1 MiB terminates resizing cleanly.
  assert.equal(nextReducedTransferChunkSize(MIN_TRANSFER_CHUNK_SIZE, MIN_TRANSFER_CHUNK_SIZE), null);
});

test("M-71: rename and remove helpers remap exact/nested paths and pendingClose", () => {
  assert.equal(remapRenamedRemotePath("/etc/app.conf", "/etc/app.conf", "/etc/app.new.conf"), "/etc/app.new.conf");
  assert.equal(remapRenamedRemotePath("/opt/dir/a/b.ts", "/opt/dir", "/opt/dir2"), "/opt/dir2/a/b.ts");
  assert.equal(remapRenamedRemotePath("/opt/dir2/a.ts", "/opt/dir", "/opt/moved"), "/opt/dir2/a.ts");

  assert.deepEqual(
    remapPendingCloseOnRename({ kind: "tab", path: "/opt/dir/a.ts" }, "/opt/dir", "/opt/new"),
    { kind: "tab", path: "/opt/new/a.ts" },
  );
  assert.deepEqual(
    remapPendingCloseOnRename({ kind: "tabs", paths: ["/opt/dir/a.ts", "/other/b.ts"] }, "/opt/dir", "/opt/new"),
    { kind: "tabs", paths: ["/opt/new/a.ts", "/other/b.ts"] },
  );
  assert.deepEqual(remapPendingCloseOnRename({ kind: "dialog" }, "/a", "/b"), { kind: "dialog" });

  assert.equal(matchesRemovedRemotePath("/opt/dir/file.ts", ["/opt/dir"]), true);
  assert.equal(matchesRemovedRemotePath("/opt/dir2/file.ts", ["/opt/dir"]), false);
  assert.equal(prunePendingCloseOnRemove({ kind: "tab", path: "/opt/dir/file.ts" }, ["/opt/dir"]), null);
  assert.deepEqual(
    prunePendingCloseOnRemove({ kind: "tabs", paths: ["/opt/dir/a.ts", "/other/b.ts"] }, ["/opt/dir"]),
    { kind: "tab", path: "/other/b.ts" },
  );

  const editorHookSource = readSource("../src/pages/terminal/useFileEditorDocuments.ts");
  assert.match(editorHookSource, /activeSavesRef/);
  assert.match(editorHookSource, /remapPendingCloseOnRename/);
  assert.match(editorHookSource, /prunePendingCloseOnRemove/);
});

test("M-72: FileManagerPanel cancels and version-guards stale search requests", () => {
  const panelSource = readSource("../src/pages/terminal/FileManagerPanel.tsx");
  assert.match(panelSource, /searchVersionRef/);
  assert.match(panelSource, /searchAbortRef/);
  assert.match(panelSource, /cancelActiveSearch\(\)/);
  assert.match(panelSource, /searchVersionRef\.current !== version \|\| controller\.signal\.aborted/);
});

test("M-73: remote path equality and move validation are case-sensitive on POSIX and case-insensitive on Windows", () => {
  assert.equal(isWindowsRemotePath("C:/Users/demo"), true);
  assert.equal(isWindowsRemotePath("/tmp/Foo"), false);

  assert.equal(remotePathsEqual("/tmp/Foo", "/tmp/foo"), false);
  assert.equal(remotePathsEqual("/tmp/Foo/", "/tmp/Foo"), true);
  assert.equal(remotePathsEqual("C:/Users/Foo", "c:/users/foo/"), true);

  assert.equal(isWithinRemoteDirectory("/tmp/Foo/bar", "/tmp/foo"), false);
  assert.equal(isWithinRemoteDirectory("/tmp/foo/bar", "/tmp/foo"), true);
  assert.equal(isWithinRemoteDirectory("C:/Foo/bar", "c:/foo"), true);
  assert.equal(isInvalidMoveDestination("/tmp/Foo", "/tmp/foo"), false);
  assert.equal(isInvalidMoveDestination("/tmp/foo", "/tmp/foo/sub"), true);
  assert.equal(isInvalidMoveDestination("C:/Foo", "c:/foo"), true);

  const panelSource = readSource("../src/pages/terminal/FileManagerPanel.tsx");
  const treeSource = readSource("../src/pages/terminal/RemoteFileTree.tsx");
  assert.doesNotMatch(panelSource, /target\.toLowerCase\(\) === source\.toLowerCase\(\)/);
  assert.doesNotMatch(treeSource, /target\.toLowerCase\(\) === source\.toLowerCase\(\)/);
});

test("M-74: FileManagerPanel and RemoteFileTree guard inline rename and create against Enter+blur races", () => {
  for (const path of [
    "../src/pages/terminal/FileManagerPanel.tsx",
    "../src/pages/terminal/RemoteFileTree.tsx",
  ]) {
    const source = readSource(path);
    assert.match(source, /inlineRenameSettledRef\.current/);
    assert.match(source, /inlineCreateSettledRef\.current/);
    assert.match(source, /beginInlineRename\(/);
  }
});

test("M-75: PerformanceDiagnostics aborts active stream and resets state on agent change and unmount", () => {
  const source = readSource("../src/components/admin/PerformanceDiagnostics.tsx");
  assert.match(source, /\}, \[agentId\]\);/);
  assert.match(source, /streamRef\.current !== controller/);
  assert.match(source, /setReport\(null\)/);
  assert.match(source, /setOutput\(""\)/);
});

function installChunkUploadMock(
  t: TestContext,
  options: { chunkStatus: number | number[]; initNonJson502?: boolean },
) {
  const prevFetch = globalThis.fetch;
  const prevXHR = globalThis.XMLHttpRequest;
  let chunkAttempts = 0;
  const endpoints: string[] = [];

  class XHR extends EventTarget {
    upload = new EventTarget();
    status = 0;
    responseText = "";
    timeout = 0;
    aborted = false;
    open() {}
    send() {
      const attempt = chunkAttempts++;
      const status = Array.isArray(options.chunkStatus)
        ? options.chunkStatus[Math.min(attempt, options.chunkStatus.length - 1)]
        : options.chunkStatus;
      setTimeout(() => {
        if (this.aborted) return;
        this.status = status;
        this.responseText = JSON.stringify({
          status: status >= 200 && status < 300 ? "success" : "error",
          message: status >= 200 && status < 300 ? undefined : `status-${status}`,
        });
        this.dispatchEvent(new Event("load"));
      }, 0);
    }
    abort() {
      this.aborted = true;
      this.dispatchEvent(new Event("abort"));
    }
  }

  globalThis.XMLHttpRequest = XHR as unknown as typeof XMLHttpRequest;
  globalThis.fetch = async (input) => {
    const url = String(input);
    endpoints.push(url);
    if (url.endsWith("/init") && options.initNonJson502) {
      return new Response("<html>Bad Gateway</html>", { status: 502 });
    }
    return Response.json({
      status: "success",
      data: url.endsWith("/init") ? { upload_id: "u1", chunk_size: CHUNK_SIZE } : { ok: true },
    });
  };
  t.after(() => {
    globalThis.fetch = prevFetch;
    globalThis.XMLHttpRequest = prevXHR;
  });
  return { getChunkAttempts: () => chunkAttempts, endpoints };
}

test("M-107a: chunkUpload fails fast on 4xx, retries 5xx with backoff, and handles non-JSON responses", async (t) => {
  assert.equal(isRetryableChunkUploadError(new ChunkUploadHttpError("bad", 400)), false);
  assert.equal(isRetryableChunkUploadError(new ChunkUploadHttpError("auth", 401)), false);
  assert.equal(isRetryableChunkUploadError(new ChunkUploadHttpError("forbid", 403)), false);
  assert.equal(isRetryableChunkUploadError(new ChunkUploadHttpError("large", 413)), false);
  assert.equal(isRetryableChunkUploadError(new ChunkUploadHttpError("rate", 429)), true);
  assert.equal(isRetryableChunkUploadError(new ChunkUploadHttpError("down", 503)), true);

  for (const status of [400, 401, 403, 413]) {
    const mock = installChunkUploadMock(t, { chunkStatus: status });
    const task = createChunkUploadTask("/uploads", { retryDelayMs: 1 });
    await assert.rejects(
      task.upload("plugin", new File(["hello"], "p.zip"), () => {}),
      (err: unknown) => err instanceof ChunkUploadHttpError && err.status === status,
    );
    assert.equal(mock.getChunkAttempts(), 1, `status ${status} must not retry`);
  }

  {
    const mock = installChunkUploadMock(t, { chunkStatus: [503, 200] });
    const task = createChunkUploadTask("/uploads", { retryDelayMs: 1 });
    const result = await task.upload<{ ok: boolean }>("plugin", new File(["hello"], "p.zip"), () => {});
    assert.equal(result?.ok, true);
    assert.equal(mock.getChunkAttempts(), 2);
  }

  {
    installChunkUploadMock(t, { chunkStatus: 200, initNonJson502: true });
    const task = createChunkUploadTask("/uploads", { retryDelayMs: 1 });
    await assert.rejects(
      task.upload("plugin", new File(["hello"], "p.zip"), () => {}),
      (err: unknown) => err instanceof ChunkUploadHttpError && err.status === 502 && /HTTP 502/.test(err.message),
    );
  }

  // Cancel during retry backoff aborts immediately without another attempt.
  {
    const mock = installChunkUploadMock(t, { chunkStatus: 503 });
    const task = createChunkUploadTask("/uploads", { retryDelayMs: 2_000 });
    const promise = task.upload("plugin", new File(["hello"], "p.zip"), () => {});
    setTimeout(() => task.cancel(), 20);
    await assert.rejects(promise, { name: "AbortError" });
    assert.equal(mock.getChunkAttempts(), 1);
  }
});

test("M-107d: terminal event acknowledger retries transient errors and watchRemoteSession survives single Ack failure", async () => {
  const controller = new AbortController();
  const seen: bigint[] = [];
  let onErrorCalled = 0;
  let attempts = 0;
  const acker = createTerminalEventAcknowledger({
    signal: controller.signal,
    shouldRetry: (err) => err instanceof Error && err.message === "transient",
    maxConsecutiveFailures: 3,
    retryDelayMs: () => 5,
    acknowledge: async (seq) => {
      attempts += 1;
      seen.push(seq);
      if (attempts === 1) throw new Error("transient");
    },
    onError: () => {
      onErrorCalled += 1;
    },
  });
  acker.accept(1n);
  await new Promise((resolve) => setTimeout(resolve, 140));
  assert.equal(onErrorCalled, 0);
  assert.deepEqual(seen, [1n, 1n]);
  acker.dispose();

  // Single transient Ack failure in watchRemoteSession does not tear down the stream.
  {
    const fixture = loadRemoteWatchSession({ ackErrors: [] });
    fixture.ackErrors.push(new fixture.ConnectError("unavailable", fixture.Code.Unavailable));
    const events: unknown[] = [];
    for await (const msg of fixture.watchRemoteSession({ sessionId: "s1", signal: new AbortController().signal })) {
      events.push(msg);
    }
    assert.equal(fixture.getStreamStarts(), 1);
    assert.ok(events.length >= 2);
  }

  // Non-retryable Ack failure still terminates the acknowledger immediately.
  {
    const controller = new AbortController();
    let errorCount = 0;
    let ackCount = 0;
    const acker = createTerminalEventAcknowledger({
      signal: controller.signal,
      shouldRetry: (err) => err instanceof Error && err.message === "transient",
      maxConsecutiveFailures: 3,
      retryDelayMs: () => 5,
      acknowledge: async () => {
        ackCount += 1;
        throw new Error("fatal");
      },
      onError: () => {
        errorCount += 1;
      },
    });
    acker.accept(1n);
    await new Promise((resolve) => setTimeout(resolve, 90));
    assert.equal(ackCount, 1);
    assert.equal(errorCount, 1);
  }

  // 3 consecutive transient Ack failures abort via onError.
  {
    const controller = new AbortController();
    let errorCount = 0;
    let ackCount = 0;
    const acker = createTerminalEventAcknowledger({
      signal: controller.signal,
      shouldRetry: (err) => err instanceof Error && err.message === "transient",
      maxConsecutiveFailures: 3,
      retryDelayMs: () => 5,
      acknowledge: async () => {
        ackCount += 1;
        throw new Error("transient");
      },
      onError: () => {
        errorCount += 1;
      },
    });
    acker.accept(1n);
    await new Promise((resolve) => setTimeout(resolve, 140));
    assert.equal(ackCount, 3);
    assert.equal(errorCount, 1);
  }
});

test("M-107b/c: general settings and notification pages safely parse responses and keep dialogs open on error", () => {
  const general = readSource("../src/pages/admin/settings/general.tsx");
  assert.doesNotMatch(general, /document\.querySelector/);
  assert.match(general, /encodeURIComponent\(geoipTestIp\.trim\(\)\)/);
  assert.match(general, /\.json\(\)\.catch\(\(\) => null\)/);

  const loadPage = readSource("../src/pages/admin/notification/load.tsx");
  assert.match(loadPage, /parseApiResponse/);
  assert.match(loadPage, /res\.ok \|\| data\?\.status === "error"/);

  const offlinePage = readSource("../src/pages/admin/notification/offline.tsx");
  assert.match(offlinePage, /!res\.ok \|\| body\?\.status === "error"/);
  assert.doesNotMatch(offlinePage, /t\("common\.error",\s*\{/);
});

test("M-133: prepareChartData reports 3rd-unit metrics in omittedSeries and LoadChartCard renders removable pills", () => {
  const prepareChartData = loadPrepareChartData();
  const prepared = prepareChartData(
    {
      rows: [{ time: "2026-12-27T00:00:00Z", cpu: 10, ram: 2048, temp: 55 }],
      series: [
        { dataKey: "cpu", stableKey: "cpu", metricKey: "cpu.usage", label: "CPU", color: "", kind: "percent", unit: "%" },
        { dataKey: "ram", stableKey: "ram", metricKey: "memory.used", label: "RAM", color: "", kind: "bytes", unit: "bytes" },
        { dataKey: "temp", stableKey: "temp", metricKey: "gpu.temperature", label: "Temp", color: "", kind: "temperature", unit: "degC" },
      ],
    },
    ["cpu.usage", "memory.used", "gpu.temperature"],
    new Map(),
  );
  assert.equal(prepared.axes.length, 2);
  assert.deepEqual([...prepared.series.map((s) => s.metricKey)], ["cpu.usage", "memory.used"]);
  assert.deepEqual([...prepared.omittedSeries.map((s) => s.metricKey)], ["gpu.temperature"]);

  const cardSource = readSource("../src/pages/instance/LoadChartCard.tsx");
  assert.match(cardSource, /omittedMetricKeys/);
  assert.match(cardSource, /chart-omitted-metric/);
  assert.match(cardSource, /omittedMetrics\.map/);
  assert.match(cardSource, /noDataMetrics\.map/);
});

test("M-134 and M-135: chart data clears stale state and contexts keep isLoading until async completion", () => {
  const hookSource = readSource("../src/pages/instance/useLoadChartData.ts");
  assert.match(hookSource, /metricContextKeyRef/);
  assert.match(hookSource, /pingStatsContextKeyRef/);
  assert.doesNotMatch(hookSource, /Code\.ResourceExhausted/);
  assert.doesNotMatch(hookSource, /Code\.Unavailable/);

  for (const path of [
    "../src/contexts/PingTaskContext.tsx",
    "../src/contexts/LoadAlertContext.tsx",
  ]) {
    const source = readSource(path);
    assert.match(source, /useState<boolean>\((?:true|initialCache === undefined)\)/);
    assert.match(source, /requestIdRef/);
    assert.doesNotMatch(source, /refresh\(\);\s*setIsLoading\(false\)/);
  }
});

test("M-136: isEditableKeyboardTarget ignores form fields, contentEditable, and ARIA text roles", () => {
  const makeTarget = (overrides: {
    tagName?: string;
    isContentEditable?: boolean;
    attrs?: Record<string, string | null>;
    insideEditable?: boolean;
  }) => ({
    tagName: overrides.tagName ?? "DIV",
    isContentEditable: overrides.isContentEditable ?? false,
    getAttribute: (name: string) => overrides.attrs?.[name] ?? null,
    closest: () => (overrides.insideEditable ? {} : null),
  }) as unknown as EventTarget;

  assert.equal(isEditableKeyboardTarget(makeTarget({ tagName: "INPUT" })), true);
  assert.equal(isEditableKeyboardTarget(makeTarget({ tagName: "TEXTAREA" })), true);
  assert.equal(isEditableKeyboardTarget(makeTarget({ tagName: "SELECT" })), true);
  assert.equal(isEditableKeyboardTarget(makeTarget({ isContentEditable: true })), true);
  assert.equal(isEditableKeyboardTarget(makeTarget({ attrs: { contenteditable: "true" } })), true);
  assert.equal(isEditableKeyboardTarget(makeTarget({ attrs: { contenteditable: "false" } })), false);
  assert.equal(isEditableKeyboardTarget(makeTarget({ attrs: { role: "textbox" } })), true);
  assert.equal(isEditableKeyboardTarget(makeTarget({ insideEditable: true })), true);
  assert.equal(isEditableKeyboardTarget(makeTarget({ tagName: "DIV" })), false);
  assert.equal(isEditableKeyboardTarget(null), false);

  const nodeDisplaySource = readSource("../src/components/NodeDisplay.tsx");
  assert.match(nodeDisplaySource, /isEditableKeyboardEvent\(e\)/);
});

test("M-137: matchesAccept strictly compares MIME subtypes and handles wildcards, params, and extensions", () => {
  assert.equal(matchesAccept({ name: "archive.zip", type: "application/zip" }, "application/json"), false);
  assert.equal(matchesAccept({ name: "icon.svg", type: "image/svg+xml" }, "image/png"), false);
  assert.equal(matchesAccept({ name: "icon.svg", type: "image/svg+xml" }, "image/*"), true);
  assert.equal(matchesAccept({ name: "data.json", type: "application/json; charset=utf-8" }, "application/json"), true);
  assert.equal(matchesAccept({ name: "THEME.ZIP", type: "" }, ".zip"), true);
  assert.equal(matchesAccept({ name: "anything.bin", type: "application/octet-stream" }, "*/*"), true);
  assert.equal(matchesAccept({ name: "notes.txt", type: "" }, "application/json"), false);
});

test("M-138: FileRangeViewer resets ETag version and offset before fetching when uuid or path changes", () => {
  const viewerSource = readSource("../src/pages/terminal/FileRangeViewer.tsx");
  assert.match(viewerSource, /targetKey = `\$\{uuid\}\\0\$\{path\}`/);
  assert.match(viewerSource, /if \(loadedTarget !== targetKey\)/);
  assert.match(viewerSource, /version\.current = ""/);
  assert.match(viewerSource, /setOffset\(0\)/);
  assert.match(viewerSource, /setFollowing\(false\)/);

  const dialogSource = readSource("../src/pages/terminal/FileEditorDialog.tsx");
  assert.match(dialogSource, /<FileRangeViewer key=\{`\$\{uuid\}:\$\{activeDocument\.path\}`\}/);
});
