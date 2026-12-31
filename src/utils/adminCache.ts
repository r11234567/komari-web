const MAX_ENTRIES = 96;
const MAX_AGE_MS = 5 * 60_000;
const cache = new Map<string, { data: unknown; updatedAt: number }>();
let activeScope = "";

export function setAdminCacheScope(scope: string): void {
  const normalized = scope.trim();
  if (!normalized) {
    if (activeScope !== "" || cache.size > 0) {
      activeScope = "";
      cache.clear();
    }
    return;
  }
  if (activeScope !== normalized) {
    activeScope = normalized;
    cache.clear();
  }
}

function currentEntry(key: string) {
  const entry = cache.get(key);
  if (entry && Date.now() - entry.updatedAt >= MAX_AGE_MS) {
    cache.delete(key);
    return undefined;
  }
  return entry;
}

export function adminCacheUpdatedAt(key: string): number | undefined {
  return currentEntry(key)?.updatedAt;
}

export function getAdminCache<T>(key: string): T | undefined {
  const entry = currentEntry(key);
  if (!entry) return undefined;
  cache.delete(key);
  cache.set(key, entry);
  return entry.data as T;
}

export function setAdminCache<T>(key: string, value: T): void {
  cache.delete(key);
  cache.set(key, { data: value, updatedAt: Date.now() });
  if (cache.size > MAX_ENTRIES) {
    const oldest = cache.keys().next();
    if (!oldest.done) cache.delete(oldest.value);
  }
}

export function invalidateAdminCache(prefix?: string): void {
  if (!prefix) {
    cache.clear();
    return;
  }
  for (const key of cache.keys()) {
    if (key.startsWith(prefix)) {
      cache.delete(key);
    }
  }
}

export function clearAdminCache(): void {
  cache.clear();
  activeScope = "";
}
