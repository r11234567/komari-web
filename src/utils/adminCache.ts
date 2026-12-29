const cache = new Map<string, unknown>();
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

export function getAdminCache<T>(key: string): T | undefined {
  return cache.has(key) ? (cache.get(key) as T) : undefined;
}

export function setAdminCache<T>(key: string, value: T): void {
  cache.set(key, value);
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
