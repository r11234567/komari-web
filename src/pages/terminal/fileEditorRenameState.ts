import { normalizeRemotePath } from "./fileManagerApi.ts";

export type EditorPendingClose =
  | { kind: "dialog" }
  | { kind: "tab"; path: string }
  | { kind: "tabs"; paths: string[] }
  | null;

const stripTrailingSlash = (value: string) => {
  const normalized = normalizeRemotePath(value);
  return normalized.length > 1 ? normalized.replace(/\/+$/, "") : normalized;
};

export function remapRenamedRemotePath(
  targetPath: string,
  source: string,
  destination: string,
): string {
  const normalizedSource = stripTrailingSlash(source);
  const normalizedDestination = stripTrailingSlash(destination);
  const normalizedTarget = normalizeRemotePath(targetPath);
  const sourcePrefix = normalizedSource.endsWith("/")
    ? normalizedSource
    : `${normalizedSource}/`;
  if (normalizedTarget === normalizedSource || normalizedTarget.startsWith(sourcePrefix)) {
    const suffix = normalizedTarget.slice(normalizedSource.length);
    return normalizeRemotePath(`${normalizedDestination}${suffix}`);
  }
  return targetPath;
}

export function remapPendingCloseOnRename(
  pending: EditorPendingClose,
  source: string,
  destination: string,
): EditorPendingClose {
  if (!pending || pending.kind === "dialog") return pending;
  if (pending.kind === "tab") {
    const nextPath = remapRenamedRemotePath(pending.path, source, destination);
    return nextPath === pending.path ? pending : { ...pending, path: nextPath };
  }
  let changed = false;
  const nextPaths = pending.paths.map((item) => {
    const mapped = remapRenamedRemotePath(item, source, destination);
    if (mapped !== item) changed = true;
    return mapped;
  });
  return changed ? { ...pending, paths: nextPaths } : pending;
}

export function matchesRemovedRemotePath(targetPath: string, removedPaths: string[]): boolean {
  const normalizedTarget = normalizeRemotePath(targetPath);
  return removedPaths.some((removed) => {
    const normalizedRemoved = stripTrailingSlash(removed);
    const prefix = normalizedRemoved.endsWith("/")
      ? normalizedRemoved
      : `${normalizedRemoved}/`;
    return normalizedTarget === normalizedRemoved || normalizedTarget.startsWith(prefix);
  });
}

export function prunePendingCloseOnRemove(
  pending: EditorPendingClose,
  removedPaths: string[],
): EditorPendingClose {
  if (!pending || pending.kind === "dialog" || removedPaths.length === 0) return pending;
  if (pending.kind === "tab") {
    return matchesRemovedRemotePath(pending.path, removedPaths) ? null : pending;
  }
  const remaining = pending.paths.filter((item) => !matchesRemovedRemotePath(item, removedPaths));
  if (remaining.length === pending.paths.length) return pending;
  if (remaining.length === 0) return null;
  if (remaining.length === 1) return { kind: "tab", path: remaining[0] };
  return { ...pending, paths: remaining };
}
