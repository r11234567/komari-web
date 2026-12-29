import React from "react";
import {
  beginAdminProgress,
  endAdminProgress,
  useDelayedFlag,
} from "@/components/admin/AdminLoading";

const SettingsPageSkeleton = () => {
  React.useEffect(() => {
    beginAdminProgress();
    return () => {
      endAdminProgress();
    };
  }, []);

  const visible = useDelayedFlag(true, 150);
  if (!visible) return null;

  return (
    <div
      aria-label="设置加载中"
      role="status"
      aria-busy="true"
      className="flex w-full flex-col gap-3"
    >
      <div className="km-shimmer-bar h-7 w-36" />
      {[0, 1, 2].map((item) => (
        <div
          key={item}
          className="min-h-20 rounded-md border border-[var(--gray-a5)] bg-transparent p-4"
        >
          <div className="flex flex-col gap-2">
            <div
              className="km-shimmer-bar h-4"
              style={{ width: item === 1 ? "11rem" : "8rem" }}
            />
            <div className="km-shimmer-bar h-3.5 w-[min(24rem,75%)]" />
          </div>
        </div>
      ))}
    </div>
  );
};

export default SettingsPageSkeleton;
