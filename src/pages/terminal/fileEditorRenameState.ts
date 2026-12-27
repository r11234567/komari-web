import { isWindowsRemotePath, normalizeRemotePath } from "./fileManagerApi.ts";

export type EditorPendingClose =
  | { kind: "dialog" }
  | { kind: "tab"; path: string }
  | { kind: "tabs"; paths: string[] }
  | null;

const stripTrailingSlash = (value: string) => {
  const normalized = normalizeRemotePath(value);
  return normalized.length > 1 ? normalized.replace(/\/+$/, "") : normalized;
};

const matchesPathOrPrefix = (target: string, base: string): boolean => {
  const normalizedTarget = normalizeRemotePath(target);
  const normalizedBase = stripTrailingSlash(base);
  const basePrefix = normalizedBase.endsWith("/")
    ? normalizedBase
    : `${normalizedBase}/`;
  if (isWindowsRemotePath(normalizedTarget) && isWindowsRemotePath(normalizedBase)) {
    const lowerTarget = normalizedTarget.toLowerCase();
    const lowerBase = normalizedBase.toLowerCase();
    const lowerPrefix = basePrefix.toLowerCase();
    return lowerTarget === lowerBase || lowerTarget.startsWith(lowerPrefix);
  }
  return normalizedTarget === normalizedBase || normalizedTarget.startsWith(basePrefix);
};

export function remapRenamedRemotePath(
  targetPath: string,
  source: string,
  destination: string,
): string {
  const normalizedSource = stripTrailingSlash(source);
  const normalizedDestination = stripTrailingSlash(destination);
  const normalizedTarget = normalizeRemotePath(targetPath);
  if (matchesPathOrPrefix(normalizedTarget, normalizedSource)) {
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
  return removedPaths.some((removed) => matchesPathOrPrefix(targetPath, removed));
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

export class InFlightPathTracker {
  private readonly entries = new Map<symbol, string>();

  track(path: string): symbol {
    const token = Symbol("in-flight-path");
    this.entries.set(token, path);
    return token;
  }

  resolve(token: symbol, fallback: string): string {
    return this.entries.get(token) ?? fallback;
  }

  release(token: symbol): void {
    this.entries.delete(token);
  }

  remapAll(source: string, destination: string): boolean {
    let changed = false;
    for (const [token, currentPath] of this.entries.entries()) {
      const nextPath = remapRenamedRemotePath(currentPath, source, destination);
      if (nextPath !== currentPath) {
        this.entries.set(token, nextPath);
        changed = true;
      }
    }
    return changed;
  }

  values(): Set<string> {
    return new Set(this.entries.values());
  }
}
