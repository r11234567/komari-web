export const CHUNK_SIZE = 5 * 1024 * 1024;
export const CHUNK_RETRY_BASE_DELAY_MS = 500;
export const CHUNK_RETRY_MAX_DELAY_MS = 4_000;
const RETRY_AFTER_MAX_MS = 30_000;
const WORKER_COUNT = 2;
const MAX_ATTEMPTS = 4;

export class ChunkUploadHttpError extends Error {
  readonly status: number;
  readonly retryAfterMs?: number;

  constructor(message: string, status: number, retryAfterMs?: number) {
    super(message);
    this.name = "ChunkUploadHttpError";
    this.status = status;
    this.retryAfterMs = retryAfterMs;
  }
}

export function parseRetryAfterMs(header: string | null | undefined, nowMs = Date.now()): number | undefined {
  if (!header) return undefined;
  const trimmed = header.trim();
  if (!trimmed) return undefined;
  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    const seconds = Number(trimmed);
    if (!Number.isFinite(seconds)) return undefined;
    return Math.min(RETRY_AFTER_MAX_MS, Math.max(0, Math.round(seconds * 1000)));
  }
  const timestamp = Date.parse(trimmed);
  if (Number.isNaN(timestamp)) return undefined;
  return Math.min(RETRY_AFTER_MAX_MS, Math.max(0, timestamp - nowMs));
}

export function isRetryableChunkUploadError(error: unknown): boolean {
  if (error instanceof DOMException && error.name === "AbortError") {
    return false;
  }
  if (error instanceof ChunkUploadHttpError) {
    return error.status === 408
      || error.status === 425
      || error.status === 429
      || error.status >= 500;
  }
  return true;
}

function waitForRetry(delayMs: number, signal: AbortSignal): Promise<void> {
  if (delayMs <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new DOMException("Upload cancelled", "AbortError"));
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, delayMs);
    function onAbort() {
      clearTimeout(timer);
      reject(new DOMException("Upload cancelled", "AbortError"));
    }
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

export type UploadPurpose = "backup" | "plugin" | "theme";

type InitResponse = {
  status?: string;
  message?: string;
  data?: {
    upload_id?: unknown;
    chunk_size?: unknown;
  };
};

type MergeResponse<T> = {
  status?: string;
  message?: string;
  data?: T;
};

export type ChunkUploadTask = {
  upload<T>(
    purpose: UploadPurpose,
    file: File,
    onProgress: (progress: number) => void,
    initHeaders?: Record<string, string>,
  ): Promise<T | undefined>;
  cancel(): void;
};

export function createChunkUploadTask(
  basePath: string,
  options: { retryDelayMs?: number } = {},
): ChunkUploadTask {
  const retryBaseMs = options.retryDelayMs ?? CHUNK_RETRY_BASE_DELAY_MS;
  const controller = new AbortController();
  const activeXhrs = new Set<XMLHttpRequest>();
  let uploadID = "";
  let cancelled = false;
  let started = false;

  const cancel = () => {
    if (cancelled) return;
    cancelled = true;
    controller.abort();
    for (const xhr of activeXhrs) xhr.abort();
    if (uploadID) {
      void fetch(`${basePath}/cancel`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ upload_id: uploadID }),
      }).catch(() => undefined);
    }
  };

  const uploadChunk = (
    id: string,
    index: number,
    chunk: Blob,
    onProgress: (loaded: number) => void,
  ): Promise<void> =>
    new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      activeXhrs.add(xhr);
      const finish = (callback: () => void) => {
        activeXhrs.delete(xhr);
        callback();
      };

      xhr.upload.addEventListener("progress", (event) => {
        if (!cancelled && event.lengthComputable) onProgress(event.loaded);
      });
      xhr.addEventListener("load", () => {
        if (xhr.status >= 200 && xhr.status < 300) {
          let payload: { status?: string };
          try {
            payload = JSON.parse(xhr.responseText) as { status?: string };
          } catch {
            finish(() => reject(new ChunkUploadHttpError(
              `chunk ${index} returned invalid JSON (HTTP ${xhr.status}${xhr.statusText ? ` ${xhr.statusText}` : ""})`,
              xhr.status,
            )));
            return;
          }
          if (!payload || payload.status !== "success") {
            finish(() => reject(responseError(xhr.responseText, xhr.status, xhr.statusText)));
            return;
          }
          finish(resolve);
          return;
        }
        const retryAfterMs = parseRetryAfterMs(
          typeof xhr.getResponseHeader === "function" ? xhr.getResponseHeader("Retry-After") : null,
        );
        finish(() => reject(responseError(xhr.responseText, xhr.status, xhr.statusText, retryAfterMs)));
      });
      xhr.addEventListener("error", () =>
        finish(() => reject(new Error(`chunk ${index} upload failed`))),
      );
      xhr.addEventListener("timeout", () => finish(() => reject(new Error(`chunk ${index} upload timed out`))));
      xhr.addEventListener("abort", () =>
        finish(() => reject(new DOMException("Upload cancelled", "AbortError"))),
      );

      const form = new FormData();
      form.append("upload_id", id);
      form.append("chunk_index", String(index));
      form.append("chunk_data", chunk, `chunk-${index}`);
      xhr.open("POST", `${basePath}/chunk`);
      xhr.timeout = 120_000;
      xhr.send(form);
    });

  return {
    cancel,
    async upload<T>(
      purpose: UploadPurpose,
      file: File,
      onProgress: (progress: number) => void,
      initHeaders?: Record<string, string>,
    ): Promise<T | undefined> {
      try {
        if (started) throw new Error("Upload task already used");
        started = true;
        if (cancelled) throw new DOMException("Upload cancelled", "AbortError");
        const maxSize = { plugin: 100, theme: 128, backup: 256 }[purpose] * 1024 * 1024;
        if (file.size <= 0 || file.size > maxSize) throw new Error(`Archive size must be between 1 byte and ${maxSize / 1024 / 1024} MiB`);
        const initResponse = await fetch(`${basePath}/init`, {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json", ...initHeaders },
          body: JSON.stringify({ purpose, size: file.size, filename: file.name }),
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(120_000)]),
        });
        const initPayload = (await initResponse.json().catch(() => null)) as InitResponse | null;
        if (!initResponse.ok || initPayload?.status !== "success") {
          throw new ChunkUploadHttpError(
            initPayload?.message || httpStatusMessage(initResponse.status, initResponse.statusText),
            initResponse.status,
            parseRetryAfterMs(initResponse.headers.get("Retry-After")),
          );
        }
        const id = initPayload.data?.upload_id;
        const chunkSize = initPayload.data?.chunk_size;
        if (typeof id === "string") uploadID = id;
        if (typeof id !== "string" || !id || chunkSize !== CHUNK_SIZE) {
          throw new Error("Invalid chunk upload configuration");
        }
        uploadID = id;

        const totalChunks = Math.ceil(file.size / CHUNK_SIZE);
        const progress = new Map<number, number>();
        let nextChunk = 0;
        const updateProgress = () => {
          let uploaded = 0;
          for (const value of progress.values()) uploaded += value;
          onProgress(Math.min(99, Math.round((uploaded / file.size) * 100)));
        };

        const uploadWithRetry = async (index: number) => {
          const start = index * CHUNK_SIZE;
          const chunk = file.slice(start, Math.min(start + CHUNK_SIZE, file.size));
          for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
            if (cancelled) throw new DOMException("Upload cancelled", "AbortError");
            progress.set(index, 0);
            updateProgress();
            try {
              await uploadChunk(uploadID, index, chunk, (loaded) => {
                progress.set(index, Math.min(chunk.size, loaded));
                updateProgress();
              });
              progress.set(index, chunk.size);
              updateProgress();
              return;
            } catch (error) {
              if (cancelled || attempt === MAX_ATTEMPTS - 1 || !isRetryableChunkUploadError(error)) {
                throw error;
              }
              const backoff = Math.min(CHUNK_RETRY_MAX_DELAY_MS, retryBaseMs * 2 ** attempt);
              const delay = error instanceof ChunkUploadHttpError && error.retryAfterMs !== undefined
                ? Math.max(backoff, error.retryAfterMs)
                : backoff;
              await waitForRetry(delay, controller.signal);
            }
          }
        };

        const worker = async () => {
          while (!cancelled) {
            const index = nextChunk;
            nextChunk += 1;
            if (index >= totalChunks) return;
            await uploadWithRetry(index);
          }
        };
        await Promise.all(
          Array.from({ length: Math.min(WORKER_COUNT, totalChunks) }, () => worker()),
        );
        if (cancelled) throw new DOMException("Upload cancelled", "AbortError");

        const mergeResponse = await fetch(`${basePath}/merge`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ upload_id: uploadID }),
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(120_000)]),
        });
        const mergePayload = (await mergeResponse.json().catch(() => null)) as MergeResponse<T> | null;
        if (!mergeResponse.ok || mergePayload?.status !== "success") {
          throw new ChunkUploadHttpError(
            mergePayload?.message || httpStatusMessage(mergeResponse.status, mergeResponse.statusText),
            mergeResponse.status,
            parseRetryAfterMs(mergeResponse.headers.get("Retry-After")),
          );
        }
        uploadID = "";
        onProgress(100);
        return mergePayload.data;
      } catch (error) {
        cancel();
        throw error;
      }
    },
  };
}

function httpStatusMessage(status: number, statusText?: string) {
  const trimmed = (statusText || "").trim();
  return trimmed ? `HTTP ${status} ${trimmed}` : `HTTP ${status}`;
}

function responseError(body: string, status: number, statusText?: string, retryAfterMs?: number) {
  try {
    const payload = JSON.parse(body) as { message?: unknown };
    if (typeof payload.message === "string" && payload.message.trim()) {
      return new ChunkUploadHttpError(payload.message, status, retryAfterMs);
    }
  } catch {
    // Keep the HTTP status message when the response is not JSON.
  }
  return new ChunkUploadHttpError(
    `chunk upload failed: ${httpStatusMessage(status, statusText)}`,
    status,
    retryAfterMs,
  );
}
