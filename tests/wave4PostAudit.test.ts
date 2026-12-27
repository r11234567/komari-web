import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test, { type TestContext } from "node:test";
import {
  initialOidcProviderState,
  oidcProviderSettingsReducer,
} from "../src/utils/oidcProviderState.ts";
import { runReturnRouteBatchCreate } from "../src/utils/returnRouteBatch.ts";
import {
  isWindowsRemotePath,
  joinRemotePath,
  MIN_TRANSFER_CHUNK_SIZE,
  nextAdaptiveUploadChunkSize,
  normalizeRemotePath,
  pruneCutClipboard,
  remotePathsEqual,
  resolveNegotiatedUploadChunkSize,
} from "../src/pages/terminal/fileManagerApi.ts";
import {
  InFlightPathTracker,
  matchesRemovedRemotePath,
  remapRenamedRemotePath,
} from "../src/pages/terminal/fileEditorRenameState.ts";
import {
  CHUNK_SIZE,
  ChunkUploadHttpError,
  createChunkUploadTask,
  parseRetryAfterMs,
} from "../src/lib/chunkUpload.ts";
import { isEditableKeyboardEvent } from "../src/utils/keyboardTarget.ts";
import { matchesAccept } from "../src/utils/uploadAccept.ts";

function readSource(relativePath: string) {
  return readFileSync(new URL(relativePath, import.meta.url), "utf8");
}

test("W4-P1-01: oidcProviderSettingsReducer isolates loading flags and prevents cross-provider secret bleed", () => {
  let state = oidcProviderSettingsReducer(initialOidcProviderState, { type: "catalogFetchStart" });
  assert.equal(state.catalogLoading, true);
  assert.equal(state.fieldsLoading, false);

  state = oidcProviderSettingsReducer(state, {
    type: "catalogFetchSuccess",
    defs: { github: [], oidc: [] },
    defaultProvider: "github",
  });
  assert.equal(state.catalogLoading, false);
  assert.equal(state.currentProvider, "github");

  state = oidcProviderSettingsReducer(state, { type: "fieldsFetchStart" });
  assert.equal(state.fieldsLoading, true);
  state = oidcProviderSettingsReducer(state, {
    type: "fieldsFetchSuccess",
    values: { client_id: "gh-id", client_secret: "gh-secret" },
  });
  assert.equal(state.fieldsLoading, false);
  assert.deepEqual(state.providerValues, { client_id: "gh-id", client_secret: "gh-secret" });

  // Saving toggles only `saving` — never unmounts the form via catalogLoading/fieldsLoading.
  const ghGeneration = state.providerGeneration;
  state = oidcProviderSettingsReducer(state, { type: "saveStart", provider: "github", generation: ghGeneration });
  assert.equal(state.saving, true);
  assert.equal(state.catalogLoading, false);
  assert.equal(state.fieldsLoading, false);
  state = oidcProviderSettingsReducer(state, { type: "saveError", provider: "github", generation: ghGeneration, message: "boom" });
  assert.equal(state.saving, false);
  assert.equal(state.saveError, "boom");
  assert.equal(state.providerValues.client_secret, "gh-secret");

  // Start a slow save for Provider A, then switch to Provider B before A's save resolves.
  state = oidcProviderSettingsReducer(state, { type: "saveStart", provider: "github", generation: ghGeneration });
  assert.equal(state.saving, true);

  // Concurrent catalog reload must not clear fieldsLoading early.
  state = oidcProviderSettingsReducer(state, { type: "switchProvider", provider: "oidc" });
  assert.equal(state.currentProvider, "oidc");
  assert.deepEqual(state.providerValues, {});
  assert.equal(state.fieldsLoading, true);
  assert.equal(state.saving, false);
  assert.equal(state.saveError, "");

  // Late saveSuccess / saveError from Provider A must be completely ignored.
  const afterSwitch = state;
  state = oidcProviderSettingsReducer(state, {
    type: "saveSuccess",
    provider: "github",
    generation: ghGeneration,
    values: { client_secret: "stale-gh-secret" },
  });
  assert.deepEqual(state, afterSwitch);
  state = oidcProviderSettingsReducer(state, {
    type: "saveError",
    provider: "github",
    generation: ghGeneration,
    message: "stale-error",
  });
  assert.deepEqual(state, afterSwitch);

  // Even switching A -> B -> A must reject stale generation from the first A visit.
  state = oidcProviderSettingsReducer(state, { type: "switchProvider", provider: "github" });
  const beforeStaleBack = state;
  state = oidcProviderSettingsReducer(state, {
    type: "saveSuccess",
    provider: "github",
    generation: ghGeneration,
    values: { client_secret: "stale-gh-secret" },
  });
  assert.deepEqual(state, beforeStaleBack);

  state = oidcProviderSettingsReducer(state, { type: "switchProvider", provider: "oidc" });
  state = oidcProviderSettingsReducer(state, { type: "catalogFetchStart" });
  state = oidcProviderSettingsReducer(state, {
    type: "catalogFetchSuccess",
    defs: { github: [], oidc: [] },
    defaultProvider: "github",
  });
  assert.equal(state.catalogLoading, false);
  assert.equal(state.fieldsLoading, true);

  // Failing to load Provider B leaves providerValues empty (no GitHub secret bleed).
  state = oidcProviderSettingsReducer(state, { type: "fieldsFetchError", message: "502 Bad Gateway" });
  assert.equal(state.fieldsLoading, false);
  assert.equal(state.fieldsError, "502 Bad Gateway");
  assert.deepEqual(state.providerValues, {});

  // sign-on.tsx propagates OnSave errors so SettingCardSelect rolls back its selection.
  const signOn = readSource("../src/pages/admin/settings/sign-on.tsx");
  assert.match(signOn, /await updateSettingsWithToast\(\{ o_auth_provider: val \}, t\);\s*saveRequestIdRef\.current \+= 1;\s*saveInFlightRef\.current = false;\s*dispatch\(\{ type: "switchProvider", provider: val \}\)/);
  assert.doesNotMatch(signOn, /try \{\s*await updateSettingsWithToast\(\{ o_auth_provider: val \}/);
  assert.match(signOn, /!providerFieldsError && renderProviderInputs/);
});

test("W4-P1-02: runReturnRouteBatchCreate deduplicates client IDs and isolates partial failures", async () => {
  const seen: string[] = [];
  const res = await runReturnRouteBatchCreate(["a", "b", "a", "c", "b"], async (client) => {
    seen.push(client);
    if (client === "b") throw new Error("offline");
    return { dispatched: client === "a" };
  });
  assert.deepEqual(seen, ["a", "b", "c"]);
  assert.deepEqual(res.succeeded, ["a", "c"]);
  assert.equal(res.failed.length, 1);
  assert.equal(res.failed[0].client, "b");
  assert.equal(res.dispatched, 1);

  const routeSource = readSource("../src/pages/admin/returnRoute.tsx");
  assert.match(routeSource, /if \(submitInFlightRef\.current \|\| saving\) return;/);
  assert.match(routeSource, /if \(saving \|\| submitInFlightRef\.current\) return;/);
  assert.match(routeSource, /disabled=\{saving\}>\{t\("common\.cancel"\)\}/);
});

test("W4-P1-03: upload negotiation rejects server ignoring 413 reduction and merge stays outside resize catch", () => {
  const mib = MIN_TRANSFER_CHUNK_SIZE;
  // Before adaptive reduction, trust server chunk_size even when cached upper bound is smaller.
  assert.deepEqual(resolveNegotiatedUploadChunkSize(13 * mib, 25 * mib, 13 * mib, false), {
    chunkSize: 25 * mib,
    upperBound: 25 * mib,
    ignoredReduction: false,
  });

  // Initial request before adaptation accepts server size and sets upper bound to server value.
  assert.deepEqual(resolveNegotiatedUploadChunkSize(25 * mib, 16 * mib, 25 * mib, false), {
    chunkSize: 16 * mib,
    upperBound: 16 * mib,
    ignoredReduction: false,
  });

  // After adaptation, server bouncing 13 MiB back to 25 MiB triggers ignoredReduction=true (no infinite loop).
  const bounced = resolveNegotiatedUploadChunkSize(13 * mib, 25 * mib, 13 * mib, true);
  assert.equal(bounced.ignoredReduction, true);
  assert.equal(bounced.chunkSize, 13 * mib);

  // Reduction compares against requestedChunkSize to guarantee strict downward progress.
  assert.equal(nextAdaptiveUploadChunkSize(25 * mib, 25 * mib, 25 * mib, 25 * mib), 13 * mib);
  assert.equal(nextAdaptiveUploadChunkSize(25 * mib, 13 * mib, 25 * mib, 25 * mib), null);
  assert.equal(nextAdaptiveUploadChunkSize(1 * mib, 1 * mib, 1 * mib, 1 * mib), null);

  const uploadSource = readSource("../src/pages/terminal/useRemoteFileUpload.ts");
  assert.match(uploadSource, /if \(chunksUploaded\) \{[\s\S]*await send\("merge"/);
  assert.match(uploadSource, /if \(negotiated\.ignoredReduction\)/);
});

test("W4-P1-04 & P2#6: InFlightPathTracker remaps concurrent open/reload/save tokens including Windows casing", () => {
  const tracker = new InFlightPathTracker();
  const readToken = tracker.track("/opt/app/config.yaml");
  const saveToken = tracker.track("/opt/app/sub/index.ts");
  const winToken = tracker.track("C:\\Repo\\File.txt");

  assert.equal(tracker.remapAll("/opt/app", "/opt/app-v2"), true);
  assert.equal(tracker.resolve(readToken, "fallback"), "/opt/app-v2/config.yaml");
  assert.equal(tracker.resolve(saveToken, "fallback"), "/opt/app-v2/sub/index.ts");

  // Windows path rename & remove matching is case-insensitive.
  assert.equal(tracker.remapAll("c:/repo", "D:/Projects"), true);
  assert.equal(tracker.resolve(winToken, "fallback"), "D:/Projects/File.txt");
  assert.equal(remapRenamedRemotePath("C:/Users/Foo/a.ts", "c:/users/foo", "C:/Users/Bar"), "C:/Users/Bar/a.ts");
  assert.equal(matchesRemovedRemotePath("C:/Users/Foo/a.ts", ["c:/users/foo"]), true);

  // POSIX paths stay case-sensitive.
  assert.equal(remapRenamedRemotePath("/tmp/Foo/a.ts", "/tmp/foo", "/tmp/bar"), "/tmp/Foo/a.ts");
  assert.equal(matchesRemovedRemotePath("/tmp/Foo/a.ts", ["/tmp/foo"]), false);

  tracker.release(readToken);
  assert.equal(tracker.values().size, 2);

  const editorHook = readSource("../src/pages/terminal/useFileEditorDocuments.ts");
  assert.match(editorHook, /activeReadsRef\.current\.remapAll/);
  assert.match(editorHook, /activeSavesRef\.current\.remapAll/);
  assert.match(editorHook, /const reloadToken = activeReadsRef\.current\.track\(path\)/);
});

function installCustomXhr(
  t: TestContext,
  handler: (xhr: {
    status: number;
    statusText: string;
    responseText: string;
    headers: Record<string, string>;
    emitProgress: (loaded: number) => void;
    emitLoad: () => void;
    isAborted: () => boolean;
  }) => void,
) {
  const prevFetch = globalThis.fetch;
  const prevXHR = globalThis.XMLHttpRequest;
  let attempts = 0;

  class XHR extends EventTarget {
    upload = new EventTarget();
    status = 0;
    statusText = "";
    responseText = "";
    headers: Record<string, string> = {};
    timeout = 0;
    aborted = false;
    open() {}
    getResponseHeader(name: string) {
      const target = name.toLowerCase();
      for (const [k, v] of Object.entries(this.headers)) {
        if (k.toLowerCase() === target) return v;
      }
      return null;
    }
    send() {
      attempts += 1;
      const emitProgress = (loaded: number) => {
        const evt = Object.assign(new Event("progress"), { lengthComputable: true, loaded });
        this.upload.dispatchEvent(evt);
      };
      const emitLoad = () => this.dispatchEvent(new Event("load"));
      const setStatus = (v: number) => { this.status = v; };
      const getStatus = () => this.status;
      const setStatusText = (v: string) => { this.statusText = v; };
      const getStatusText = () => this.statusText;
      const setResponseText = (v: string) => { this.responseText = v; };
      const getResponseText = () => this.responseText;
      handler({
        get status() { return getStatus(); },
        set status(v: number) { setStatus(v); },
        get statusText() { return getStatusText(); },
        set statusText(v: string) { setStatusText(v); },
        get responseText() { return getResponseText(); },
        set responseText(v: string) { setResponseText(v); },
        headers: this.headers,
        emitProgress,
        emitLoad,
        isAborted: () => this.aborted,
      });
    }
    abort() {
      this.aborted = true;
      this.dispatchEvent(new Event("abort"));
    }
  }

  globalThis.XMLHttpRequest = XHR as unknown as typeof XMLHttpRequest;
  globalThis.fetch = async (input) => {
    const url = String(input);
    return Response.json({
      status: "success",
      data: url.endsWith("/init") ? { upload_id: "u-test", chunk_size: CHUNK_SIZE } : { ok: true },
    });
  };
  t.after(() => {
    globalThis.fetch = prevFetch;
    globalThis.XMLHttpRequest = prevXHR;
  });
  return { getAttempts: () => attempts };
}

test("W4-P1-05, P2#11, P3: chunkUpload fails fast on 200 HTML, respects Retry-After, preserves statusText, and suppresses progress after cancel", async (t) => {
  // parseRetryAfterMs supports numeric seconds and HTTP-date and clamps upper bound.
  assert.equal(parseRetryAfterMs("2"), 2_000);
  assert.equal(parseRetryAfterMs("999"), 30_000);
  const now = Date.UTC(2026, 11, 27, 6, 0, 0);
  assert.equal(parseRetryAfterMs(new Date(now + 2_000).toUTCString(), now), 2_000);
  assert.equal(parseRetryAfterMs("invalid"), undefined);

  // 200 OK with HTML body fails fast in 1 attempt as ChunkUploadHttpError (no SyntaxError retry storm).
  {
    const mock = installCustomXhr(t, (xhr) => {
      setTimeout(() => {
        xhr.status = 200;
        xhr.statusText = "OK";
        xhr.responseText = "<html><body>SSO Login</body></html>";
        xhr.emitLoad();
      }, 0);
    });
    const task = createChunkUploadTask("/uploads", { retryDelayMs: 1 });
    await assert.rejects(
      task.upload("plugin", new File(["hello"], "p.zip"), () => {}),
      (err: unknown) => err instanceof ChunkUploadHttpError && err.status === 200 && /invalid JSON/i.test(err.message),
    );
    assert.equal(mock.getAttempts(), 1);
  }

  // Non-JSON 502 preserves statusText.
  {
    installCustomXhr(t, (xhr) => {
      setTimeout(() => {
        xhr.status = 502;
        xhr.statusText = "Bad Gateway";
        xhr.responseText = "<html>502</html>";
        xhr.emitLoad();
      }, 0);
    });
    const task = createChunkUploadTask("/uploads", { retryDelayMs: 1 });
    await assert.rejects(
      task.upload("plugin", new File(["hello"], "p.zip"), () => {}),
      (err: unknown) => err instanceof ChunkUploadHttpError && err.status === 502 && /Bad Gateway/.test(err.message),
    );
  }

  // Cancel suppresses late xhr.upload.progress callbacks.
  {
    let progressAfterCancel = 0;
    let canceled = false;
    let emitLateProgress: ((n: number) => void) | undefined;
    installCustomXhr(t, (xhr) => {
      emitLateProgress = xhr.emitProgress;
    });
    const task = createChunkUploadTask("/uploads", { retryDelayMs: 1 });
    const promise = task.upload("plugin", new File(["hello"], "p.zip"), (p) => {
      if (canceled && p > 0) progressAfterCancel += 1;
    });
    await new Promise((resolve) => setTimeout(resolve, 10));
    canceled = true;
    task.cancel();
    emitLateProgress?.(5);
    await assert.rejects(promise, { name: "AbortError" });
    assert.equal(progressAfterCancel, 0);
  }
});

test("P2#8, P2#11, and P3: composedPath shadow DOM input, POSIX backslash preservation, and MIME whitespace trimming", () => {
  const shadowInput = { tagName: "INPUT", isContentEditable: false, getAttribute: () => null, closest: () => null };
  const shadowHost = { tagName: "MY-WIDGET", isContentEditable: false, getAttribute: () => null, closest: () => null };
  assert.equal(
    isEditableKeyboardEvent({
      target: shadowHost as unknown as EventTarget,
      composedPath: () => [shadowInput, shadowHost] as unknown as EventTarget[],
    }),
    true,
  );
  assert.equal(
    isEditableKeyboardEvent({
      target: shadowHost as unknown as EventTarget,
      composedPath: () => [shadowHost] as unknown as EventTarget[],
    }),
    false,
  );

  // POSIX preserves literal backslashes while Windows (drive, drive-relative, UNC) normalizes separators.
  assert.equal(normalizeRemotePath("/tmp/foo\\bar.txt"), "/tmp/foo\\bar.txt");
  assert.equal(normalizeRemotePath("/tmp//foo///bar"), "/tmp/foo/bar");
  assert.equal(normalizeRemotePath("C:\\Windows\\System32\\\\drivers"), "C:/Windows/System32/drivers");
  assert.equal(normalizeRemotePath("C:foo\\bar.txt"), "C:foo/bar.txt");
  assert.equal(normalizeRemotePath("\\\\server\\share\\file.txt"), "//server/share/file.txt");
  assert.equal(normalizeRemotePath("//server/share\\sub\\file.txt"), "//server/share/sub/file.txt");
  assert.equal(joinRemotePath("/", "/etc/nginx"), "/etc/nginx");
  assert.equal(isWindowsRemotePath("\\\\server\\share\\File.txt"), true);
  assert.equal(isWindowsRemotePath("//server/share/File.txt"), true);
  assert.equal(isWindowsRemotePath("C:foo\\bar.txt"), true);
  assert.equal(isWindowsRemotePath("/etc/nginx"), false);
  assert.equal(remotePathsEqual("\\\\server\\share\\File.txt", "//SERVER/SHARE/file.txt"), true);
  assert.equal(remotePathsEqual("C:foo\\Bar.txt", "c:FOO/bar.txt"), true);

  // Follow-up: pruneCutClipboard preserves newly cut paths and removes only moved sources.
  assert.deepEqual(
    pruneCutClipboard({ paths: ["/new/cut.txt"], cut: true }, ["/old/a.txt"]),
    { paths: ["/new/cut.txt"], cut: true },
  );
  assert.deepEqual(
    pruneCutClipboard({ paths: ["/old/a.txt", "/old/b.txt", "/new/c.txt"], cut: true }, ["/old/a.txt"]),
    { paths: ["/old/b.txt", "/new/c.txt"], cut: true },
  );
  assert.equal(pruneCutClipboard({ paths: ["/old/a.txt"], cut: true }, ["/old/a.txt"]), null);
  assert.deepEqual(
    pruneCutClipboard({ paths: ["/old/a.txt"], cut: false }, ["/old/a.txt"]),
    { paths: ["/old/a.txt"], cut: false },
  );

  // Follow-up: api.ts decouples write failures from global settingsError; pingTask_Task & exec guards.
  const apiSource = readSource("../src/lib/api.ts");
  assert.equal((apiSource.match(/settingsError\s*=/g) ?? []).length, 3, "settingsError should only be assigned on read load start/success/error");
  assert.match(apiSource, /updateSetting = async[\s\S]*?=> updateSingleSetting\(key, value\)/);
  assert.match(apiSource, /updateMultipleSettings = async[\s\S]*?=> updateSettings\(newSettings\)/);

  const pingTaskSource = readSource("../src/pages/admin/pingTask_Task.tsx");
  assert.match(pingTaskSource, /disabled=\{deleteLoading\}\s*onClick=\{\(\) => \{\s*if \(!deleteLoading\) setDeleteOpen\(false\);/);

  const execSource = readSource("../src/pages/admin/exec.tsx");
  assert.match(execSource, /const loadTwoFaState = useCallback/);
  assert.match(execSource, /twoFaState === "error"[\s\S]*onClick=\{loadTwoFaState\}/);

  // MIME subtype whitespace trimming.
  assert.equal(matchesAccept({ name: "a.png", type: "image/png" }, "image / *"), true);
  assert.equal(matchesAccept({ name: "a.json", type: "application/json" }, "application / json"), true);
  assert.equal(matchesAccept({ name: "a.zip", type: "application/zip" }, "application / json"), false);
});
