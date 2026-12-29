import React from "react";

let progressCount = 0;
const progressListeners = new Set<() => void>();

function notifyProgressListeners(): void {
  for (const listener of progressListeners) {
    listener();
  }
}

function subscribeProgress(listener: () => void): () => void {
  progressListeners.add(listener);
  return () => {
    progressListeners.delete(listener);
  };
}

function getProgressSnapshot(): boolean {
  return progressCount > 0;
}

export function beginAdminProgress(): void {
  progressCount += 1;
  if (progressCount === 1) {
    notifyProgressListeners();
  }
}

export function endAdminProgress(): void {
  if (progressCount <= 0) return;
  progressCount -= 1;
  if (progressCount === 0) {
    notifyProgressListeners();
  }
}

export function useAdminProgressActive(): boolean {
  return React.useSyncExternalStore(
    subscribeProgress,
    getProgressSnapshot,
    () => false,
  );
}

export function useDelayedFlag(active: boolean, delayMs = 150): boolean {
  const [visible, setVisible] = React.useState(() => active && delayMs <= 0);

  React.useEffect(() => {
    if (!active) {
      setVisible(false);
      return;
    }
    if (delayMs <= 0) {
      setVisible(true);
      return;
    }
    const timer = window.setTimeout(() => {
      setVisible(true);
    }, delayMs);
    return () => {
      window.clearTimeout(timer);
    };
  }, [active, delayMs]);

  return active && visible;
}

export function AdminTopProgressBar() {
  const active = useAdminProgressActive();
  const visible = useDelayedFlag(active, 150);

  if (!visible) return null;
  return (
    <div
      className="km-admin-progress-bar"
      role="progressbar"
      aria-label="Loading"
      aria-busy="true"
    />
  );
}

export type AdminLoadingVariant = "cards" | "table" | "form" | "chart" | "minimal";

export function AdminChartPlaceholder({
  minHeight = "min-h-[220px]",
  className = "",
}: {
  minHeight?: string;
  className?: string;
}) {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label="Loading chart"
      className={`flex w-full flex-1 flex-col justify-between rounded-md border border-[var(--gray-a4)] bg-transparent p-4 ${minHeight} ${className}`}
    >
      <div className="km-shimmer-bar h-3 w-28" />
      <div className="my-4 flex flex-1 flex-col justify-between">
        {[0, 1, 2, 3].map((row) => (
          <div
            key={row}
            className="w-full border-b border-dashed border-[var(--gray-a4)]"
          />
        ))}
      </div>
      <div className="flex items-center justify-between gap-4">
        <div className="km-shimmer-bar h-2.5 w-12" />
        <div className="km-shimmer-bar h-2.5 w-12" />
        <div className="km-shimmer-bar h-2.5 w-12" />
        <div className="km-shimmer-bar h-2.5 w-12" />
      </div>
    </div>
  );
}

export function AdminCardPlaceholder({
  title,
  minHeight = "min-h-[190px]",
  rows = 3,
  className = "",
}: {
  title?: string;
  minHeight?: string;
  rows?: number;
  className?: string;
}) {
  return (
    <section
      role="status"
      aria-busy="true"
      className={`flex h-full w-full min-w-0 flex-col rounded-lg border border-[var(--gray-a5)] bg-transparent p-4 ${minHeight} ${className}`}
    >
      {title ? (
        <div className="mb-3 text-base font-semibold text-foreground">{title}</div>
      ) : (
        <div className="mb-4 flex items-center justify-between gap-3">
          <div className="km-shimmer-bar h-4 w-32" />
          <div className="km-shimmer-bar h-4 w-12" />
        </div>
      )}
      <div className="flex flex-1 flex-col justify-center gap-3">
        {Array.from({ length: rows }).map((_, index) => (
          <div key={index} className="flex items-center justify-between gap-3">
            <div
              className="km-shimmer-bar h-3"
              style={{ width: `${index % 2 === 0 ? 64 : 48}%` }}
            />
            <div className="km-shimmer-bar h-3 w-14 shrink-0" />
          </div>
        ))}
      </div>
    </section>
  );
}

export function AdminPageLoading({
  variant = "cards",
  delayMs = 150,
  className = "",
}: {
  variant?: AdminLoadingVariant;
  delayMs?: number;
  className?: string;
}) {
  React.useEffect(() => {
    beginAdminProgress();
    return () => {
      endAdminProgress();
    };
  }, []);

  const visible = useDelayedFlag(true, delayMs);
  if (!visible) return null;

  if (variant === "minimal") {
    return (
      <div
        role="status"
        aria-busy="true"
        className={`flex w-full items-center gap-3 py-2 ${className}`}
      >
        <div className="km-shimmer-bar h-3.5 w-32" />
        <div className="km-shimmer-bar h-3.5 w-20" />
      </div>
    );
  }

  if (variant === "chart") {
    return (
      <div className={`w-full ${className}`}>
        <AdminChartPlaceholder minHeight="min-h-[260px]" />
      </div>
    );
  }

  if (variant === "table") {
    return (
      <div
        role="status"
        aria-busy="true"
        className={`w-full space-y-3 p-0 md:p-4 ${className}`}
      >
        <div className="flex items-center justify-between gap-3">
          <div className="km-shimmer-bar h-6 w-40" />
          <div className="km-shimmer-bar h-8 w-24" />
        </div>
        <div className="rounded-lg border border-[var(--gray-a5)] bg-transparent">
          <div className="flex items-center gap-4 border-b border-[var(--gray-a4)] px-4 py-3">
            <div className="km-shimmer-bar h-3.5 w-28" />
            <div className="km-shimmer-bar h-3.5 w-24" />
            <div className="km-shimmer-bar h-3.5 w-20" />
            <div className="ml-auto km-shimmer-bar h-3.5 w-16" />
          </div>
          {[0, 1, 2, 3, 4].map((row) => (
            <div
              key={row}
              className="flex items-center gap-4 border-b border-[var(--gray-a4)] px-4 py-3.5 last:border-b-0"
            >
              <div
                className="km-shimmer-bar h-3.5"
                style={{ width: `${row % 2 === 0 ? 34 : 26}%` }}
              />
              <div className="km-shimmer-bar h-3.5 w-24" />
              <div className="km-shimmer-bar h-3.5 w-20" />
              <div className="ml-auto km-shimmer-bar h-3.5 w-16" />
            </div>
          ))}
        </div>
      </div>
    );
  }

  if (variant === "form") {
    return (
      <div
        role="status"
        aria-busy="true"
        className={`w-full space-y-3 p-0 md:p-4 ${className}`}
      >
        <div className="km-shimmer-bar h-6 w-36" />
        {[0, 1, 2].map((item) => (
          <div
            key={item}
            className="min-h-20 rounded-lg border border-[var(--gray-a5)] bg-transparent p-4"
          >
            <div className="flex flex-col gap-2.5">
              <div
                className="km-shimmer-bar h-4"
                style={{ width: item === 1 ? "11rem" : "8rem" }}
              />
              <div className="km-shimmer-bar h-3 w-[min(24rem,75%)]" />
            </div>
          </div>
        ))}
      </div>
    );
  }

  return (
    <div
      role="status"
      aria-busy="true"
      className={`w-full space-y-3 p-0 md:p-4 ${className}`}
    >
      <div className="km-shimmer-bar h-6 w-36" />
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {[0, 1, 2, 3].map((item) => (
          <div
            key={item}
            className="min-h-[112px] rounded-lg border border-[var(--gray-a5)] bg-transparent p-4"
          >
            <div className="km-shimmer-bar h-3.5 w-24" />
            <div className="km-shimmer-bar mt-4 h-7 w-28" />
            <div className="km-shimmer-bar mt-3 h-3 w-3/4" />
          </div>
        ))}
      </div>
      <div className="grid grid-cols-1 gap-3 xl:grid-cols-2">
        <AdminCardPlaceholder minHeight="min-h-[190px]" rows={3} />
        <AdminCardPlaceholder minHeight="min-h-[190px]" rows={3} />
      </div>
    </div>
  );
}

export function AdminRouteFallback() {
  React.useEffect(() => {
    beginAdminProgress();
    return () => {
      endAdminProgress();
    };
  }, []);

  const visible = useDelayedFlag(true, 150);
  if (!visible) return null;
  return <AdminPageLoading variant="cards" delayMs={0} />;
}

export function RootRouteFallback() {
  React.useEffect(() => {
    beginAdminProgress();
    return () => {
      endAdminProgress();
    };
  }, []);

  return <div className="min-h-screen" aria-busy="true" />;
}
