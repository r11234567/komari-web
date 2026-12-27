export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes === 0) {
    return "0 B";
  }
  const units = ["B", "KB", "MB", "GB", "TB", "PB"];
  const negative = bytes < 0;
  const absBytes = Math.abs(bytes);
  const rawIndex = absBytes < 1 ? 0 : Math.floor(Math.log(absBytes) / Math.log(1024));
  const unitIndex = Math.min(Math.max(rawIndex, 0), units.length - 1);
  const size = absBytes / 1024 ** unitIndex;
  const sign = negative ? "-" : "";

  if (unitIndex === 0) {
    // 单位为B，不显示小数
    return `${sign}${Math.round(size)} ${units[unitIndex]}`;
  } else if (unitIndex >= 2 && absBytes >= 1024 ** 3) {
    return `${sign}${size.toFixed(2)} ${units[unitIndex]}`;
  } else if (size > 99.99) {
    return `${sign}${size.toFixed(1)} ${units[unitIndex]}`;
  } else {
    // 小于等于两位数，显示2位小数
    return `${sign}${size.toFixed(2)} ${units[unitIndex]}`;
  }
}
