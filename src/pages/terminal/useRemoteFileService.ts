import { useCallback, useEffect, useMemo } from "react";
import { workspaceAccess } from "@/api/connect/workspace";
import { connectClients } from "@/api/connect/client";
import { EntryKind, type FileEntry } from "@komari/proto/komari/file/v1/file_pb";
import {
  cacheTransferChunkSize,
  fileDownloadUrl,
  getCachedTransferChunkSize,
  MAX_EDITABLE_FILE_SIZE,
  type RemoteFileReadResult,
  type RemoteFileInfo,
  type RemoteSearchResult,
} from "./fileManagerApi";

export interface RemoteFileService {
  list: (path: string) => Promise<RemoteFileInfo[]>;
  roots: () => Promise<RemoteFileInfo[]>;
  stat: (path: string) => Promise<RemoteFileInfo>;
  read: (path: string) => Promise<RemoteFileReadResult>;
  saveEdit: (path: string, original: Uint8Array, replacement: Uint8Array) => Promise<void>;
  mkdir: (path: string, mode?: string) => Promise<void>;
  search: (path: string, query: string, content: boolean, signal?: AbortSignal) => Promise<RemoteSearchResult>;
  remove: (path: string) => Promise<void>;
  move: (source: string, destination: string) => Promise<void>;
  copy: (source: string, destination: string) => Promise<void>;
  chmod: (path: string, mode: string) => Promise<void>;
  chown: (path: string, owner: string, group: string) => Promise<void>;
}

export const FILE_PAGE_BYTES = 128 * 1024;
const UTF8_LOOKAHEAD = 3;

export class FileEditConflict extends Error {}

export interface FileRangePage {
  bytes: Uint8Array;
  start: number;
  size: number;
  etag: string;
}

export async function readFileRange(
  uuid: string, path: string, start: number | "tail", etag: string, signal: AbortSignal,
): Promise<FileRangePage | null> {
  const access = await workspaceAccess(uuid, signal);
  const tail = start === "tail";
  const limit = FILE_PAGE_BYTES + (tail ? 0 : UTF8_LOOKAHEAD);
  const url = fileDownloadUrl(uuid, path, true);
  const response = await fetch(tail ? `${url}&follow=1` : url, {
    signal: access.signal,
    credentials: "include",
    cache: "no-store",
    headers: {
      ...access.headers,
      Range: tail ? `bytes=-${FILE_PAGE_BYTES}` : `bytes=${start}-${start + limit - 1}`,
      ...(etag ? { [tail ? "If-None-Match" : "If-Match"]: etag } : {}),
    },
  });
  if (response.status === 304 && tail) return null;
  if (response.status === 412 || response.status === 409) {
    await response.body?.cancel();
    throw new FileEditConflict();
  }
  const tag = response.headers.get("ETag") || "";
  const range = response.headers.get("Content-Range");
  if (response.status === 416 && range === "bytes */0") {
    await response.body?.cancel();
    if (tail && tag && tag === etag) return null;
    return { bytes: new Uint8Array(), start: 0, size: 0, etag: tag };
  }
  const match = range?.match(/^bytes (\d+)-(\d+)\/(\d+)$/);
  if (response.status !== 206 || !match || !tag) {
    await response.body?.cancel();
    throw new Error(`Range request failed (${response.status})`);
  }
  const offset = Number(match[1]);
  const end = Number(match[2]);
  const size = Number(match[3]);
  if (!Number.isSafeInteger(size) || end >= size || offset > end || end - offset >= limit ||
      (tail ? end !== size - 1 : start !== offset)) {
    await response.body?.cancel();
    throw new Error("Invalid remote byte range");
  }
  const bytes = await readResponseBytes(response, limit);
  if (bytes.length !== end - offset + 1) throw new Error("Incomplete remote byte range");
  return { bytes, start: offset, size, etag: tag };
}

const mapFileEntryToInfo = (entry: FileEntry): RemoteFileInfo => ({
  name: entry.name,
  path: entry.path,
  is_dir: entry.directory,
  is_symlink: entry.symlink,
  size: Number(entry.size),
  mode: entry.mode,
  mode_octal: entry.modeOctal,
  uid: entry.uid,
  gid: entry.gid,
  owner: entry.owner,
  group: entry.group,
  modified_at: entry.modifiedAt
    ? new Date(Number(entry.modifiedAt.seconds) * 1000).toISOString()
    : "",
  target: entry.target || undefined,
});

const readHTTPError = async (response: Response) => {
  const payload = (await response.json().catch(() => null)) as { message?: string } | null;
  return payload?.message || `Failed to read file (${response.status})`;
};

const editableFileLimitError = () =>
  new Error(`file exceeds the ${MAX_EDITABLE_FILE_SIZE} byte edit limit`);

const readResponseBytes = async (response: Response, limit: number) => {
  const reader = response.body?.getReader();
  if (!reader) {
    const buffer = await response.arrayBuffer();
    if (buffer.byteLength > limit) throw editableFileLimitError();
    return new Uint8Array(buffer);
  }

  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > limit) {
        try {
          await reader.cancel();
        } catch {
          // preserve size error
        }
        throw editableFileLimitError();
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
};

export const useRemoteFileService = (uuid: string): RemoteFileService => {
  const lifetime = useMemo(() => ({ agentId: uuid, controller: new AbortController() }), [uuid]);
  useEffect(() => {
    if (lifetime.controller.signal.aborted) lifetime.controller = new AbortController();
    return () => lifetime.controller.abort();
  }, [lifetime]);
  const callOptions = useMemo(() => ({ get signal() { return lifetime.controller.signal; } }), [lifetime]);
  const list = useCallback(
    async (path: string) => {
      const response = await connectClients.file.listDirectory({
        agentId: uuid,
        path,
      }, callOptions);
      return (response.listing?.entries ?? []).map(mapFileEntryToInfo);
    },
    [uuid, callOptions],
  );

  const roots = useCallback(async () => {
    const response = await connectClients.file.listRoots({
      agentId: uuid,
    }, callOptions);
    return response.roots.map(mapFileEntryToInfo);
  }, [uuid, callOptions]);

  const stat = useCallback(
    async (path: string) => {
      const response = await connectClients.file.statFile({
        agentId: uuid,
        path,
      }, callOptions);
      if (!response.entry) {
        throw new Error("File not found");
      }
      return mapFileEntryToInfo(response.entry);
    },
    [uuid, callOptions],
  );

  const read = useCallback(
    async (path: string) => {
      const access = await workspaceAccess(uuid, lifetime.controller.signal);
      const response = await fetch(fileDownloadUrl(uuid, path, true), {
        signal: access.signal,
        credentials: "include",
        cache: "no-store",
        headers: { ...access.headers, Accept: "application/octet-stream" },
      });
      if (!response.ok) {
        throw new Error(await readHTTPError(response));
      }
      const advertisedChunkSize = Number(response.headers.get("X-Komari-Transfer-Chunk-Size"));
      const cachedChunkSize = getCachedTransferChunkSize(uuid, "download");
      if (
        Number.isFinite(advertisedChunkSize) &&
        (!cachedChunkSize || advertisedChunkSize <= cachedChunkSize)
      ) {
        cacheTransferChunkSize(uuid, "download", advertisedChunkSize);
      }
      const advertisedSize = Number(response.headers.get("Content-Length"));
      if (Number.isFinite(advertisedSize) && advertisedSize > MAX_EDITABLE_FILE_SIZE) {
        try {
          await response.body?.cancel();
        } catch {
          // ignore
        }
        throw editableFileLimitError();
      }
      const bytes = await readResponseBytes(response, MAX_EDITABLE_FILE_SIZE);
      const lastModified = response.headers.get("Last-Modified");
      const modifiedTimestamp = lastModified ? Date.parse(lastModified) : Number.NaN;
      const modifiedAt = Number.isFinite(modifiedTimestamp)
        ? new Date(modifiedTimestamp).toISOString()
        : "";
      return {
        bytes,
        size: bytes.byteLength,
        modified_at: modifiedAt,
        content_type: response.headers.get("Content-Type") || "",
      } satisfies RemoteFileReadResult;
    },
    [uuid, lifetime],
  );

  const saveEdit = useCallback(async (path: string, original: Uint8Array, replacement: Uint8Array) => {
    if (replacement.length > MAX_EDITABLE_FILE_SIZE) throw editableFileLimitError();
    const signal = lifetime.controller.signal;
    const access = await workspaceAccess(uuid, signal);
    signal.throwIfAborted();
    const digest = await crypto.subtle.digest("SHA-256", new Uint8Array(original));
    const version = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
    const query = new URLSearchParams({ path });
    const response = await fetch(`/api/admin/client/${encodeURIComponent(uuid)}/file/edit?${query}`, {
      method: "PUT",
      credentials: "include",
      signal: access.signal,
      headers: { ...access.headers, "Content-Type": "application/octet-stream", "If-Match": `"${version}"` },
      body: new Uint8Array(replacement),
    });
    if (response.status === 412) throw new FileEditConflict();
    if (!response.ok) throw new Error(await readHTTPError(response));
  }, [uuid, lifetime]);

  const mkdir = useCallback(
    async (path: string, mode = "0755") => {
      await connectClients.file.createEntry({
        agentId: uuid,
        path,
        kind: EntryKind.DIRECTORY,
        mode,
      }, callOptions);
    },
    [uuid, callOptions],
  );

  const search = useCallback(
    async (path: string, query: string, content: boolean, signal?: AbortSignal) => {
      const options = signal
        ? { signal: AbortSignal.any([lifetime.controller.signal, signal]) }
        : callOptions;
      const response = await connectClients.file.searchFiles({
        agentId: uuid,
        path,
        query,
        content,
        maxResults: 200,
      }, options);
      return {
        matches: response.matches.map((m) => ({
          path: m.path,
          line: m.line,
          text: m.text,
          is_dir: m.directory,
        })),
        limited: response.limited,
      };
    },
    [uuid, callOptions, lifetime],
  );

  const remove = useCallback(
    async (path: string) => {
      await connectClients.file.deleteEntry({
        agentId: uuid,
        path,
        recursive: true,
      }, callOptions);
    },
    [uuid, callOptions],
  );

  const move = useCallback(
    async (source: string, destination: string) => {
      await connectClients.file.moveEntry({
        agentId: uuid,
        source,
        destination,
        overwrite: true,
      }, callOptions);
    },
    [uuid, callOptions],
  );

  const copy = useCallback(
    async (source: string, destination: string) => {
      await connectClients.file.copyEntry({
        agentId: uuid,
        source,
        destination,
        recursive: true,
        overwrite: true,
      }, callOptions);
    },
    [uuid, callOptions],
  );

  const chmod = useCallback(
    async (path: string, mode: string) => {
      await connectClients.file.chmodEntry({
        agentId: uuid,
        path,
        mode,
      }, callOptions);
    },
    [uuid, callOptions],
  );

  const chown = useCallback(
    async (path: string, owner: string, group: string) => {
      await connectClients.file.chownEntry({
        agentId: uuid,
        path,
        owner,
        group,
      }, callOptions);
    },
    [uuid, callOptions],
  );

  return useMemo(
    () => ({
      search,
      list,
      roots,
      stat,
      read,
      saveEdit,
      mkdir,
      remove,
      move,
      copy,
      chmod,
      chown,
    }),
    [search, list, roots, stat, read, saveEdit, mkdir, remove, move, copy, chmod, chown],
  );
};

export default useRemoteFileService;
